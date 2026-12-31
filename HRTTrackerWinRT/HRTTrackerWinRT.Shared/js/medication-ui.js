(function () {
    "use strict";
    var editorPath = "/pages/editor/editor.html";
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
            if (command.id === "delete") { return kind === "record" ? HRT.Data.deleteRecord(id) : HRT.Data.deletePlan(id); }
        });
    }
    function initList(element, kind) {
        var host = element.querySelector(".medication-list"), status = element.querySelector(".list-status");
        var disposed = false;
        function run(action) {
            status.textContent = "正在保存…";
            return WinJS.Promise.as().then(action).then(function () { if (!disposed) { status.textContent = HRT.Data.warning(); } }, function () {
                if (!disposed) { status.textContent = "操作失败，数据未更改。请重试。"; }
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
                        run(function () { return HRT.Data.setPlanEnabled(item.id, !item.isEnabled); }).then(function () { target.disabled = false; });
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
    WinJS.Namespace.define("HRT.MedicationUI", { node: node, button: button, edit: edit, initList: initList });
})();
