// Actual WinJS PageControl + actual SQLite + actual native PK calculation.
(function () {
    "use strict";
    var app = WinJS.Application;
    function check(condition, message) { if (!condition) { throw new Error(message); } }
    function fire(element, type) {
        var event = document.createEvent("HTMLEvents"); event.initEvent(type, true, true); element.dispatchEvent(event);
    }
    app.addEventListener("activated", function (event) {
        if (event.detail.arguments !== "home-runtime-first.json") { return; }
        var report = { passed: false, checks: [] }, root, settings;
        var data = HRT.Data, oralTime = Date.now() / 3600000 - 1;
        function oral(dose) { return { id: "home-oral", route: "ORAL", ester: "E2", timeH: oralTime, doseMG: dose, extras: {} }; }
        function current() { return root.querySelector("#home-concentration").textContent; }
        function expected(dose, weight) {
            var computedH = Date.parse(root.querySelector("#home-updated").getAttribute("datetime")) / 3600000;
            var tau = computedH - oralTime;
            return dose * 0.03 * 0.32 / (0.32 - 0.41) * (Math.exp(-0.41 * tau) - Math.exp(-0.32 * tau)) * 1e9 / (2 * weight * 1000);
        }
        function verify(dose, weight) {
            var target = expected(dose, weight), displayed = Number(current());
            check(isFinite(displayed) && Math.abs(displayed - target) <= 0.051, "Homepage concentration differs from independent oral formula: " +
                current() + " vs " + target + "; " + root.querySelector("#home-status").textContent + "; " + root.querySelector("#home-updated").getAttribute("datetime"));
            report.samples = report.samples || [];
            report.samples.push({ doseMG: dose, weightKG: weight, expected: target, displayed: displayed });
        }
        var task = data.deleteAllRecords().then(function () { return data.deleteAllPlans(); }).then(function () {
            Windows.Storage.ApplicationData.current.localSettings.values.bodyWeightKg = 55;
            return data.saveRecord({ id: "home-anti", route: "ANTIANDROGEN", ester: "E2", doseMG: 25, timeH: oralTime,
                extras: { ANTI_ANDROGEN_TYPE: 0 } });
        }).then(function () {
            return data.saveRecord({ id: "home-future", route: "ORAL", ester: "E2", doseMG: 100, timeH: oralTime + 240, extras: {} });
        }).then(function () {
            root = document.createElement("div"); document.body.appendChild(root);
            return WinJS.UI.Pages.render("/pages/sections/home.html", root);
        }).then(function () {
            check(current() === "—", "Future and antiandrogen records should not produce a current estimate");
            report.checks.push("actual home PageControl renders empty state");
            return data.saveRecord(oral(2));
        }).then(function () { return HRT.Home.refresh(); }).then(function () {
            verify(2, 55); report.checks.push("SQLite to native PK to displayed value");
            return data.savePlan({ id: "home-plan", name: "Future plan must not affect current value", route: "ORAL", ester: "E2", doseMG: 200,
                extras: {}, scheduleType: "DAILY", timeOfDay: ["08:00"], daysOfWeek: [], intervalDays: 1, isEnabled: true, createdAt: Date.now() });
        }).then(function () { return HRT.Home.refresh(); }).then(function () {
            verify(2, 55); report.checks.push("plans and future records excluded");
            settings = document.createElement("div"); document.body.appendChild(settings);
            return WinJS.UI.Pages.render("/pages/sections/settings.html", settings);
        }).then(function () {
            var input = settings.querySelector("#body-weight"); input.value = "110"; fire(input, "input");
            return HRT.Home.refresh();
        }).then(function () {
            verify(2, 110);
            check(root.querySelector("#home-weight").textContent === "110", "Homepage weight label did not update");
            report.checks.push("real Settings input triggers weighted recalculation");
            return data.saveRecord(oral(4));
        }).then(function () { return HRT.Home.refresh(); }).then(function () {
            verify(4, 110); report.checks.push("record edits update current concentration");
            var nativeSimulate = HRT.PK.simulate;
            HRT.PK.simulate = function () { return WinJS.Promise.wrapError(new Error("controlled native failure")); };
            return HRT.Home.refresh().then(function () {
                check(current() === "—" && root.querySelector("#home-status").textContent.indexOf("controlled native failure") >= 0,
                    "Calculation failure must clear stale concentration");
                check(!root.querySelector("#home-retry").hidden, "Retry button is missing");
                HRT.PK.simulate = nativeSimulate;
                fire(root.querySelector("#home-retry"), "click");
                return HRT.Home.refresh();
            });
        }).then(function () {
            verify(4, 110); report.checks.push("error display, stale value clearing and retry");
            return data.deleteRecord("home-oral");
        }).then(function () { return HRT.Home.refresh(); }).then(function () {
            check(current() === "—", "Deleting the final past estrogen record must restore empty state");
            check(root.querySelector("#home-updated").textContent === "", "Empty state must clear calculation timestamp");
            report.checks.push("deletion returns home to empty state");
            WinJS.Utilities.disposeSubTree(root); WinJS.Utilities.disposeSubTree(settings);
            report.passed = true;
        }).then(null, function (error) {
            report.error = error.message; report.number = error.number;
        }).then(function () {
            return Windows.Storage.ApplicationData.current.localFolder.createFileAsync(
                "home-runtime-first.json", Windows.Storage.CreationCollisionOption.replaceExisting);
        }).then(function (file) {
            return Windows.Storage.FileIO.writeTextAsync(file, JSON.stringify(report));
        });
        event.setPromise(task);
    });
    app.start();
})();
