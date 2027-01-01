(function () {
    "use strict";
    var fieldId = 0;
    function newPlanTime() {
        if (typeof WinJS.UI.TimePicker === "function") { return "09:00"; }
        var now = new Date();
        return ("0" + now.getHours()).slice(-2) + ":" + ("0" + now.getMinutes()).slice(-2);
    }
    WinJS.UI.Pages.define("/pages/editor/editor.html", {
        ready: function (element, options) {
            var page = this, ui = HRT.MedicationUI, data = HRT.Data;
            options = options || {};
            var kind = options.kind === "plan" ? "plan" : "record";
            var host = element.querySelector(".editor-fields"), status = element.querySelector(".editor-status");
            var title = element.querySelector(".editor-title");
            var phone = !!(document.body && /\bphone\b/.test(document.body.className));
            var saveCommand, cancelCommand;
            this._timePickers = [];
            this._stopSettings = data.subscribe(function () {
                var clock = data.clock();
                if (clock === page._clock) { return; }
                page._clock = clock;
                page._timePickers.forEach(function (picker) { picker.clock = clock; });
                if (page._timeHint) { page._timeHint.textContent = HRT.DateTimeControls.timeHint(clock); }
            });
            function goBack() {
                if (page._saving) { return; }
                if (WinJS.Navigation.canGoBack) { WinJS.Navigation.back(); }
                else { WinJS.Navigation.navigate("/pages/hub/hub.html"); }
            }
            if (phone) {
                var barHost = ui.node("div", undefined, "editor-appbar"); element.appendChild(barHost);
                saveCommand = new WinJS.UI.AppBarCommand(null, { label: "保存", icon: "save", disabled: true });
                cancelCommand = new WinJS.UI.AppBarCommand(null, { label: "取消", icon: "cancel" });
                saveCommand.element.addEventListener("click", function () { if (page._submit && !page._saving) { page._submit(); } });
                cancelCommand.element.addEventListener("click", goBack);
                page._appBar = new WinJS.UI.AppBar(barHost, { commands: [saveCommand, cancelCommand], disabled: true });
            }
            this._blockBack = function (event) { if (page._saving) { event.detail.setPromise(WinJS.Promise.as(true)); } };
            WinJS.Navigation.addEventListener("beforenavigate", this._blockBack);
            status.textContent = "正在读取…";
            function load() {
                page._submit = null; page._timeHint = null;
                if (saveCommand) { saveCommand.disabled = true; }
                WinJS.Utilities.disposeSubTree(host);
                page._timePickers = [];
                host.textContent = "";
                // WinJS may run completed promises synchronously. On Phone, let
                // the initiating tap finish before constructing native controls.
                var begin = phone ? WinJS.Promise.timeout(0) : WinJS.Promise.as();
                return begin.then(function () { if (!page._editorUnloaded) { return data.load(); } }).then(function () {
                    if (page._editorUnloaded) { return; }
                    status.textContent = data.warning();
                    var editorData = data.getEditorData(kind, options), original = editorData.original;
                    page._clock = data.clock();
                    if (options.id && !original) { throw new Error("这条记录或方案已不存在，请返回列表。"); }
                    if (kind === "record" && !original && !options.planId && options.fromPlan) {
                        choosePlan(editorData.plans); return;
                    }
                    var sourcePlan = editorData.sourcePlan;
                    if (options.planId && (!sourcePlan || !sourcePlan.isEnabled)) { throw new Error("方案不存在或已停用，请返回后重新选择。"); }
                    build(original, sourcePlan);
                }).then(null, function (error) {
                    if (page._editorUnloaded) { return; }
                    status.textContent = error.message;
                    host.appendChild(ui.button("重试", load));
                    if (!phone) { host.appendChild(ui.button("取消", goBack)); }
                });
            }
            function choosePlan(plans) {
                title.textContent = "按用药方案添加";
                if (!phone) { host.appendChild(ui.button("取消", goBack)); }
                var enabled = plans.filter(function (plan) { return plan.isEnabled; });
                if (!enabled.length) {
                    host.appendChild(ui.node("p", "暂无启用的方案。请返回“方案”页，先添加或启用一个方案。")); return;
                }
                host.appendChild(ui.node("p", "选择方案后可核对和修改本次用药时间、剂量，再保存为实际记录。"));
                enabled.forEach(function (plan) {
                    var card = ui.node("article", undefined, "medication-card");
                    card.appendChild(ui.node("h2", plan.name));
                    card.appendChild(ui.node("p", data.describe(plan)));
                    card.appendChild(ui.node("p", data.describeSchedule(plan)));
                    card.appendChild(ui.button("使用此方案", function () { host.textContent = ""; build(null, plan); }));
                    host.appendChild(card);
                });
            }
            function build(original, sourcePlan) {
                var now = new Date(); now.setSeconds(0, 0);
                var item = original || (sourcePlan ? data.recordFromPlan(sourcePlan, now) : {
                    id: data.newId(), route: "ORAL", ester: "EV", doseMG: 0, extras: {}, timeH: now.getTime() / 3600000,
                    name: "", scheduleType: "DAILY", timeOfDay: [newPlanTime()], daysOfWeek: [], intervalDays: 1, isEnabled: true, createdAt: now.getTime()
                });
                title.textContent = (original ? "编辑" : "添加") + (kind === "plan" ? "用药方案" : "用药记录");
                if (sourcePlan) { host.appendChild(ui.node("p", "来源方案：" + sourcePlan.name + "。保存本次实际用药不会修改方案。")); }
                var form = ui.node("form"); form.noValidate = true;
                if (!phone) { host.appendChild(form); }
                function field(label, control) {
                    var wrapper = ui.node("div", undefined, "editor-field");
                    var id = "med-field-" + (++fieldId); control.id = id;
                    var caption = ui.node("label", label); caption.htmlFor = id;
                    if (control.type === "checkbox") {
                        wrapper.className += " editor-checkbox"; caption.textContent = "";
                        caption.appendChild(control); caption.appendChild(document.createTextNode(label)); wrapper.appendChild(caption);
                    } else { wrapper.appendChild(caption); wrapper.appendChild(control); }
                    form.appendChild(wrapper);
                    return { row: wrapper, input: control };
                }
                function input(label, value, type) {
                    var control = ui.node("input"); control.type = type || "text"; control.value = value;
                    if (type === "number") { control.min = "0"; control.step = "any"; }
                    return field(label, control);
                }
                function select(label, choices, value) {
                    var control = ui.node("select");
                    Object.keys(choices).forEach(function (key) { var option = ui.node("option", choices[key]); option.value = key; control.appendChild(option); });
                    control.value = value; return field(label, control);
                }
                function radio(label, choices, value) {
                    if (phone) { return select(label, choices, value); }
                    var wrapper = ui.node("fieldset", undefined, "editor-field");
                    wrapper.appendChild(ui.node("legend", label));
                    var control = ui.node("div", undefined, "editor-radio-options");
                    wrapper.appendChild(control); form.appendChild(wrapper);
                    var inputs = [], groupName = "med-choice-" + (++fieldId);
                    Object.defineProperty(control, "value", {
                        get: function () {
                            var checked = inputs.filter(function (input) { return input.checked; })[0];
                            return checked ? checked.value : "";
                        },
                        set: function (selected) { inputs.forEach(function (input) { input.checked = input.value === String(selected); }); }
                    });
                    control.setChoices = function (values, selected) {
                        inputs = []; control.textContent = "";
                        Object.keys(values).forEach(function (key) {
                            var caption = ui.node("label", undefined, "editor-radio-option");
                            var input = ui.node("input"); input.type = "radio"; input.name = groupName; input.value = key;
                            input.addEventListener("change", function () { if (input.checked) { control.value = input.value; } });
                            inputs.push(input); caption.appendChild(input); caption.appendChild(document.createTextNode(values[key])); control.appendChild(caption);
                        });
                        control.value = selected;
                    };
                    control.setChoices(choices, value);
                    return { row: wrapper, input: control };
                }
                var name, enabled, schedule, daysRow, interval, timesHost, times = [];
                var datePicker, timePicker;
                if (kind === "plan") {
                    name = input("方案名称", item.name); name.input.maxLength = 100;
                } else {
                    var date = new Date(item.timeH * 3600000);
                    var dateField = field("用药日期", ui.node("div"));
                    datePicker = HRT.DateTimeControls.datePicker(dateField.input, date);
                    var timeField = field("用药时间", ui.node("div"));
                    timePicker = HRT.DateTimeControls.timePicker(timeField.input, date, page._clock);
                    page._timePickers.push(timePicker);
                    dateField.input.setAttribute("aria-label", "用药日期");
                    timeField.input.setAttribute("aria-label", "用药时间");
                }
                var route = select("给药途径", data.routes, item.route);
                var ester = (kind === "plan" ? radio : select)("药物类型", data.esters, item.ester);
                var aaChoices = {}; data.antiAndrogens.forEach(function (text, index) { aaChoices[index] = text; });
                var aa = (kind === "plan" ? radio : select)("抗雄药物", aaChoices, String(item.extras.ANTI_ANDROGEN_TYPE || 0));
                var patch = select("贴片剂量方式", { dose: "总剂量 (mg)", rate: "释放速率 (µg/天)" }, item.extras.RELEASE_RATE_UG_PER_DAY !== undefined ? "rate" : "dose");
                var dose = input("剂量 (mg)", item.doseMG > 0 ? item.doseMG : "", "number");
                var equivalent = kind === "record" ? input("等效雌二醇剂量 (mg E2)", "", "number") : null;
                // Keep the last manually edited value as the source of truth; never round-trip a stored dose.
                var doseSource = "raw";
                function updateEquivalent() {
                    if (!equivalent) { return; }
                    var value = Number(dose.input.value);
                    equivalent.input.value = dose.input.value.trim() && isFinite(value) ? String(Number((value * data.e2Factor(ester.input.value)).toPrecision(12))) : "";
                }
                dose.input.addEventListener("input", function () { doseSource = "raw"; updateEquivalent(); });
                if (equivalent) {
                    equivalent.input.addEventListener("input", function () {
                        doseSource = "e2";
                        var value = Number(equivalent.input.value);
                        dose.input.value = equivalent.input.value.trim() && isFinite(value) ? String(value / data.e2Factor(ester.input.value)) : "";
                    });
                    ester.input.addEventListener("change", function () {
                        if (doseSource === "e2") {
                            dose.input.value = equivalent.input.value.trim() ? String(Number(equivalent.input.value) / data.e2Factor(ester.input.value)) : "";
                        } else { updateEquivalent(); }
                    });
                }
                var rate = input("贴片释放速率 (µg/天)", item.extras.RELEASE_RATE_UG_PER_DAY || "", "number");
                var tier = select("舌下含服档位", { 0: "快速（约 2 分钟）", 1: "随意（约 5 分钟）", 2: "标准（约 10 分钟）", 3: "严格（约 15 分钟）" }, String(item.extras.SUBLINGUAL_TIER === undefined ? 2 : item.extras.SUBLINGUAL_TIER));
                function show(field, visible) { field.row.hidden = !visible; }
                function updateRoute() {
                    var value = route.input.value, old = ester.input.value;
                    var choices = {}, selected = data.availableEsters(value).indexOf(old) >= 0 ? old : data.availableEsters(value)[0];
                    data.availableEsters(value).forEach(function (key) { choices[key] = data.esters[key]; });
                    if (ester.input.setChoices) { ester.input.setChoices(choices, selected); }
                    else {
                        ester.input.textContent = "";
                        Object.keys(choices).forEach(function (key) { var option = ui.node("option", choices[key]); option.value = key; ester.input.appendChild(option); });
                        ester.input.value = selected;
                    }
                    show(ester, value !== "ANTIANDROGEN" && value !== "PATCH_REMOVE");
                    show(aa, value === "ANTIANDROGEN"); show(patch, value === "PATCH_APPLY");
                    show(dose, value !== "PATCH_REMOVE" && !(value === "PATCH_APPLY" && patch.input.value === "rate"));
                    show(rate, value === "PATCH_APPLY" && patch.input.value === "rate"); show(tier, value === "SUBLINGUAL");
                    if (equivalent) { show(equivalent, ["INJECTION", "ORAL", "SUBLINGUAL", "GEL"].indexOf(value) >= 0); }
                    doseSource = "raw"; updateEquivalent();
                }
                route.input.addEventListener("change", updateRoute); patch.input.addEventListener("change", updateRoute); updateRoute();
                var weekdays = [];
                if (kind === "plan") {
                    schedule = radio("给药周期", { DAILY: "每天", WEEKLY: "每周指定日期", CUSTOM: "自定义间隔天数" }, item.scheduleType);
                    var dayGroup = ui.node("fieldset"); dayGroup.appendChild(ui.node("legend", "每周用药日期")); form.appendChild(dayGroup); daysRow = dayGroup;
                    ["周一", "周二", "周三", "周四", "周五", "周六", "周日"].forEach(function (text, index) {
                        var label = ui.node("label", undefined, "weekday-option"); var checkbox = ui.node("input"); checkbox.type = "checkbox";
                        checkbox.checked = item.daysOfWeek.indexOf(index + 1) >= 0; weekdays.push(checkbox);
                        label.appendChild(checkbox); label.appendChild(document.createTextNode(text)); dayGroup.appendChild(label);
                    });
                    interval = input("间隔天数", item.intervalDays, "number"); interval.input.step = "1"; interval.input.min = "1";
                    var anchor = ui.node("p", "自定义周期以方案创建日为起点，按本地日期每隔指定天数重复。", "field-help"); form.appendChild(anchor);
                    var updateSchedule = function () { daysRow.hidden = schedule.input.value !== "WEEKLY"; interval.row.hidden = schedule.input.value !== "CUSTOM"; anchor.hidden = schedule.input.value !== "CUSTOM"; };
                    schedule.input.addEventListener("change", updateSchedule); updateSchedule();
                    var timeGroup = ui.node("fieldset"); timeGroup.appendChild(ui.node("legend", "每日用药时间"));
                    if (phone) {
                        page._timeHint = ui.node("p", HRT.DateTimeControls.timeHint(page._clock), "plan-time-format");
                        page._timeHint.id = "med-time-format-" + (++fieldId); timeGroup.appendChild(page._timeHint);
                    }
                    timesHost = ui.node("div"); timeGroup.appendChild(timesHost);
                    var addTime = function (value) {
                        var row = ui.node("div", undefined, "plan-time-row"), pickerHost = ui.node("div"); row.appendChild(pickerHost);
                        pickerHost.setAttribute("aria-label", "方案用药时间");
                        var picker = HRT.DateTimeControls.timePicker(pickerHost, new Date(2000, 0, 1, Number(value.slice(0, 2)), Number(value.slice(3))), page._clock,
                            phone ? { showHint: false, describedBy: page._timeHint.id } : undefined);
                        page._timePickers.push(picker);
                        var entry = { row: row, picker: picker }; times.push(entry);
                        row.appendChild(ui.button(phone ? "移除" : "移除此时间", function () {
                            if (times.length === 1) { status.textContent = "至少保留一个用药时间。"; return; }
                            times.splice(times.indexOf(entry), 1);
                            page._timePickers.splice(page._timePickers.indexOf(picker), 1);
                            WinJS.Utilities.disposeSubTree(row); timesHost.removeChild(row);
                        })); timesHost.appendChild(row);
                    };
                    item.timeOfDay.forEach(addTime);
                    timeGroup.appendChild(ui.button("添加时间", function () { addTime(newPlanTime()); })); form.appendChild(timeGroup);
                    var enabledInput = ui.node("input"); enabledInput.type = "checkbox";
                    enabled = field("启用此方案", enabledInput); enabled.input.checked = item.isEnabled;
                    form.appendChild(ui.node("p", "启用方案用于预测和提醒，不会自动生成实际用药记录。", "field-help"));
                }
                var save = saveCommand, cancel = cancelCommand;
                if (!phone) {
                    var controls = ui.node("div", undefined, "editor-actions");
                    save = ui.node("button", "保存"); save.type = "submit"; controls.appendChild(save);
                    cancel = ui.button("取消", goBack); controls.appendChild(cancel); form.appendChild(controls);
                }
                save.disabled = false;
                function submit(event) {
                    if (event) { event.preventDefault(); } if (page._saving) { return; }
                    try {
                        var invalidTime = null;
                        page._timePickers.forEach(function (picker) {
                            if (picker.validate && !picker.validate() && !invalidTime) { invalidTime = picker; }
                        });
                        if (invalidTime) { invalidTime.focus(); throw new Error("请检查标出的用药时间，并按提示输入正确格式。"); }
                        var result = { id: item.id, route: route.input.value, ester: ester.input.value, doseMG: Number(dose.input.value), extras: {} };
                        if (result.route === "PATCH_REMOVE") { result.doseMG = 0; }
                        if (result.route === "PATCH_APPLY" && patch.input.value === "rate") { result.doseMG = 0; result.extras.RELEASE_RATE_UG_PER_DAY = Number(rate.input.value); }
                        if (result.route === "SUBLINGUAL") { result.extras.SUBLINGUAL_TIER = Number(tier.input.value); }
                        if (result.route === "ANTIANDROGEN") { result.extras.ANTI_ANDROGEN_TYPE = Number(aa.input.value); }
                        // Preserve model parameters not exposed by this editor when keeping the same route.
                        if (result.route === item.route) {
                            ["CONCENTRATION_MG_ML", "AREA_CM2", "SUBLINGUAL_THETA"].forEach(function (key) {
                                if (item.extras[key] !== undefined) { result.extras[key] = item.extras[key]; }
                            });
                        }
                        if (kind === "plan") {
                            result.name = name.input.value.trim(); result.isEnabled = enabled.input.checked;
                            result.scheduleType = schedule.input.value; result.intervalDays = result.scheduleType === "CUSTOM" ? Number(interval.input.value) : 1;
                            result.daysOfWeek = weekdays.map(function (checkbox, index) { return checkbox.checked ? index + 1 : 0; }).filter(function (day) { return day > 0; });
                            result.timeOfDay = times.map(function (entry) { var time = entry.picker.current; return ("0" + time.getHours()).slice(-2) + ":" + ("0" + time.getMinutes()).slice(-2); }).sort();
                            result.createdAt = item.createdAt; data.validatePlan(result);
                        } else {
                            var day = datePicker.current, time = timePicker.current;
                            var selected = new Date(day.getFullYear(), day.getMonth(), day.getDate(), time.getHours(), time.getMinutes());
                            if (selected.getHours() !== time.getHours() || selected.getMinutes() !== time.getMinutes()) { throw new Error("所选时间在当地夏令时切换中不存在，请重新选择。"); }
                            result.timeH = selected.getTime() / 3600000; data.validateRecord(result);
                        }
                        page._saving = true; save.disabled = true; cancel.disabled = true; status.textContent = "正在保存，请稍候…";
                        ui.maintain(function () { return kind === "plan" ? data.savePlan(result) : data.saveRecord(result); }).then(function () {
                            page._saving = false; if (!page._editorUnloaded) { goBack(); }
                        }, function (error) {
                            page._saving = false;
                            if (!page._editorUnloaded) {
                                save.disabled = false; cancel.disabled = false;
                                status.textContent = error.dataSaved ? error.message : "保存失败，数据未更改。请重试。";
                            }
                        });
                    } catch (error) { status.textContent = error.message; }
                }
                page._submit = submit;
                form.addEventListener("submit", submit);
                if (phone) { host.appendChild(form); }
            }
            return load();
        },
        enterAnimation: function (elements) {
            // Phone enterPage translates the entire form for 1000 ms. A short
            // opacity transition avoids that artificial pause on every edit.
            return this._appBar ? WinJS.UI.Animation.fadeIn(elements) : WinJS.UI.Animation.enterPage(elements);
        },
        navigationComplete: function () {
            if (this._appBar && !this._editorUnloaded) {
                this._appBar.disabled = false;
                // On Phone, hide() collapses labels while keeping commands visible.
                this._appBar.hide();
            }
        },
        unload: function () {
            this._editorUnloaded = true;
            this._submit = null;
            if (this._appBar) { this._appBar.dispose(); this._appBar = null; }
            if (this._stopSettings) { this._stopSettings(); }
            WinJS.Navigation.removeEventListener("beforenavigate", this._blockBack);
        }
    });
})();
