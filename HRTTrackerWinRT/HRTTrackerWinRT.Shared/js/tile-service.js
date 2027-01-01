(function () {
    "use strict";
    var interval = 900000, horizon = 7 * 86400000, taskName = "HRT.LiveTile.15Minutes.v1";
    var fileName = "tile-snapshot.json", cache = null, cacheKey = null, series = null, started = false;
    var queue = WinJS.Promise.as(), generation = 0, listeners = [], timer = null;
    var debounce = null, pending = false, running = false, lastError = null;
    var status = "等待生成磁贴内容", backgroundStatus = "";
    function settings() { return Windows.Storage.ApplicationData.current.localSettings.values; }
    function phone() { return !!(document.body && /\bphone\b/.test(document.body.className)); }
    function lastRunStatus() {
        var values = settings(), at = Number(values.tileBackgroundLastRun);
        if (!at || !isFinite(at)) { return "尚无后台任务运行记录。"; }
        var result = values.tileBackgroundRunStatus;
        var text = result === "running" ? "运行中（若长时间未更新，可能已被系统终止）" :
            result === "canceled" ? "已被系统取消" : result === "stale" ? "数据已过期，请打开此应用程序" :
            result === "failed" || values.tileBackgroundError ? "失败：" + (values.tileBackgroundError || "未知错误") : "成功";
        if (result === "success" && values.tileBackgroundToastBlocked) { text += "（用药通知已被系统阻止）"; }
        return "上次后台任务触发时间：" + HRT.Data.formatDate(new Date(at)) + "；状态：" + text + "。";
    }
    function notify() { listeners.slice().forEach(function (listener) { try { listener(); } catch (ignored) {} }); }
    function invalidate() {
        generation++;
        settings().tileRevision = HRT.Data.newId();
        cache = null; cacheKey = null;
        settings().tileMaintenancePending = true;
    }
    function persist(snapshot) {
        var storage = Windows.Storage, folder = storage.ApplicationData.current.localFolder;
        return folder.createFileAsync("tile-snapshot.tmp", storage.CreationCollisionOption.replaceExisting).then(function (file) {
            return storage.FileIO.writeTextAsync(file, JSON.stringify(snapshot)).then(function () {
                return file.moveAsync(folder, fileName, storage.NameCollisionOption.replaceExisting);
            });
        });
    }
    function build(token) {
        return HRT.Data.flush().then(function () { return HRT.Data.load(); }).then(function () {
            if (token !== generation) { return; }
            var now = Date.now(), values = settings(), data = HRT.Data.snapshot(), weight = HRT.Home.readWeight();
            var clock = HRT.Data.clock(), offset = new Date(now).getTimezoneOffset();
            var key = JSON.stringify([data, weight, clock, offset, values.liveTileEnabled !== false, values.medicationToastsEnabled === true]);
            if (cache && cacheKey === key && now >= cache.generatedAt && now < Math.min(cache.validUntil, cache.generatedAt + 6 * 3600000)) {
                return;
            }
            if (values.liveTileEnabled === false && values.medicationToastsEnabled !== true) {
                status = "动态磁贴与用药通知已关闭。"; notify(); return;
            }
            // Also invalidate on clock/zone changes discovered by the foreground timer.
            values.tileRevision = HRT.Data.newId(); cache = null; cacheKey = null;
            var until = now + horizon, actual = HRT.Forecast.actualEvents(data, now / 3600000);
            // A future-dated actual record needs a new input set when it is reached.
            // Do not silently treat it as already administered in precomputed values.
            data.records.forEach(function (record) { var at = record.timeH * 3600000; if (at > now) { until = Math.min(until, at); } });
            var pkKey = JSON.stringify([actual, weight]);
            var reusable = series && series.key === pkKey && now >= series.generatedAt && now < series.generatedAt + 6 * 3600000;
            var generatedAt = reusable ? series.generatedAt : now;
            until = Math.min(until, generatedAt + horizon);
            var snapshot = { version: 1, revision: values.tileRevision, generatedAt: generatedAt, validUntil: until,
                offset: offset, clock: clock, large: !(document.body && /\bphone\b/.test(document.body.className)),
                occurrences: HRT.TileCore.schedule(data, now, now + horizon, HRT.Data.describe), values: [] };
            // A coarse 15-minute grid is independent of the homepage's chart work.
            var simulation = reusable ? WinJS.Promise.as({ concPGmL: series.values }) :
                (values.liveTileEnabled !== false && HRT.Forecast.hasDose(actual) ? HRT.PK.simulate({ events: actual, bodyWeightKG: weight,
                    startTimeH: now / 3600000, endTimeH: (now + horizon) / 3600000, numberOfSteps: 673 }) : WinJS.Promise.as(null));
            return simulation.then(function (result) {
                if (token !== generation) { return; }
                if (result && (result.concPGmL.length !== 673 || result.concPGmL.some(function (v) { return typeof v !== "number" || !isFinite(v); }))) {
                    throw new Error("磁贴浓度快照无效");
                }
                snapshot.values = result ? result.concPGmL : Array.apply(null, new Array(673)).map(function () { return null; });
                // Empty histories and toast-only mode have no numeric PK series to reuse.
                if (values.liveTileEnabled !== false && result) { series = { key: pkKey, generatedAt: generatedAt, values: snapshot.values }; }
                return persist(snapshot).then(function () {
                    if (token !== generation || snapshot.revision !== values.tileRevision) { return; }
                    cache = snapshot; cacheKey = key;
                });
            });
        });
    }
    function run() {
        pending = false; running = true; lastError = null;
        var token = generation;
        var operation = queue.then(function () { if (token === generation) { return build(token); } }).then(function () {
            if (token !== generation) { return; }
            HRT.TileNotifications.apply(cache, Date.now(), settings().tileRevision, settings(), function () { return token === generation; });
            settings().tileMaintenancePending = false;
            status = "磁贴与用药提醒已更新。"; notify();
        });
        queue = operation.then(function () {}, function (error) {
            if (token === generation) {
                lastError = error; settings().tileMaintenancePending = true;
                status = "更新失败：" + error.message + "。请重试。"; notify();
            }
        }).then(function () {
            running = false;
            if (pending) { schedule(); }
        });
        return queue;
    }
    function schedule() {
        if (debounce !== null) { clearTimeout(debounce); }
        debounce = setTimeout(function () { debounce = null; if (!running && pending) { run(); } }, 750);
    }
    function refresh(force) {
        if (force) { invalidate(); }
        pending = true; schedule();
        // Data subscribers return immediately; the debounce crosses an event-loop turn.
    }
    function flush() {
        if (debounce !== null) { clearTimeout(debounce); debounce = null; }
        if (!running && pending) { run(); }
        return queue.then(function () {
            if (pending) { return flush(); }
            if (lastError) { throw lastError; }
        });
    }
    function maintain() { refresh(true); return flush(); }
    function publishCurrent() {
        // No PK, file I/O or reminder maintenance on the visibility-loss path.
        HRT.TileNotifications.apply(cache, Date.now(), settings().tileRevision, settings(), function () { return true; }, true);
    }
    function leaving() {
        try { publishCurrent(); }
        catch (error) { settings().tileMaintenancePending = true; status = "磁贴更新失败：" + error.message; notify(); }
    }
    function visibilityChanged() {
        if (document.hidden || document.msHidden) { leaving(); }
        else { visible(); }
    }
    function registrations(action) {
        var iterator = Windows.ApplicationModel.Background.BackgroundTaskRegistration.allTasks.first();
        while (iterator.hasCurrent) { var registration = iterator.current.value; if (registration.name === taskName) { action(registration); } iterator.moveNext(); }
    }
    function registerBackground() {
        var api = Windows.ApplicationModel.Background;
        return WinJS.Promise.as().then(function () {
            var found = false;
            registrations(function () { found = true; });
            return found ? api.BackgroundExecutionManager.getAccessStatus() : api.BackgroundExecutionManager.requestAccessAsync();
        }).then(function (access) {
            // Values 1/2 are Windows 8.1; 4/5 allow running this package on newer Windows.
            if ([1, 2, 4, 5].indexOf(access) < 0) {
                registrations(function (registration) { registration.unregister(true); });
                backgroundStatus = "后台刷新未获系统许可，磁贴和提醒无法更新。请在系统设置中允许后台运行后重新打开应用。"; notify(); return;
            }
            var found = false;
            registrations(function () { found = true; });
            if (!found) {
                var builder = new api.BackgroundTaskBuilder(); builder.name = taskName;
                builder.taskEntryPoint = "js\\tile-background.js";
                builder.setTrigger(new api.TimeTrigger(15, false)); builder.register();
            }
            backgroundStatus = ""; notify();
        }).then(null, function (error) { backgroundStatus = "后台刷新不可用：" + error.message; notify(); });
    }
    function visible() {
        if (!document.hidden && !document.msHidden) { refresh(false); notify(); }
    }
    function start() {
        if (started) { return queue; }
        started = true;
        // Desktop permission switches belong to Windows, including existing installs.
        if (!phone()) { settings().liveTileEnabled = true; settings().medicationToastsEnabled = true; }
        settings().tileLargeSupported = !phone();
        invalidate();
        HRT.Data.subscribe(function () { refresh(true); });
        document.addEventListener("visibilitychange", visibilityChanged);
        document.addEventListener("msvisibilitychange", visibilityChanged);
        var app = Windows.UI.WebUI.WebUIApplication;
        if (app) { app.addEventListener("resuming", visible); }
        timer = setInterval(visible, interval);
        setTimeout(function () { registerBackground(); }, 0);
        refresh(false);
    }
    function initSettings(element) {
        var toggle = element.querySelector("#live-tile-enabled"), toastToggle = element.querySelector("#medication-toasts-enabled");
        var feedback = element.querySelector("#tile-status"), bg = element.querySelector("#tile-background-status");
        if (!toggle) { return function () {}; }
        if (!phone()) {
            toggle.parentNode.parentNode.removeChild(toggle.parentNode);
            toastToggle.parentNode.parentNode.removeChild(toastToggle.parentNode);
        }
        toggle.checked = settings().liveTileEnabled !== false; toastToggle.checked = settings().medicationToastsEnabled === true;
        function draw() { feedback.textContent = status; bg.textContent = lastRunStatus() + (backgroundStatus ? " " + backgroundStatus : ""); }
        function update() {
            return HRT.MedicationUI.maintain(function () {}).then(null, function (error) { status = error.message; notify(); });
        }
        function change() { settings().liveTileEnabled = toggle.checked; settings().medicationToastsEnabled = toastToggle.checked; return update(); }
        function retry() { return update(); }
        toggle.addEventListener("change", change); toastToggle.addEventListener("change", change);
        element.querySelector("#tile-refresh").addEventListener("click", retry);
        listeners.push(draw); draw();
        return function () {
            toggle.removeEventListener("change", change); toastToggle.removeEventListener("change", change);
            element.querySelector("#tile-refresh").removeEventListener("click", retry);
            var index = listeners.indexOf(draw); if (index >= 0) { listeners.splice(index, 1); }
        };
    }
    WinJS.Namespace.define("HRT.Tiles", { start: start, refresh: refresh, flush: flush,
        maintain: maintain, publishCurrent: publishCurrent, leaving: leaving,
        registerBackground: registerBackground, initSettings: initSettings });
})();
