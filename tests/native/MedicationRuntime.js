// Exercises shipped data.js against the real projected C++/SQLite component.
(function () {
    "use strict";
    function check(condition, message) { if (!condition) { throw new Error(message); } }
    function ids(items) { return items.map(function (item) { return item.id; }).join(","); }
    function record(id, time) {
        return { id: id, route: "INJECTION", ester: "EV", doseMG: 5, timeH: time,
            extras: { CONCENTRATION_MG_ML: 10, CUSTOM_TEST_VALUE: 1.25 } };
    }
    function plan(id) {
        return { id: id, name: "中文方案 ' 💊", route: "SUBLINGUAL", ester: "E2", doseMG: 2,
            extras: { SUBLINGUAL_TIER: 2 }, scheduleType: "WEEKLY", timeOfDay: ["08:00", "23:30"],
            daysOfWeek: [1, 7], intervalDays: 3, isEnabled: true, createdAt: 1700000000000 };
    }
    function rejects(task, message) {
        return task.then(function () { throw new Error("Expected failure: " + message); }, function () {});
    }
    function raw(command) {
        return new HRTTrackerWinRT_Native.MedicationStore().executeAsync(JSON.stringify(command)).then(function (json) {
            return JSON.parse(json);
        });
    }
    var app = WinJS.Application;
    app.addEventListener("activated", function (event) {
        var name = event.detail.arguments;
        if (!/^medication-runtime-(first|second|rollback|future)\.json$/.test(name)) { return; }
        var phase = name.split("-")[2].split(".")[0];
        var data = HRT.Data;
        var report = { passed: false, phase: phase, checks: [] };
        var task;
        if (phase === "first") {
            task = data.deleteAllRecords().then(function () { return data.deleteAllPlans(); }).then(function () {
                // Old JSON is deliberately irrelevant to the new database.
                return Windows.Storage.ApplicationData.current.localFolder.createFileAsync(
                    "medication-data.json", Windows.Storage.CreationCollisionOption.replaceExisting);
            }).then(function (file) {
                return Windows.Storage.FileIO.writeTextAsync(file, '{"version":1,"records":[{"id":"legacy-only"}],"plans":[]}');
            }).then(function () {
                return WinJS.Promise.join([
                    data.saveRecord(record("runtime-earlier", 100)),
                    data.savePlan(plan("runtime-plan")),
                    data.saveRecord(record("runtime-later", 200))
                ]);
            }).then(function () {
                check(ids(data.snapshot().records) === "runtime-later,runtime-earlier", "Newest-first record order");
                check(data.snapshot().plans[0].name === "中文方案 ' 💊", "Unicode plan name");
                return data.saveRecord({ id: "runtime-patch", route: "PATCH_APPLY", ester: "E2", doseMG: 0,
                    timeH: 150, extras: { RELEASE_RATE_UG_PER_DAY: 50 } });
            }).then(function () { return data.getEventsByTimeRange(100, 200); }).then(function (rows) {
                check(ids(rows) === "runtime-earlier,runtime-patch,runtime-later", "Inclusive ascending time-range query");
                return data.getEventsAfter(150);
            }).then(function (rows) {
                check(ids(rows) === "runtime-patch,runtime-later", "Inclusive events-after query");
                return data.getRecentEvents(1);
            }).then(function (rows) {
                check(ids(rows) === "runtime-later", "Recent-record limit");
                return data.getRecentEvents(0);
            }).then(function (rows) {
                check(rows.length === 0, "Zero record limit");
                return data.getEnabledPlans();
            }).then(function (rows) {
                check(ids(rows) === "runtime-plan", "Enabled plans query");
                return data.setPlanEnabled("runtime-plan", false);
            }).then(function () { return data.getEnabledPlans(); }).then(function (rows) {
                check(rows.length === 0, "Disabled plans are filtered");
                return data.getPlanById("runtime-plan");
            }).then(function (item) {
                check(!item.isEnabled && item.timeOfDay.join(",") === "08:00,23:30" && item.daysOfWeek.join(",") === "1,7", "Plan serialization");
                var entry = data.recordFromPlan(item, new Date(300 * 3600000));
                entry.id = "runtime-copy";
                return data.saveRecord(entry);
            }).then(function () {
                var updated = record("runtime-earlier", 100); updated.doseMG = 7.5;
                return data.saveRecord(updated);
            }).then(function () {
                check(data.snapshot().records.length === 4, "Upsert replaces row instead of adding duplicate");
                return data.deleteRecord("runtime-patch");
            }).then(function () { return data.deleteRecord("runtime-copy"); }).then(function () {
                check(data.snapshot().plans[0].doseMG === 2, "Record edits/deletion do not alter plan");
                report.checks.push("concurrent writes", "upsert", "Unicode", "extras", "range/recent/after queries", "plan enabled state", "schedule serialization", "record/plan independence");
            });
        } else if (phase === "second") {
            task = data.load().then(function () {
                var snapshot = data.snapshot();
                check(ids(snapshot.records) === "runtime-later,runtime-earlier", "Records survived process restart and legacy JSON was ignored");
                check(snapshot.records[1].doseMG === 7.5 && snapshot.records[1].extras.CUSTOM_TEST_VALUE === 1.25, "Dose and extras survived restart");
                check(!snapshot.plans[0].isEnabled, "Plan state survived restart");
                return data.getPlanById("does-not-exist");
            }).then(function (item) {
                check(item === null, "Missing plan is null");
                var updated = plan("runtime-plan"); updated.name = "修改后的方案"; updated.scheduleType = "CUSTOM";
                return data.savePlan(updated);
            }).then(function () {
                check(data.snapshot().plans.length === 1 && data.snapshot().plans[0].name === "修改后的方案", "Plan upsert");
                return rejects(data.setPlanEnabled("does-not-exist", true), "enable missing plan");
            }).then(function () {
                return raw({ operation: "saveRecord", item: { id: "bad", route: "ORAL", ester: "E2", doseMG: -1, timeH: 10, extras: {} } });
            }).then(function (result) {
                check(!result.ok, "Native validation rejects invalid dose without JS validation");
                return raw({ operation: "getRecentEvents", limit: -1 });
            }).then(function (result) {
                check(!result.ok, "Native validation rejects negative limit");
                var invalid = plan("bad-plan"); invalid.timeOfDay = ["08:00\u0000suffix"];
                return raw({ operation: "savePlan", item: invalid });
            }).then(function (result) {
                check(!result.ok, "Native time validation handles embedded NUL characters");
                return data.saveRecord(record("__proto__", 100));
            }).then(function () { return data.deleteRecord("__proto__"); }).then(function () {
                return data.savePlan(plan("runtime-temporary-plan"));
            }).then(function () { return data.deletePlan("runtime-temporary-plan"); }).then(function () {
                check(data.snapshot().records.length === 2, "Plan deletion preserves independent records");
                report.checks.push("restart persistence", "legacy JSON ignored", "plan upsert/delete", "native validation", "missing plan handling");
            });
        } else if (phase === "rollback") {
            // A harness-installed SQLite trigger corrupts a plan during this INSERT.
            // Snapshot parsing then fails after the INSERT, and the whole transaction must roll back.
            task = data.load().then(function () {
                var before = JSON.stringify(data.snapshot());
                var notifications = 0;
                data.subscribe(function () { notifications++; });
                return rejects(data.saveRecord(record("runtime-failed", 400)), "snapshot failure after write").then(function () {
                    check(JSON.stringify(data.snapshot()) === before && notifications === 0, "Failed transaction must not update UI cache or notify");
                    return raw({ operation: "load" });
                });
            }).then(function (result) {
                check(result.ok && ids(result.data.records) === "runtime-later,runtime-earlier", "Failed INSERT was rolled back");
                check(result.data.plans[0].extras.SUBLINGUAL_TIER === 2, "Trigger side effect was rolled back");
                return data.saveRecord(record("runtime-retry", 500));
            }).then(function () { return data.deleteRecord("runtime-retry"); }).then(function () {
                report.checks.push("rollback after successful SQL and failed snapshot", "no false UI notification", "queue retry");
            });
        } else {
            task = rejects(data.load(), "future database version").then(function () {
                return rejects(data.saveRecord(record("must-not-write", 999)), "write to future schema");
            }).then(function () { report.checks.push("future schema rejected without reset"); });
        }
        task = task.then(function () { report.passed = true; }).then(null, function (error) {
            report.error = error.message; report.number = error.number;
        }).then(function () {
            return Windows.Storage.ApplicationData.current.localFolder.createFileAsync(
                name, Windows.Storage.CreationCollisionOption.replaceExisting);
        }).then(function (file) { return Windows.Storage.FileIO.writeTextAsync(file, JSON.stringify(report)); });
        event.setPromise(task);
    });
    app.start();
})();
