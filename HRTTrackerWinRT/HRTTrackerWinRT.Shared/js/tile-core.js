// Shared with the background worker: no DOM, WinJS, database or PK dependency.
(function (root) {
    "use strict";
    var minute = 60000, day = 86400000;
    function ordinal(date) { var d = new Date(0); d.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate()); d.setUTCHours(0, 0, 0, 0); return d.getTime() / day; }
    function signature(item) {
        var extras = item.extras || {};
        return [item.route, item.ester, item.doseMG].concat(Object.keys(extras).sort().map(function (key) { return key + "=" + extras[key]; })).join("/");
    }
    function schedule(snapshot, now, until, describe) {
        var result = [], since = now - 7 * day;
        snapshot.plans.forEach(function (plan) {
            if (!plan.isEnabled) { return; }
            var date = new Date(since), anchor = ordinal(new Date(plan.createdAt)), seen = Object.create(null);
            date.setHours(0, 0, 0, 0);
            while (ordinal(date) <= ordinal(new Date(until))) {
                var delta = ordinal(date) - anchor;
                if (plan.scheduleType === "DAILY" || (plan.scheduleType === "WEEKLY" && plan.daysOfWeek.indexOf(date.getDay() || 7) >= 0) ||
                    (plan.scheduleType === "CUSTOM" && delta >= 0 && delta % plan.intervalDays === 0)) {
                    plan.timeOfDay.forEach(function (time) {
                        var at = new Date(date.getTime()); at.setHours(Number(time.slice(0, 2)), Number(time.slice(3)), 0, 0); at = at.getTime();
                        if (at < plan.createdAt || at < since || at > until || seen[at]) { return; }
                        seen[at] = true;
                        result.push({ id: plan.id + "/" + at, at: at, name: plan.name, description: describe(plan), key: signature(plan), matched: false });
                        if (result.length > 10000) { throw new Error("提醒时点过多，请减少启用方案或每日时间"); }
                    });
                }
                date.setDate(date.getDate() + 1);
            }
        });
        result.sort(function (a, b) { return a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
        var groups = Object.create(null);
        result.forEach(function (item) { (groups[item.key] || (groups[item.key] = [])).push(item); });
        // A real record can satisfy only one occurrence, within +/- one hour.
        // Include antiandrogen type and all dose parameters in the signature.
        snapshot.records.filter(function (r) { return r.timeH * 3600000 <= now; }).sort(function (a, b) { return a.timeH - b.timeH; }).forEach(function (record) {
            var items = groups[signature(record)] || [], at = record.timeH * 3600000, low = 0, high = items.length;
            while (low < high) { var mid = Math.floor((low + high) / 2); if (items[mid].at < at - 3600000) { low = mid + 1; } else { high = mid; } }
            var nearest = null;
            for (var i = low; i < items.length && items[i].at <= at + 3600000; i++) {
                if (!items[i].matched && (!nearest || Math.abs(items[i].at - at) < Math.abs(nearest.at - at))) { nearest = items[i]; }
            }
            if (nearest) { nearest.matched = true; }
        });
        result.forEach(function (item) { delete item.key; });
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
        var overdue = cache.occurrences.filter(function (item) { return !item.matched && item.at <= now && item.at >= now - 7 * day; });
        var next = cache.occurrences.filter(function (item) { return !item.matched && item.at > now; });
        var lines = ["暂无后续用药计划", ""];
        if (next.length) {
            lines[0] = next.filter(function (item) { return item.at === next[0].at; }).map(function (item) { return item.name; }).join("、");
            lines[1] = "下次 " + clock(next[0].at, cache.clock);
        }
        return { lines: lines, next: next, overdue: overdue, sampledAt: sampledAt, expires: Math.min(cache.validUntil, sampledAt + 30 * minute) };
    }
    function escape(value) { return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;"); }
    function tileXml(model, large) {
        var lines = model.lines.map(function (line) { return String(line).slice(0, 240); });
        function binding(template, values) { return '<binding template="' + template + '">' + values.map(function (line, i) { return '<text id="' + (i + 1) + '">' + escape(line) + '</text>'; }).join("") + '</binding>'; }
        return '<tile><visual version="2" lang="zh-CN">' + binding("TileWide310x150Text09", lines) +
            (large ? binding("TileSquare310x310TextList03", [lines[0], lines[1], "", "", "", "", "", "", ""]) : "") + '</visual></tile>';
    }
    // WinJS creates namespace properties as read-only on the global object.
    // A worker has no WinJS and needs its own namespace; never reassign an existing one.
    if (!root.HRT) { root.HRT = {}; }
    root.HRT.TileCore = { schedule: schedule, select: select, clock: clock, tileXml: tileXml, escape: escape };
})(this);
