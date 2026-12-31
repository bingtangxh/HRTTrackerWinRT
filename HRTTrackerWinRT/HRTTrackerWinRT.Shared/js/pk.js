(function () {
    "use strict";
    function simulate(request) {
        // Capture the caller's input before the asynchronous native boundary.
        var json;
        try { json = JSON.stringify(request); }
        catch (error) { return WinJS.Promise.as().then(function () { throw error; }); }
        return WinJS.Promise.as().then(function () {
            if (typeof HRTTrackerWinRT_Native === "undefined" || !HRTTrackerWinRT_Native.Pharmacokinetics) {
                throw new Error("药代动力学组件未加载，请部署包含原生组件的对应架构应用包。");
            }
            return new HRTTrackerWinRT_Native.Pharmacokinetics().simulateAsync(json);
        }).then(function (response) {
            var result = JSON.parse(response);
            if (!result.ok) { throw new Error("浓度计算失败：" + result.error); }
            return result.data;
        });
    }
    function concentration(result, hour) {
        var times = result.timeH, values = result.concPGmL;
        if (!times.length || times.length !== values.length || typeof hour !== "number" || !isFinite(hour)) { return null; }
        if (hour <= times[0]) { return values[0]; }
        if (hour >= times[times.length - 1]) { return values[values.length - 1]; }
        var low = 0, high = times.length - 1;
        while (high - low > 1) {
            var mid = Math.floor((low + high) / 2);
            if (times[mid] === hour) { return values[mid]; }
            if (times[mid] < hour) { low = mid; } else { high = mid; }
        }
        return times[high] <= times[low] ? values[low] :
            values[low] + (values[high] - values[low]) * ((hour - times[low]) / (times[high] - times[low]));
    }
    WinJS.Namespace.define("HRT.PK", { simulate: simulate, concentration: concentration });
})();
