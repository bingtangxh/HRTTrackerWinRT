(function () {
    "use strict";
    var app = WinJS.Application;
    function check(value, message) { if (!value) { throw new Error(message); } }
    function fire(element, type) { var event = document.createEvent("HTMLEvents"); event.initEvent(type, true, true); element.dispatchEvent(event); }
    app.addEventListener("activated", function (event) {
        if (event.detail.arguments !== "forecast-runtime-first.json") { return; }
        var report = { passed: false, checks: [] }, root, now = Date.now(), before, model;
        var future = new Date(now + 2 * 3600000);
        var time = ("0" + future.getHours()).slice(-2) + ":" + ("0" + future.getMinutes()).slice(-2);
        var sourcePlan = { id: "forecast-plan", name: "图表测试方案", route: "ORAL", ester: "E2", doseMG: 2, extras: {},
            scheduleType: "DAILY", timeOfDay: [time], daysOfWeek: [], intervalDays: 1, isEnabled: true, createdAt: now };
        var task = HRT.Data.deleteAllRecords().then(function () { return HRT.Data.deleteAllPlans(); }).then(function () {
            Windows.Storage.ApplicationData.current.localSettings.values.bodyWeightKg = 55;
            return HRT.Data.saveRecord({ id: "forecast-actual", route: "ORAL", ester: "E2", doseMG: 2, extras: {}, timeH: now / 3600000 - 2 });
        }).then(function () { return HRT.Data.savePlan(sourcePlan); }).then(function () {
            before = JSON.stringify(HRT.Data.snapshot());
            return HRT.Forecast.simulate(HRT.Data.snapshot(), now, 55);
        }).then(function (result) {
            model = result;
            check(model.predictedEvents.length === 15, "Expected 15 daily future events");
            var currentBaseline = HRT.PK.concentration(model.baseline, model.nowH);
            var currentPlanned = HRT.PK.concentration(model.planned, model.nowH);
            var probe = model.forkH + 1;
            var base = HRT.PK.concentration(model.baseline, probe), planned = HRT.PK.concentration(model.planned, probe);
            check(Math.abs(currentBaseline - currentPlanned) < 1e-7, "Future events changed the current concentration");
            check(planned > base + 1, "Virtual future dose did not raise future concentration");
            check(model.baseline.timeH.length === 8641, "Expected five-minute sampling");
            check(JSON.stringify(HRT.Data.snapshot()) === before, "Forecast changed actual data");
            report.values = { currentBaseline: currentBaseline, currentPlanned: currentPlanned, futureBaseline: base,
                futurePlanned: planned, futureEvents: model.predictedEvents.length, samples: model.planned.timeH.length };
            report.checks.push("real native dual simulation", "future concentration changes", "current value unaffected", "virtual events not persisted");
            root = document.createElement("div"); root.style.width = "420px"; root.style.maxWidth = "100%"; document.body.appendChild(root);
            return WinJS.UI.Pages.render("/pages/sections/home.html", root);
        }).then(function () { return HRT.Home.refresh(); }).then(function () {
            var chart = root.querySelector("#home-chart"), svg = chart.querySelector("svg");
            check(svg.querySelectorAll("path").length >= 3, "History, baseline and planned paths were not rendered: " +
                chart.querySelector(".chart-message").textContent + "; " + root.querySelector("#home-status").textContent);
            var paths = svg.querySelectorAll("path");
            for (var i = 0; i < paths.length; i++) { check(!/NaN|Infinity/.test(paths[i].getAttribute("d")), "SVG path is invalid"); }
            var initialSummary = chart.querySelector(".chart-summary").textContent;
            fire(chart.querySelector("[data-chart-action='all']"), "click");
            check(chart.querySelector(".chart-summary").textContent !== initialSummary, "Full-range button did not change viewport");
            fire(chart.querySelector("[data-chart-action='zoom-in']"), "click");
            fire(chart.querySelector("[data-chart-action='reset']"), "click");
            check(chart.querySelector(".chart-summary").textContent === initialSummary, "Reset did not restore viewport");
            var rect = svg.getBoundingClientRect(), type = window.PointerEvent ? "pointerdown" : window.MSPointerEvent ? "MSPointerDown" : "mousedown";
            var pointer = document.createEvent("MouseEvents");
            pointer.initMouseEvent(type, true, true, window, 1, 0, 0, rect.left + rect.width * 0.65, rect.top + 100, false, false, false, false, 0, null);
            svg.dispatchEvent(pointer);
            check(chart.querySelector(".chart-readout").textContent.indexOf("pg/mL") >= 0, "Pointer selection did not show a concentration");
            root.style.width = "320px";
            var resized = document.createEvent("HTMLEvents"); resized.initEvent("resize", true, false); window.dispatchEvent(resized);
            check(Number(svg.getAttribute("viewBox").split(" ")[2]) <= 320, "Narrow chart did not resize");
            root.style.width = "420px"; window.dispatchEvent(resized);
            report.checks.push("real WinJS SVG rendering", "zoom/full/reset controls", "pointer readout", "narrow viewport resize");
            return HRT.Data.setPlanEnabled("forecast-plan", false);
        }).then(function () { return HRT.Home.refresh(); }).then(function () {
            check(root.querySelector(".chart-message").textContent.indexOf("0 次") >= 0, "Disabling a plan did not remove future predictions");
            check(JSON.stringify(HRT.Data.snapshot().records) === JSON.stringify(JSON.parse(before).records), "Plan toggle changed records");
            report.checks.push("plan toggle refreshes graph without changing records");
            return HRT.Data.setPlanEnabled("forecast-plan", true);
        }).then(function () { return HRT.Home.refresh(); }).then(function () {
            report.passed = true;
        }).then(null, function (error) { report.error = error.message; report.number = error.number; }).then(function () {
            return Windows.Storage.ApplicationData.current.localFolder.createFileAsync("forecast-runtime-first.json", Windows.Storage.CreationCollisionOption.replaceExisting);
        }).then(function (file) { return Windows.Storage.FileIO.writeTextAsync(file, JSON.stringify(report)); });
        event.setPromise(task);
    });
    app.start();
})();
