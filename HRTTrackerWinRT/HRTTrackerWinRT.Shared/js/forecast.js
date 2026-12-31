(function () {
    "use strict";
    var hourMS = 3600000, dayMS = 86400000;
    function requireValue(condition, message) { if (!condition) { throw new Error(message); } }
    function clone(value) { return JSON.parse(JSON.stringify(value)); }
    function ordinal(date) {
        var utc = new Date(0);
        utc.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
        utc.setUTCHours(0, 0, 0, 0);
        return utc.getTime() / dayMS;
    }
    function generate(plans, from, until) {
        var start = from.getTime(), end = until.getTime();
        requireValue(isFinite(start) && isFinite(end) && end >= start && end - start <= 367 * dayMS,
            "预测时间范围无效或超过一年");
        var results = [];
        plans.forEach(function (plan) {
            if (!plan.isEnabled || plan.route === "ANTIANDROGEN") { return; }
            HRT.Data.validatePlan(plan);
            var anchor = ordinal(new Date(plan.createdAt));
            var day = new Date(start); day.setHours(0, 0, 0, 0);
            var lastDay = ordinal(until), seen = Object.create(null);
            while (ordinal(day) <= lastDay) {
                var difference = ordinal(day) - anchor;
                var matches = plan.scheduleType === "DAILY" ||
                    (plan.scheduleType === "WEEKLY" && plan.daysOfWeek.indexOf(day.getDay() || 7) >= 0) ||
                    (plan.scheduleType === "CUSTOM" && difference >= 0 && difference % plan.intervalDays === 0);
                if (matches) {
                    plan.timeOfDay.forEach(function (time) {
                        var date = new Date(day.getTime());
                        // Local civil dates, not repeated additions of 24 elapsed hours.
                        // Date resolves a DST gap forward and an overlap to its first occurrence.
                        date.setHours(Number(time.slice(0, 2)), Number(time.slice(3)), 0, 0);
                        var timestamp = date.getTime();
                        if (timestamp <= start || timestamp > end || seen[timestamp]) { return; }
                        seen[timestamp] = true;
                        results.push({ id: "forecast/" + encodeURIComponent(plan.id) + "/" + timestamp,
                            planId: plan.id, planName: plan.name, isPredicted: true, route: plan.route,
                            ester: plan.ester, doseMG: plan.doseMG, extras: clone(plan.extras), timeH: timestamp / hourMS });
                        requireValue(results.length <= 10000, "未来预测事件过多，请减少启用方案或每日用药时间");
                    });
                }
                day.setDate(day.getDate() + 1);
            }
        });
        return results.sort(order);
    }
    function order(a, b) { return a.timeH - b.timeH || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); }
    function filterConflicts(predictions, records, windowH) {
        if (windowH === undefined) { windowH = 1; }
        requireValue(typeof windowH === "number" && isFinite(windowH) && windowH >= 0, "用药冲突窗口无效");
        var groups = Object.create(null);
        records.forEach(function (record) {
            var key = record.route + "/" + record.ester;
            (groups[key] || (groups[key] = [])).push(record.timeH);
        });
        Object.keys(groups).forEach(function (key) { groups[key].sort(function (a, b) { return a - b; }); });
        return predictions.filter(function (prediction) {
            var times = groups[prediction.route + "/" + prediction.ester] || [], low = 0, high = times.length;
            // Original Android rule: strictly after an actual dose, up to one hour inclusive.
            while (low < high) {
                var mid = Math.floor((low + high) / 2);
                if (times[mid] < prediction.timeH) { low = mid + 1; } else { high = mid; }
            }
            return low === 0 || prediction.timeH > times[low - 1] + windowH;
        });
    }
    function actualEvents(snapshot, nowH) {
        return snapshot.records.filter(function (item) { return item.route !== "ANTIANDROGEN" && item.timeH <= nowH; }).sort(order);
    }
    function hasDose(events) {
        return events.some(function (item) {
            return item.route !== "PATCH_REMOVE" && (item.doseMG > 0 ||
                (item.route === "PATCH_APPLY" && item.extras.RELEASE_RATE_UG_PER_DAY > 0));
        });
    }
    function simulate(snapshot, nowMS, weight) {
        return WinJS.Promise.as().then(function () {
            var nowH = nowMS / hourMS, start = nowH - 360, end = nowH + 360;
            var actual = actualEvents(snapshot, nowH);
            var predictions = filterConflicts(generate(snapshot.plans, new Date(nowMS), new Date(nowMS + 360 * hourMS)), actual);
            if (!hasDose(actual) && !hasDose(predictions)) { return null; }
            var combined = actual.concat(predictions).sort(order);
            requireValue(combined.length <= 10000, "用于预测的用药事件过多，已停止计算");
            // Normally five minutes/point. Keep an odd count so now is an exact
            // sample, and respect the native 25-million event/point work bound.
            var steps = Math.min(8641, Math.floor(25000000 / Math.max(1, combined.length)));
            if (steps % 2 === 0) { steps--; }
            var request = { bodyWeightKG: weight, startTimeH: start, endTimeH: end, numberOfSteps: steps };
            request.events = actual;
            return HRT.PK.simulate(request).then(function (baseline) {
                if (!predictions.length) { return { baseline: baseline, planned: baseline }; }
                request.events = combined;
                return HRT.PK.simulate(request).then(function (planned) { return { baseline: baseline, planned: planned }; });
            }).then(function (results) {
                return { baseline: results.baseline, planned: results.planned, actualEvents: actual,
                    predictedEvents: predictions, nowH: nowH, startH: start, endH: end,
                    forkH: predictions.length ? predictions[0].timeH : null, generatedAt: nowMS,
                    stepMinutes: (end - start) / (steps - 1) * 60 };
            });
        });
    }
    WinJS.Namespace.define("HRT.Forecast", { generate: generate, filterConflicts: filterConflicts,
        actualEvents: actualEvents, hasDose: hasDose, simulate: simulate });
})();
