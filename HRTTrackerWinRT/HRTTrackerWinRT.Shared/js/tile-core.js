// Shared with the background worker: no DOM, WinJS, database or PK dependency.
(function (root) {
    "use strict";
    var minute = 60000, day = 86400000;
    function ordinal(date) { var d = new Date(0); d.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate()); d.setUTCHours(0, 0, 0, 0); return d.getTime() / day; }
    function schedule(snapshot, now, until, describe) {
        var result = [];
        snapshot.plans.forEach(function (plan) {
            if (!plan.isEnabled) { return; }
            var date = new Date(now), anchor = ordinal(new Date(plan.createdAt)), seen = Object.create(null);
            date.setHours(0, 0, 0, 0);
            while (ordinal(date) <= ordinal(new Date(until))) {
                var delta = ordinal(date) - anchor;
                if (plan.scheduleType === "DAILY" || (plan.scheduleType === "WEEKLY" && plan.daysOfWeek.indexOf(date.getDay() || 7) >= 0) ||
                    (plan.scheduleType === "CUSTOM" && delta >= 0 && delta % plan.intervalDays === 0)) {
                    plan.timeOfDay.forEach(function (time) {
                        var at = new Date(date.getTime()); at.setHours(Number(time.slice(0, 2)), Number(time.slice(3)), 0, 0); at = at.getTime();
                        if (at < plan.createdAt || at <= now || at > until || seen[at]) { return; }
                        seen[at] = true;
                        result.push({ id: plan.id + "/" + at, at: at, name: plan.name, description: describe(plan) });
                        if (result.length > 10000) { throw new Error("提醒时点过多，请减少启用方案或每日时间"); }
                    });
                }
                date.setDate(date.getDate() + 1);
            }
        });
        result.sort(function (a, b) { return a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
        return result;
    }
    function clock(at, format) {
        var date = new Date(at), h = date.getHours(), m = ("0" + date.getMinutes()).slice(-2);
        return (date.getMonth() + 1) + "/" + date.getDate() + " " + (format === "12HourClock" ? (h < 12 ? "上午 " : "下午 ") + (h % 12 || 12) : ("0" + h).slice(-2)) + ":" + m;
    }
    function select(cache, now, revision) {
        if (!cache || cache.version !== 1 || cache.revision !== revision || !isFinite(cache.generatedAt) || !isFinite(cache.validUntil) ||
            now < cache.generatedAt || now >= cache.validUntil || new Date(now).getTimezoneOffset() !== cache.offset ||
            !Array.isArray(cache.values) || !cache.values.length || !Array.isArray(cache.occurrences)) { return null; }
        var index = Math.floor((now - cache.generatedAt) / (15 * minute));
        var value = cache.values[index];
        if (index >= cache.values.length || (value !== null && (typeof value !== "number" || !isFinite(value)))) { return null; }
        var sampledAt = cache.generatedAt + index * 15 * minute;
        var next = cache.occurrences.filter(function (item) { return item.at > now; });
        var lines = [value === null ? "暂无浓度数据" : "雌二醇 ≈ " + Math.max(0, value).toFixed(1) + " pg/mL", "暂无后续用药计划"];
        if (next.length) {
            lines[1] = "下次 " + clock(next[0].at, cache.clock) + " · " + next.filter(function (item) { return item.at === next[0].at; }).map(function (item) { return item.name; }).join("、");
        }
        return { lines: lines, next: next, sampledAt: sampledAt, expires: Math.min(cache.validUntil, sampledAt + 30 * minute) };
    }
    function escape(value) { return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;"); }
    function tileXml(model, large) {
        var lines = model.lines.map(function (line) { return String(line).slice(0, 240); });
        function binding(template, values) { return '<binding template="' + template + '">' + values.map(function (line, i) { return '<text id="' + (i + 1) + '">' + escape(line) + '</text>'; }).join("") + '</binding>'; }
        return '<tile><visual version="2" lang="zh-CN">' + binding("TileWide310x150Text01", lines.concat(["", ""]).slice(0, 5)) +
            (large ? binding("TileSquare310x310TextList03", lines.concat(["", "", "", "", "", "", ""]).slice(0, 9)) : "") + '</visual></tile>';
    }
    // WinJS creates namespace properties as read-only on the global object.
    // A worker has no WinJS and needs its own namespace; never reassign an existing one.
    if (!root.HRT) { root.HRT = {}; }
    root.HRT.TileCore = { schedule: schedule, select: select, clock: clock, tileXml: tileXml, escape: escape };
})(this);
