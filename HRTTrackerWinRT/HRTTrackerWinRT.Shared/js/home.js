(function () {
    "use strict";
    var controllers = [];
    function validWeight(value) {
        return typeof value === "number" && isFinite(value) && value > 0 && value <= 300;
    }
    function readWeight() {
        try {
            var value = Number(Windows.Storage.ApplicationData.current.localSettings.values.bodyWeightKg);
            return validWeight(value) ? value : 55;
        } catch (error) { return 55; }
    }
    function hasSavedWeight() {
        try { return validWeight(Number(Windows.Storage.ApplicationData.current.localSettings.values.bodyWeightKg)); }
        catch (error) { return false; }
    }
    function hidden() { return !!(document.hidden || document.msHidden); }
    function init(element) {
        var value = element.querySelector("#home-concentration");
        var status = element.querySelector("#home-status");
        var updated = element.querySelector("#home-updated");
        var weightLabel = element.querySelector("#home-weight");
        var weightNotice = element.querySelector("#home-weight-notice");
        var retry = element.querySelector("#home-retry");
        var chartHost = element.querySelector("#home-chart");
        var chart = chartHost ? HRT.ConcentrationChart.init(chartHost) : null;
        var forecastCache = null, forecastKey = null;
        var disposed = false, generation = 0, running = false, work = null, pending = false;

        function updateForecast(snapshot, now, weight, token, events) {
            if (!chart || disposed || token !== generation) { return WinJS.Promise.as(); }
            var key = JSON.stringify({ records: events, plans: snapshot.plans, weight: weight,
                offset: new Date(now).getTimezoneOffset() });
            var cached = forecastCache && forecastKey === key && now >= forecastCache.generatedAt &&
                now - forecastCache.generatedAt < 900000 &&
                (forecastCache.forkH === null || now / 3600000 < forecastCache.forkH);
            if (cached) {
                forecastCache.nowH = now / 3600000;
                chart.update(forecastCache);
                chartHost.setAttribute("aria-busy", "false");
                return WinJS.Promise.as();
            }
            chartHost.setAttribute("aria-busy", "true");
            return HRT.Forecast.simulate(snapshot, now, weight).then(function (model) {
                if (disposed || token !== generation) { return; }
                forecastCache = model; forecastKey = key;
                if (model) { chart.update(model); }
                else { chart.clear(); }
            }).then(null, function (error) {
                if (!disposed && token === generation) { chart.clear("曲线计算失败：" + error.message); retry.hidden = false; }
            }).then(function () { if (!disposed && token === generation) { chartHost.setAttribute("aria-busy", "false"); } });
        }

        function clear(message, error) {
            value.textContent = "—";
            status.textContent = message;
            status.className = error ? "home-status is-error" : "home-status";
            updated.textContent = "";
            updated.setAttribute("datetime", "");
            retry.hidden = !error;
        }
        function run() {
            var token = generation;
            // WinJS may run completed promise continuations synchronously.
            // Keep activity separate from the promise assignment itself.
            running = true;
            clear("正在计算…", false);
            element.setAttribute("aria-busy", "true");
            weightLabel.textContent = String(readWeight());
            if (weightNotice) { weightNotice.hidden = hasSavedWeight(); }
            work = WinJS.Promise.as().then(function () {
                return HRT.Data.flush();
            }).then(function () {
                return HRT.Data.load();
            }).then(function () {
                if (disposed || token !== generation) { return; }
                var now = Date.now(), nowH = now / 3600000, weight = readWeight();
                weightLabel.textContent = String(weight);
                // Use all actual past records. Truncation could lose a long-worn patch
                // or the tail of a long-acting injection. Plans are not inputs here.
                var snapshot = HRT.Data.snapshot();
                var events = snapshot.records.filter(function (item) {
                    return item.timeH <= nowH && item.route !== "ANTIANDROGEN";
                }).sort(function (a, b) { return a.timeH - b.timeH; });
                var hasDose = events.some(function (item) {
                    return item.route !== "PATCH_REMOVE" && (item.doseMG > 0 ||
                        (item.route === "PATCH_APPLY" && item.extras.RELEASE_RATE_UG_PER_DAY > 0));
                });
                if (!hasDose) {
                    clear("暂无已发生的雌激素用药记录，请先添加用药记录。", false);
                    return updateForecast(snapshot, now, weight, token, events);
                }
                // The first point is exactly now: no long curve or interpolation
                // is needed just to display current concentration.
                return HRT.PK.simulate({ events: events, bodyWeightKG: weight,
                    startTimeH: nowH, endTimeH: nowH + 1 / 3600, numberOfSteps: 2 }).then(function (result) {
                    if (disposed || token !== generation) { return; }
                    var concentration = result.concPGmL[0];
                    if (result.timeH.length !== 2 || typeof concentration !== "number" || !isFinite(concentration)) {
                        throw new Error("计算组件未返回有效的当前浓度");
                    }
                    // Suppress only negative roundoff at zero in the display.
                    value.textContent = Math.max(0, concentration).toFixed(1);
                    status.textContent = "根据已记录用药估算";
                    status.className = "home-status";
                    updated.textContent = "计算时间：" + HRT.Data.formatDate(new Date(now));
                    updated.setAttribute("datetime", new Date(now).toISOString());
                }).then(function () { return updateForecast(snapshot, now, weight, token, events); });
            }).then(null, function (error) {
                if (!disposed && token === generation) {
                    clear("浓度计算失败：" + error.message, true);
                    if (chart) { chart.clear("尚未完成浓度计算，请重试"); chartHost.setAttribute("aria-busy", "false"); }
                }
            }).then(function () {
                running = false;
                if (disposed) { return; }
                if (pending) { pending = false; return run(); }
                element.setAttribute("aria-busy", "false");
            });
            return work;
        }
        function refresh() {
            if (disposed) { return WinJS.Promise.as(); }
            generation++;
            if (running) {
                pending = true;
                // An in-flight result no longer corresponds to the current inputs.
                clear("正在计算…", false);
                return work;
            }
            return run();
        }
        function visible() { if (!hidden()) { refresh(); } }
        retry.addEventListener("click", refresh);
        var unsubscribe = HRT.Data.subscribe(refresh);
        var timer = setInterval(visible, 60000);
        document.addEventListener("visibilitychange", visible);
        document.addEventListener("msvisibilitychange", visible);
        var webApp = Windows.UI && Windows.UI.WebUI && Windows.UI.WebUI.WebUIApplication;
        if (webApp) { webApp.addEventListener("resuming", visible); }
        var controller = {
            refresh: refresh,
            dispose: function () {
                if (disposed) { return; }
                disposed = true;
                generation++;
                clearInterval(timer);
                unsubscribe();
                retry.removeEventListener("click", refresh);
                document.removeEventListener("visibilitychange", visible);
                document.removeEventListener("msvisibilitychange", visible);
                if (webApp) { webApp.removeEventListener("resuming", visible); }
                if (chart) { chart.dispose(); }
                forecastCache = null;
                var index = controllers.indexOf(controller);
                if (index >= 0) { controllers.splice(index, 1); }
            }
        };
        controllers.push(controller);
        controller.ready = refresh();
        return controller;
    }
    WinJS.Namespace.define("HRT.Home", {
        init: init, readWeight: readWeight, validWeight: validWeight,
        refresh: function () { return WinJS.Promise.join(controllers.map(function (controller) { return controller.refresh(); })); }
    });
})();
