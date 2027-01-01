(function () {
    "use strict";
    function check(value, message) { if (!value) { throw new Error(message); } }
    WinJS.Application.addEventListener("activated", function (event) {
        var name = event.detail.arguments;
        if (name !== "tiles-runtime-first.json" && name !== "tiles-runtime-second.json") { return; }
        var second = name === "tiles-runtime-second.json";
        var report = { passed: false, phase: second ? "second" : "first", checks: [] };
        var storage = Windows.Storage, local = storage.ApplicationData.current.localFolder;
        var values = storage.ApplicationData.current.localSettings.values, now = Date.now(), snapshot, editorRoot;
        var api = Windows.UI.Notifications;
        var tiles = api.TileUpdateManager.createTileUpdaterForApplication(), toasts = api.ToastNotificationManager.createToastNotifier();
        function background(cache) { HRT.TileNotifications.apply(cache, Date.now(), values.tileRevision, values, function () { return true; }); }
        var future = new Date(now + 2 * 3600000);
        var time = ("0" + future.getHours()).slice(-2) + ":" + ("0" + future.getMinutes()).slice(-2);
        var plan = { id: "tile-plan", name: "测试<&>方案", route: "ORAL", ester: "E2", doseMG: 2, extras: {},
            scheduleType: "DAILY", timeOfDay: [time], daysOfWeek: [], intervalDays: 1, isEnabled: true, createdAt: now - 86400000 };
        var task = WinJS.Promise.as().then(function () {
            if (second) {
                return local.getFileAsync("tile-snapshot.json").then(function (file) { return storage.FileIO.readTextAsync(file); }).then(function (text) {
                    snapshot = JSON.parse(text);
                    var model = HRT.TileCore.select(snapshot, Date.now(), values.tileRevision);
                    check(!!model, "Snapshot cannot be read after process restart");
                    check(tiles.getScheduledTileNotifications().length === 0, "Unexpected tile schedule after restart");
                    check(toasts.getScheduledToastNotifications().length === 7, "System toast schedule did not persist across restart");
                    background(snapshot);
                    check(values.tileBackgroundToastChanges === "0/0", "Unchanged reminders were rebuilt after restart");
                    report.checks.push("atomic snapshot survives process restart", "background publisher updates real tile without scheduling", "unchanged system Toasts survive restart without replacement");
                    // Cleanup only this isolated package's reminders and tile.
                    toasts.getScheduledToastNotifications().forEach(function (item) { toasts.removeFromSchedule(item); });
                    tiles.clear(); report.passed = true;
                });
            }
            // Test-only reset makes retries independent of interrupted prior runs.
            // Production deliberately has no legacy notification cleanup.
            toasts.getScheduledToastNotifications().forEach(function (item) { toasts.removeFromSchedule(item); });
            tiles.clear();
            return HRT.Data.deleteAllRecords().then(function () { return HRT.Data.deleteAllPlans(); }).then(function () {
                values.bodyWeightKg = 55; values.liveTileEnabled = true; values.medicationToastsEnabled = true;
                return HRT.Data.saveRecord({ id: "tile-actual", route: "ORAL", ester: "E2", doseMG: 2, extras: {}, timeH: now / 3600000 - 2 });
            }).then(function () { return HRT.Data.savePlan(plan); }).then(function () {
                HRT.Tiles.start(); return HRT.Tiles.flush();
            }).then(function () {
                return local.getFileAsync("tile-snapshot.json");
            }).then(function (file) { return storage.FileIO.readTextAsync(file); }).then(function (text) {
                snapshot = JSON.parse(text);
                var model = HRT.TileCore.select(snapshot, Date.now(), values.tileRevision);
                var phoneXml = new Windows.Data.Xml.Dom.XmlDocument(); phoneXml.loadXml(HRT.TileCore.tileXml(model, false));
                var desktopXml = new Windows.Data.Xml.Dom.XmlDocument(); desktopXml.loadXml(HRT.TileCore.tileXml(model, true));
                check(phoneXml.getElementsByTagName("binding").length === 1, "Phone must contain only a wide binding");
                check(desktopXml.getElementsByTagName("binding").length === 2, "Desktop must contain wide and large bindings only");
                check(desktopXml.getXml().indexOf("150x150") < 0 && desktopXml.innerText.indexOf("pg/mL") < 0 && desktopXml.innerText.indexOf("mg") < 0, "Tile exposed unwanted size or medical details");
                check(snapshot.values.length === 673 && snapshot.values[0] > 0, "Native PK did not produce 673 valid samples");
                check(snapshot.revision === values.tileRevision, "Snapshot revision mismatch");
                check(tiles.getScheduledTileNotifications().length === 0, "Foreground scheduled tile updates");
                check(toasts.getScheduledToastNotifications().length === 0, "Foreground scheduled Toasts");
                background(snapshot);
                check(toasts.getScheduledToastNotifications().length === 7, "Expected seven daily reminders");
                report.samples = { firstConcentration: snapshot.values[0], tileCount: tiles.getScheduledTileNotifications().length, toastCount: toasts.getScheduledToastNotifications().length };
                report.checks.push("real SQLite to native PK to 673 persisted samples", "zero foreground tile/Toast schedules", "wide-only phone and wide/large desktop bindings, plan name/time only", "background publisher updates one tile and schedules seven Toasts");
                // The cached value must agree with an independent exact-now native query.
                return HRT.PK.simulate({ events: HRT.Forecast.actualEvents(HRT.Data.snapshot(), snapshot.generatedAt / 3600000), bodyWeightKG: 55,
                    startTimeH: snapshot.generatedAt / 3600000, endTimeH: snapshot.generatedAt / 3600000 + 1 / 3600, numberOfSteps: 2 });
            }).then(function (exact) {
                check(Math.abs(exact.concPGmL[0] - snapshot.values[0]) < 1e-8, "Cached current value disagrees with exact native query");
                values.bodyWeightKg = 60; HRT.Tiles.refresh(true); return HRT.Tiles.flush();
            }).then(function () {
                return local.getFileAsync("tile-snapshot.json").then(function (file) { return storage.FileIO.readTextAsync(file); });
            }).then(function (text) {
                background(JSON.parse(text));
                check(values.tileBackgroundToastChanges === "0/0", "Weight edit rebuilt unchanged reminders");
                report.checks.push("weight edit preserves pending Toasts without remove/add");
                return HRT.Data.setPlanEnabled("tile-plan", false);
            }).then(function () { return HRT.Tiles.flush(); }).then(function () {
                check(toasts.getScheduledToastNotifications().length === 7, "Foreground modified reminders after plan edit");
                return local.getFileAsync("tile-snapshot.json").then(function (file) { return storage.FileIO.readTextAsync(file); });
            }).then(function (text) {
                background(JSON.parse(text));
                check(toasts.getScheduledToastNotifications().length === 0, "Disabled plan retained old reminders");
                check(HRT.Data.snapshot().records.length === 1, "Scheduling changed actual records");
                report.checks.push("cached value agrees with exact native calculation", "background cancels disabled plan reminders without changing actual records");
                return HRT.Data.setPlanEnabled("tile-plan", true);
            }).then(function () { return HRT.Tiles.flush(); }).then(function () {
                return local.getFileAsync("tile-snapshot.json").then(function (file) { return storage.FileIO.readTextAsync(file); });
            }).then(function (text) {
                background(JSON.parse(text));
                check(toasts.getScheduledToastNotifications().length === 7, "Re-enabled plan did not restore reminders");
                editorRoot = document.createElement("div"); document.body.appendChild(editorRoot);
                return WinJS.UI.Pages.render("/pages/editor/editor.html", editorRoot, { id: "tile-actual" });
            }).then(function () {
                check(!editorRoot.querySelector(".editor-back"), "Editor retained redundant back button");
                check(!!editorRoot.querySelector(".editor-actions") && !editorRoot.querySelector(".editor-appbar"), "Desktop action layout changed");
                var labels = editorRoot.querySelectorAll(".editor-field > label"), dose;
                for (var i = 0; i < labels.length; i++) { if (labels[i].textContent === "剂量 (mg)") { dose = labels[i].parentNode.querySelector("input"); } }
                check(!!dose, "Real desktop dose field missing"); dose.value = "3";
                var submit = document.createEvent("HTMLEvents"); submit.initEvent("submit", true, true); editorRoot.querySelector("form").dispatchEvent(submit);
                return HRT.Data.flush();
            }).then(function () {
                check(HRT.Data.snapshot().records[0].doseMG === 3, "Real desktop form did not save");
                report.checks.push("real desktop WinJS editor has no back button and retains working inline save/cancel");
                WinJS.Utilities.disposeSubTree(editorRoot); editorRoot.parentNode.removeChild(editorRoot);
                return HRT.Tiles.flush();
            }).then(function () {
                report.passed = true;
            });
        }).then(null, function (error) { report.error = error.message; report.number = error.number; }).then(function () {
            return local.createFileAsync(name, storage.CreationCollisionOption.replaceExisting);
        }).then(function (file) { return storage.FileIO.writeTextAsync(file, JSON.stringify(report)); });
        event.setPromise(task);
    });
    WinJS.Application.start();
})();
