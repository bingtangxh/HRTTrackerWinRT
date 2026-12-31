(function () {
    "use strict";
    function createProbe() {
        if (typeof HRTTrackerWinRT_Native === "undefined" || !HRTTrackerWinRT_Native.CalendarProbe) {
            throw new Error("原生组件尚未加载，请确认已部署包含原生 DLL 的对应架构应用包。");
        }
        return new HRTTrackerWinRT_Native.CalendarProbe();
    }
    function init(element) {
        initSqlite(element);
        var year = element.querySelector("#native-probe-year");
        var button = element.querySelector("#native-probe-check");
        var status = element.querySelector("#native-probe-status");
        var probe;
        year.value = String(new Date().getFullYear());
        try {
            probe = createProbe();
            // Fixed expected answers exercise the projection and the century rule.
            var cases = [[1900, false], [2000, true], [2024, true], [2100, false]];
            cases.forEach(function (item) {
                if (probe.isLeapYear(item[0]) !== item[1]) { throw new Error("原生闰年自检失败：" + item[0]); }
            });
            status.textContent = "已连接：" + probe.getImplementationName() + "。4 项闰年自检通过。";
        } catch (error) {
            status.textContent = "原生组件验证失败：" + error.message;
            button.disabled = true;
            return;
        }
        button.addEventListener("click", function () {
            var text = year.value.trim(), value = Number(text);
            if (!/^\d{1,4}$/.test(text) || value < 1 || value > 9999) {
                year.setAttribute("aria-invalid", "true");
                status.textContent = "请输入 1–9999 之间的整数年份，例如 2024。";
                year.focus();
                return;
            }
            year.setAttribute("aria-invalid", "false");
            try {
                var result = probe.isLeapYear(value);
                status.textContent = value + " 年" + (result ? "是闰年" : "不是闰年") + "。结果来自 C++ 原生组件。";
            } catch (error) { status.textContent = "原生调用失败：" + error.message; }
        });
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
