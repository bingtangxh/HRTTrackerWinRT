(function () {
    "use strict";
    function init(element) {
        initSqlite(element);
    }
    function initSqlite(element) {
        var button = element.querySelector("#sqlite-probe-check");
        var status = element.querySelector("#sqlite-probe-status");
        if (!button || !status) { return; }
        status.textContent = "尚未验证。测试数据会保留，可再次运行检查持久化。";
        button.addEventListener("click", function () {
            button.disabled = true;
            status.textContent = "正在验证 SQLite…";
            WinJS.Promise.as().then(function () {
                return new HRTTrackerWinRT_Native.SqliteProbe().runAsync();
            }).then(function (json) {
                var result = JSON.parse(json);
                if (!result.passed) {
                    status.textContent = "SQLite 验证失败（" + result.phase + "）：" + result.error;
                    return;
                }
                status.textContent = "SQLite " + result.version + " 验证通过。运行次数：" + result.previousCount +
                    " → " + result.currentCount + "；完整性：" + result.integrity + "；文本：" + result.sample;
            }, function (error) {
                status.textContent = "SQLite 验证失败：" + error.message;
            }).then(function () { button.disabled = false; });
        });
    }
    WinJS.Namespace.define("HRT.NativeProbe", { init: init });
})();
