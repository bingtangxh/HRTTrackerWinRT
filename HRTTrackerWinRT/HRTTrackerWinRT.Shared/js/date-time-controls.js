(function () {
    "use strict";
    // Phone WinJS 2.1 has neither DatePicker nor TimePicker. Keep dates as plain
    // selectors and accept a validated time string, honoring the selected clock.
    var timeInputId = 0;
    function select(label) {
        var control = document.createElement("select");
        control.setAttribute("aria-label", label);
        return control;
    }
    function option(control, value, label) {
        var element = document.createElement("option");
        element.value = String(value); element.textContent = label; control.appendChild(element);
    }
    function pad(value) { return ("0" + value).slice(-2); }
    function prepare(host) {
        host.className = "date-time-selector";
        host.setAttribute("role", "group");
    }
    function datePicker(host, current) {
        if (typeof WinJS.UI.DatePicker === "function") { return new WinJS.UI.DatePicker(host, { current: current }); }
        prepare(host);
        // Populate detached selects; Phone's native select projection is costly
        // when hundreds of options are inserted into a connected element.
        var year = select("年"), month = select("月"), day = select("日");
        var firstYear = Math.min(1900, current.getFullYear()), lastYear = Math.max(new Date().getFullYear() + 100, current.getFullYear());
        var value;
        for (value = firstYear; value <= lastYear; value++) { option(year, value, value + " 年"); }
        for (value = 1; value <= 12; value++) { option(month, value, value + " 月"); }
        function updateDays(preferred) {
            var count = new Date(Number(year.value), Number(month.value), 0).getDate();
            day.textContent = "";
            for (var index = 1; index <= count; index++) { option(day, index, index + " 日"); }
            day.value = String(Math.min(preferred || 1, count));
        }
        function changeMonth() { updateDays(Number(day.value)); }
        year.addEventListener("change", changeMonth); month.addEventListener("change", changeMonth);
        var picker = {};
        Object.defineProperty(picker, "current", {
            get: function () { return new Date(Number(year.value), Number(month.value) - 1, Number(day.value)); },
            set: function (date) {
                // Existing data may be outside the initial selector range.
                var targetYear = date.getFullYear();
                if (targetYear < firstYear || targetYear > lastYear) { option(year, targetYear, targetYear + " 年"); }
                year.value = String(targetYear); month.value = String(date.getMonth() + 1); updateDays(date.getDate());
            }
        });
        picker.current = current; host.winControl = picker;
        host.appendChild(year); host.appendChild(month); host.appendChild(day);
        return picker;
    }
    function timeHint(clock) {
        return clock === "12HourClock" ? "请输入 h:mm，例如 9:05；小时为 1–12，分钟为 00–59，并选择上午或下午。" :
            "请输入 HH:mm，例如 09:05 或 23:30；小时为 0–23，分钟为 00–59。";
    }
    function timePicker(host, current, initialClock, options) {
        if (typeof WinJS.UI.TimePicker === "function") { return new WinJS.UI.TimePicker(host, { current: current, clock: initialClock, minuteIncrement: 1 }); }
        prepare(host);
        options = options || {};
        var text = document.createElement("input"), period = document.createElement("select"), feedback = document.createElement("p");
        var id = "med-time-" + (++timeInputId), clock = initialClock, reported = false;
        text.type = "text"; text.className = "time-text-input"; text.id = id;
        text.setAttribute("aria-label", "时间，小时:分钟"); text.setAttribute("aria-describedby", (options.describedBy ? options.describedBy + " " : "") + id + "-feedback");
        period.className = "time-period-options"; period.setAttribute("aria-label", "上午或下午");
        feedback.id = id + "-feedback"; feedback.className = "time-input-feedback"; feedback.setAttribute("aria-live", "polite");
        host.appendChild(text); host.appendChild(period); host.appendChild(feedback);
        option(period, "am", "上午"); option(period, "pm", "下午");
        function hint() { return timeHint(clock); }
        function parsed() {
            var match = /^(\d{1,2}):(\d{2})$/.exec(text.value.trim());
            if (!match) { return null; }
            var hour = Number(match[1]), minute = Number(match[2]), is12 = clock === "12HourClock";
            if (minute > 59 || hour < (is12 ? 1 : 0) || hour > (is12 ? 12 : 23)) { return null; }
            if (is12) { hour = hour % 12 + (period.value === "pm" ? 12 : 0); }
            return new Date(2000, 0, 15, hour, minute);
        }
        function showValidation(report) {
            reported = report;
            var valid = !!parsed();
            text.setAttribute("aria-invalid", report && !valid ? "true" : "false");
            feedback.className = "time-input-feedback" + (report && !valid ? " is-error" : "");
            feedback.textContent = (report && !valid ? "时间格式有误，请检查。" : "") + (options.showHint === false ? "" : hint());
            return valid;
        }
        text.addEventListener("blur", function () { showValidation(true); });
        text.addEventListener("input", function () { showValidation(reported); });
        function fill(date) {
            var is12 = clock === "12HourClock";
            host.className = "date-time-selector" + (is12 ? " time-12-hour" : "");
            text.value = pad(is12 ? date.getHours() % 12 || 12 : date.getHours()) + ":" + pad(date.getMinutes());
            period.value = date.getHours() < 12 ? "am" : "pm";
            text.placeholder = is12 ? "例如 9:05" : "例如 09:05";
            period.hidden = !is12;
            showValidation(false);
        }
        var picker = { validate: function () { return showValidation(true); }, focus: function () { text.focus(); } };
        Object.defineProperties(picker, {
            current: {
                get: function () {
                    var date = parsed();
                    if (!date) { showValidation(true); text.focus(); throw new Error("请检查用药时间。" + hint()); }
                    return date;
                },
                set: fill
            },
            clock: {
                get: function () { return clock; },
                set: function (value) {
                    if (value === clock) { return; }
                    var date = parsed(); clock = value;
                    if (date) { fill(date); }
                    else {
                        period.hidden = clock !== "12HourClock";
                        host.className = "date-time-selector" + (clock === "12HourClock" ? " time-12-hour" : "");
                        showValidation(true);
                    }
                }
            }
        });
        fill(current); host.winControl = picker;
        return picker;
    }
    WinJS.Namespace.define("HRT.DateTimeControls", { datePicker: datePicker, timePicker: timePicker, timeHint: timeHint });
})();
