(function () {
    "use strict";
    var routes = { INJECTION: "注射", ORAL: "口服", SUBLINGUAL: "舌下", GEL: "凝胶", PATCH_APPLY: "贴片", PATCH_REMOVE: "移除贴片", ANTIANDROGEN: "抗雄口服" };
    var esters = { E2: "雌二醇", EB: "苯甲酸雌二醇", EV: "戊酸雌二醇", EC: "环戊丙酸雌二醇", EN: "庚酸雌二醇" };
    var antiAndrogens = ["醋酸环丙孕酮", "醋酸甲羟孕酮", "比卡鲁胺", "螺内酯"];
    function e2Factor(ester) { return 272.38 / ({ E2: 272.38, EB: 376.50, EV: 356.50, EC: 396.58, EN: 384.56 })[ester]; }
    var state = null, loading = null, listeners = [], nativeStore = null;
    var queue = WinJS.Promise.as();
    function clone(value) { return JSON.parse(JSON.stringify(value)); }
    function finite(value) { return typeof value === "number" && isFinite(value); }
    function requireValue(condition, message) { if (!condition) { throw new Error(message); } }
    function availableEsters(route) {
        return route === "INJECTION" ? Object.keys(esters) :
            (route === "ORAL" || route === "SUBLINGUAL" ? ["E2", "EV"] : ["E2"]);
    }
    function validateMedication(item) {
        requireValue(item && typeof item.id === "string" && item.id.length > 0, "缺少数据标识");
        requireValue(Object.prototype.hasOwnProperty.call(routes, item.route), "请选择有效的给药途径");
        requireValue(availableEsters(item.route).indexOf(item.ester) >= 0, "药物类型与给药途径不匹配");
        requireValue(item.extras && typeof item.extras === "object" && !Array.isArray(item.extras), "附加参数无效");
        Object.keys(item.extras).forEach(function (key) { requireValue(finite(item.extras[key]), "附加参数必须是有效数字"); });
        var rate = item.extras.RELEASE_RATE_UG_PER_DAY;
        requireValue(finite(item.doseMG) && item.doseMG >= 0, "剂量必须是有效的非负数");
        if (item.route === "PATCH_APPLY" && rate !== undefined) {
            requireValue(finite(rate) && rate > 0, "贴片释放速率必须大于 0");
        } else if (item.route !== "PATCH_REMOVE") {
            requireValue(item.doseMG > 0, "剂量必须大于 0");
        }
        if (item.route === "SUBLINGUAL") {
            var tier = item.extras.SUBLINGUAL_TIER;
            requireValue(finite(tier) && tier % 1 === 0 && tier >= 0 && tier <= 3, "请选择舌下含服档位");
        }
        if (item.route === "ANTIANDROGEN") {
            var type = item.extras.ANTI_ANDROGEN_TYPE;
            requireValue(finite(type) && type % 1 === 0 && type >= 0 && type < antiAndrogens.length, "请选择抗雄药物");
        }
    }
    function validateRecord(item) {
        validateMedication(item);
        requireValue(finite(item.timeH) && !isNaN(new Date(item.timeH * 3600000).getTime()), "用药日期或时间无效");
    }
    function validatePlan(item) {
        validateMedication(item);
        requireValue(typeof item.name === "string" && item.name.trim().length > 0 && item.name.length <= 100, "请输入不超过 100 字的方案名称");
        requireValue(["DAILY", "WEEKLY", "CUSTOM"].indexOf(item.scheduleType) >= 0, "请选择给药周期");
        requireValue(Array.isArray(item.timeOfDay) && item.timeOfDay.length > 0, "至少添加一个用药时间");
        var times = {};
        item.timeOfDay.forEach(function (time) {
            requireValue(typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time), "用药时间无效");
            requireValue(!times[time], "用药时间不能重复"); times[time] = true;
        });
        requireValue(Array.isArray(item.daysOfWeek), "每周日期无效");
        var days = {};
        item.daysOfWeek.forEach(function (day) {
            requireValue(finite(day) && day % 1 === 0 && day >= 1 && day <= 7 && !days[day], "每周日期无效"); days[day] = true;
        });
        requireValue(item.scheduleType !== "WEEKLY" || item.daysOfWeek.length > 0, "请至少选择一星期中的一天");
        requireValue(finite(item.intervalDays) && item.intervalDays > 0 && item.intervalDays % 1 === 0, "间隔天数必须是正整数");
        requireValue(typeof item.isEnabled === "boolean" && finite(item.createdAt) && !isNaN(new Date(item.createdAt).getTime()), "方案状态或创建时间无效");
    }
    function validateData(data) {
        requireValue(data && data.version === 1 && Array.isArray(data.records) && Array.isArray(data.plans), "数据格式不受支持");
        [data.records, data.plans].forEach(function (items, group) {
            var ids = Object.create(null);
            items.forEach(function (item) {
                (group === 0 ? validateRecord : validatePlan)(item);
                requireValue(!ids[item.id], "数据标识重复"); ids[item.id] = true;
            });
        });
        return data;
    }
    function invoke(command) {
        return WinJS.Promise.as().then(function () {
            requireValue(typeof HRTTrackerWinRT_Native !== "undefined" && HRTTrackerWinRT_Native.MedicationStore,
                "SQLite 数据组件未加载，请部署包含原生组件的对应架构应用包。");
            if (!nativeStore) { nativeStore = new HRTTrackerWinRT_Native.MedicationStore(); }
            return nativeStore.executeAsync(JSON.stringify(command));
        }).then(function (json) {
            var result = JSON.parse(json);
            if (!result.ok) { throw new Error("无法访问用药数据库：" + result.error); }
            return result.data;
        });
    }
    function load() {
        if (state) { return WinJS.Promise.as(); }
        if (loading) { return loading; }
        // Legacy medication-data.json files are deliberately not imported.
        loading = invoke({ operation: "load" }).then(function (data) {
            state = validateData(data);
        }).then(function () { loading = null; }, function (error) { loading = null; throw error; });
        return loading;
    }
    function notify() { listeners.slice().forEach(function (listener) {
        try { listener(); } catch (error) { if (WinJS.log) { WinJS.log(error.message, "HRT", "error"); } }
    }); }
    function mutate(command, validate) {
        var operation = queue.then(load).then(function () {
            if (validate) { validate(); }
            return invoke(command);
        }).then(function (data) {
            state = validateData(data);
            notify();
        });
        queue = operation.then(function () {}, function () {});
        return operation;
    }
    function upsert(collection, item, validate) {
        // Capture now: callers may continue changing their form while I/O is queued.
        var copy = clone(item);
        return mutate({ operation: collection === "records" ? "saveRecord" : "savePlan", item: copy }, function () { validate(copy); });
    }
    function remove(collection, id) {
        return mutate({ operation: collection === "records" ? "deleteRecord" : "deletePlan", id: id });
    }
    function query(command) {
        // Observe previously queued writes without notifying UI subscribers for a read.
        return queue.then(load).then(function () { return invoke(command); });
    }
    function snapshot() {
        requireValue(state !== null, "数据尚未加载");
        return clone(state);
    }
    function getEditorData(kind, options) {
        requireValue(state !== null, "数据尚未加载");
        options = options || {};
        function item(items, id) {
            if (!id) { return null; }
            for (var i = 0; i < items.length; i++) { if (items[i].id === id) { return clone(items[i]); } }
            return null;
        }
        // Opening a form must not serialize/copy an entire medication history.
        return { original: item(kind === "plan" ? state.plans : state.records, options.id),
            sourcePlan: item(state.plans, options.planId),
            plans: kind === "record" && options.fromPlan && !options.id && !options.planId ?
                clone(state.plans.filter(function (plan) { return plan.isEnabled; })) : [] };
    }
    function newId() {
        var buffer = Windows.Security.Cryptography.CryptographicBuffer;
        var hex = buffer.encodeToHexString(buffer.generateRandom(16));
        return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-4" + hex.slice(13, 16) + "-" +
            (8 + parseInt(hex.charAt(16), 16) % 4).toString(16) + hex.slice(17, 20) + "-" + hex.slice(20);
    }
    function recordFromPlan(plan, date) {
        validatePlan(plan);
        return { id: newId(), route: plan.route, ester: plan.ester, doseMG: plan.doseMG,
            extras: clone(plan.extras), timeH: date.getTime() / 3600000 };
    }
    function clock() {
        var choice = Windows.Storage.ApplicationData.current.localSettings.values.timeFormat || "system";
        if (choice === "12") { return "12HourClock"; }
        if (choice === "24") { return "24HourClock"; }
        return new Windows.Globalization.DateTimeFormatting.DateTimeFormatter("shorttime").clock;
    }
    function formatTime(date) {
        var hours = date.getHours(), minutes = ("0" + date.getMinutes()).slice(-2);
        return clock() === "12HourClock" ? (hours < 12 ? "上午 " : "下午 ") + (hours % 12 || 12) + ":" + minutes : ("0" + hours).slice(-2) + ":" + minutes;
    }
    function formatDate(date) { return date.getFullYear() + "/" + (date.getMonth() + 1) + "/" + date.getDate() + " " + formatTime(date); }
    function describe(item) {
        var medicine = item.route === "ANTIANDROGEN" ? antiAndrogens[item.extras.ANTI_ANDROGEN_TYPE] : esters[item.ester];
        if (item.route === "PATCH_REMOVE") { return routes[item.route]; }
        var dose = item.route === "PATCH_APPLY" && item.extras.RELEASE_RATE_UG_PER_DAY !== undefined ?
            item.extras.RELEASE_RATE_UG_PER_DAY + " µg/天" : item.doseMG + " mg";
        return routes[item.route] + " · " + medicine + " · " + dose;
    }
    function describeSchedule(plan) {
        var days = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
        var cycle = plan.scheduleType === "DAILY" ? "每天" : (plan.scheduleType === "WEEKLY" ? plan.daysOfWeek.map(function (day) { return days[day]; }).join("、") : "每 " + plan.intervalDays + " 天");
        return cycle + " · " + plan.timeOfDay.map(function (time) {
            var date = new Date(2000, 0, 1, Number(time.slice(0, 2)), Number(time.slice(3))); return formatTime(date);
        }).join("、");
    }
    WinJS.Namespace.define("HRT.Data", {
        load: load, snapshot: snapshot, getEditorData: getEditorData, warning: function () { return ""; }, newId: newId,
        flush: function () { return queue; },
        saveRecord: function (item) { return upsert("records", item, validateRecord); },
        savePlan: function (item) { return upsert("plans", item, validatePlan); },
        deleteRecord: function (id) { return remove("records", id); },
        deletePlan: function (id) { return remove("plans", id); },
        deleteAllRecords: function () { return mutate({ operation: "deleteAllRecords" }); },
        deleteAllPlans: function () { return mutate({ operation: "deleteAllPlans" }); },
        getEventsByTimeRange: function (start, end) { return query({ operation: "getEventsByTimeRange", startTimeH: start, endTimeH: end }); },
        getRecentEvents: function (limit) { return query({ operation: "getRecentEvents", limit: limit }); },
        getEventsAfter: function (start) { return query({ operation: "getEventsAfter", startTimeH: start }); },
        getEnabledPlans: function () { return query({ operation: "getEnabledPlans" }); },
        getPlanById: function (id) { return query({ operation: "getPlanById", id: id }); },
        setPlanEnabled: function (id, enabled) {
            return mutate({ operation: "setPlanEnabled", id: id, enabled: enabled }, function () {
                requireValue(typeof enabled === "boolean", "方案状态无效");
            });
        },
        subscribe: function (listener) {
            listeners.push(listener);
            return function () { var index = listeners.indexOf(listener); if (index >= 0) { listeners.splice(index, 1); } };
        },
        changed: notify, routes: routes, esters: esters, antiAndrogens: antiAndrogens, availableEsters: availableEsters, e2Factor: e2Factor,
        validateRecord: validateRecord, validatePlan: validatePlan, recordFromPlan: recordFromPlan,
        clock: clock, formatDate: formatDate, formatTime: formatTime, describe: describe, describeSchedule: describeSchedule
    });
})();
