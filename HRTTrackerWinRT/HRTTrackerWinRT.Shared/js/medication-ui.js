(function () {
    "use strict";
    var editorPath = "/pages/editor/editor.html";
    var busy = false;
    function maintain(action) {
        if (!HRT.Tiles) { return WinJS.Promise.as().then(action); }
        if (busy) { return WinJS.Promise.wrapError(new Error("正在更新，请稍候。")); }
        busy = true;
        var previous = document.activeElement, saved = false;
        var overlay = node("div", undefined, "maintenance-overlay");
        overlay.setAttribute("role", "dialog"); overlay.setAttribute("aria-modal", "true");
        overlay.setAttribute("aria-label", "正在计算未来数据……"); overlay.tabIndex = -1;
        var message = node("p", "正在计算未来数据……", "maintenance-message");
        message.setAttribute("role", "status"); message.setAttribute("aria-live", "polite");
        overlay.appendChild(message); document.body.appendChild(overlay); overlay.focus();
        function block(event) { event.detail.setPromise(WinJS.Promise.as(true)); }
        function key(event) {
            if (event.keyCode === 9 || event.keyCode === 27) { event.preventDefault(); overlay.focus(); }
        }
        overlay.addEventListener("keydown", key);
        WinJS.Navigation.addEventListener("beforenavigate", block);
        function finish() {
            busy = false; WinJS.Navigation.removeEventListener("beforenavigate", block);
            overlay.removeEventListener("keydown", key); overlay.parentNode.removeChild(overlay);
            if (previous && document.body.contains(previous)) { previous.focus(); }
        }
        // Yield once so the full-screen wait state paints before native/system work.
        return WinJS.Promise.timeout(0).then(action).then(function () {
            saved = true;
            return new WinJS.Promise(function (complete, error) {
                var timeout = setTimeout(function () { error(new Error("更新超时，请重试。")); }, 60000);
                WinJS.Promise.as().then(function () { return HRT.Tiles.maintain(); }).then(function () { clearTimeout(timeout); complete(); }, function (failure) { clearTimeout(timeout); error(failure); });
            });
        }).then(function () { finish(); }, function (error) {
            finish();
            if (saved) {
                var failure = new Error("数据已保存，但磁贴或提醒更新失败：" + error.message + "。请重试保存以更新，或返回后稍后重试。");
                failure.dataSaved = true; throw failure;
            }
            throw error;
        });
    }
    function node(tag, text, className) {
        var element = document.createElement(tag);
        if (text !== undefined) { element.textContent = text; }
        if (className) { element.className = className; }
        return element;
    }
    function button(text, action) {
        var element = node("button", text); element.type = "button";
        element.addEventListener("click", action); return element;
    }
    function edit(kind, id, planId) { return WinJS.Navigation.navigate(editorPath, { kind: kind, id: id || null, planId: planId || null }); }
    function confirmDelete(kind, id) {
        var dialog = new Windows.UI.Popups.MessageDialog(kind === "record" ? "确定删除这条用药记录？" : "确定删除这个方案？已经保存的用药记录会保留。", "确认删除");
        dialog.commands.append(new Windows.UI.Popups.UICommand("取消", null, "cancel"));
        dialog.commands.append(new Windows.UI.Popups.UICommand("删除", null, "delete"));
        dialog.cancelCommandIndex = 0; dialog.defaultCommandIndex = 0;
        return dialog.showAsync().then(function (command) {
            if (command.id === "delete") { return maintain(function () { return kind === "record" ? HRT.Data.deleteRecord(id) : HRT.Data.deletePlan(id); }); }
        });
    }
    function initList(element, kind) {
        var host = element.querySelector(".medication-list"), status = element.querySelector(".list-status");
        var disposed = false;
        function run(action) {
            status.textContent = "正在保存…";
            return WinJS.Promise.as().then(action).then(function () { if (!disposed) { status.textContent = HRT.Data.warning(); } }, function (error) {
                if (!disposed) { status.textContent = error.dataSaved ? error.message : "操作失败，数据未更改。请重试。"; }
            });
        }
        function render() {
            if (disposed) { return; }
            var data = HRT.Data.snapshot();
            var items = kind === "record" ? data.records.sort(function (a, b) { return b.timeH - a.timeH; }) : data.plans.sort(function (a, b) { return b.createdAt - a.createdAt; });
            host.textContent = "";
            status.textContent = HRT.Data.warning();
            if (!items.length) { host.appendChild(node("p", kind === "record" ? "暂无用药记录，请使用“手动添加”或“按用药方案添加”。" : "暂无用药方案，请点击底部的“添加用药方案”。")); }
            items.forEach(function (item) {
                var card = node("article", undefined, "medication-card");
                card.appendChild(node("h3", kind === "record" ? HRT.Data.formatDate(new Date(item.timeH * 3600000)) : item.name));
                card.appendChild(node("p", HRT.Data.describe(item)));
                if (kind === "plan") {
                    card.appendChild(node("p", HRT.Data.describeSchedule(item)));
                    card.appendChild(node("p", item.isEnabled ? "已启用" : "已停用"));
                }
                var actions = node("div", undefined, "card-actions");
                actions.appendChild(button("编辑", function () { edit(kind, item.id); }));
                actions.appendChild(button("删除", function (event) {
                    var target = event.currentTarget; target.disabled = true;
                    run(function () { return confirmDelete(kind, item.id); }).then(function () { target.disabled = false; });
                }));
                if (kind === "plan") {
                    actions.appendChild(button(item.isEnabled ? "停用" : "启用", function (event) {
                        var target = event.currentTarget; target.disabled = true;
                        run(function () { return maintain(function () { return HRT.Data.setPlanEnabled(item.id, !item.isEnabled); }); }).then(function () { target.disabled = false; });
                    }));
                    if (item.isEnabled) { actions.appendChild(button("按此方案添加记录", function () { edit("record", null, item.id); })); }
                }
                card.appendChild(actions); host.appendChild(card);
            });
        }
        function load() {
            status.textContent = "正在读取…";
            HRT.Data.load().then(render, function (error) {
                if (disposed) { return; }
                status.textContent = error.message;
                host.textContent = ""; host.appendChild(button("重试读取", load));
            });
        }
        var unsubscribe = HRT.Data.subscribe(render); load();
        return function () { disposed = true; unsubscribe(); };
    }
    WinJS.Namespace.define("HRT.MedicationUI", { node: node, button: button, edit: edit, initList: initList,
        maintain: maintain, busy: function () { return busy; } });
})();
