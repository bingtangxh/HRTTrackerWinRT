(function () {
    "use strict";
    var storageKey = "bodyWeightKg";
    var validWeight = HRT.Home.validWeight;
    var readWeight = HRT.Home.readWeight;
    function showCopyright(event) {
        var button = event.currentTarget.winControl || event.currentTarget;
        var message = "本应用 HRT Tracker 的作者为 NaiveTomcat。\n\n" +
            "本应用受到 SmirnovaOyama/Oyama-s-HRT-Tracker 项目启发；药代动力学模型与参数实现参考并使用了 LaoZhong-Mihari/HRT-Recorder-PKcomponent-Test 项目。\n\n" +
            "相关名称与仓库标识归其各自权利人所有。\n\n" +
            "MIT License\nCopyright (c) 2026 Yitong Dang\n许可全文已随应用附带。\n\n" + 
            "宽磁贴图片是来自 BLACKmeow ：\nhttps:\/\/x.com\/miji_black\/status\/1892952494428320013\n\n" +
            "图标来自米游社用户风宁 ：\nhttps://www.miyoushe.com/ys/article/64175745\n\n" +
            "大磁贴图片和手机端启动画面是来自 camu ： \nhttps://www.pixiv.net/artworks/127487963\n\n"
        ;
        var popup = new Windows.UI.Popups.MessageDialog(message, "版权信息");
        popup.commands.append(new Windows.UI.Popups.UICommand("关闭"));
        popup.defaultCommandIndex = 0;
        popup.cancelCommandIndex = 0;
        button.disabled = true;
        popup.showAsync().done(function () { button.disabled = false; }, function () { button.disabled = false; });
    }
    var home = WinJS.UI.Pages.define("/pages/sections/home.html", {
        ready: function (element) {
            this._home = HRT.Home.init(element);
            return this._home.ready;
        },
        unload: function () { if (this._home) { this._home.dispose(); this._home = null; } },
        dispose: function () {
            if (this._home) { this._home.dispose(); this._home = null; }
            if (this._disposed) { return; }
            this._disposed = true;
            WinJS.Utilities.disposeSubTree(this.element);
            this.element = null;
        }
    });
    function listPage(kind) {
        function stop() { if (this._stopList) { this._stopList(); this._stopList = null; } }
        return {
            ready: function (element) { this._stopList = HRT.MedicationUI.initList(element, kind); },
            unload: stop,
            dispose: function () {
                stop.call(this);
                if (this._disposed) { return; }
                this._disposed = true;
                WinJS.Utilities.disposeSubTree(this.element);
                this.element = null;
            }
        };
    }
    var records = WinJS.UI.Pages.define("/pages/sections/records.html", listPage("record"));
    var plans = WinJS.UI.Pages.define("/pages/sections/plans.html", listPage("plan"));
    var settings = WinJS.UI.Pages.define("/pages/sections/settings.html", {
        ready: function (element) {
            var input = element.querySelector("#body-weight");
            var feedback = element.querySelector("#weight-feedback");
            input.value = String(readWeight());
            function updateWeight() {
                var text = input.value.replace(/^\s+|\s+$/g, "");
                var value = Number(text);
                var valid = text !== "" && validWeight(value);
                input.setAttribute("aria-invalid", valid ? "false" : "true");
                feedback.className = valid ? "field-feedback" : "field-feedback is-error";
                if (!valid) {
                    feedback.textContent = "请输入大于 0 且不超过 300 的体重 (kg)";
                    return;
                }
                try {
                    if (Number(Windows.Storage.ApplicationData.current.localSettings.values[storageKey]) === value) {
                        feedback.textContent = "已保存在此设备"; return;
                    }
                    Windows.Storage.ApplicationData.current.localSettings.values[storageKey] = value;
                    HRT.Home.refresh();
                    if (HRT.Tiles) { HRT.Tiles.refresh(true); }
                    feedback.textContent = "已保存在此设备";
                } catch (error) {
                    feedback.className = "field-feedback is-error";
                    feedback.textContent = "暂时无法保存，请重新输入后重试";
                }
            }
            input.addEventListener("input", updateWeight);
            input.addEventListener("change", updateWeight);
            var timeFormat = element.querySelector("#time-format");
            var timeFeedback = element.querySelector("#time-format-feedback");
            timeFormat.value = Windows.Storage.ApplicationData.current.localSettings.values.timeFormat || "system";
            timeFormat.addEventListener("change", function () {
                try {
                    Windows.Storage.ApplicationData.current.localSettings.values.timeFormat = timeFormat.value;
                    HRT.Data.changed();
                    timeFeedback.textContent = "时间制式已保存";
                } catch (error) { timeFeedback.textContent = "暂时无法保存，请重试"; }
            });
            HRT.NativeProbe.init(element);
            if (HRT.Tiles) { this._stopTiles = HRT.Tiles.initSettings(element); }
        },
        unload: function () { if (this._stopTiles) { this._stopTiles(); this._stopTiles = null; } },
        dispose: function () { if (this._stopTiles) { this._stopTiles(); this._stopTiles = null; } }
    });
    WinJS.Namespace.define("HRT.SectionControls", {
        Home: home,
        Records: records,
        Plans: plans,
        Settings: settings
    });
    WinJS.Namespace.define("HRT.Settings", {
        showCopyright: showCopyright
    });
    WinJS.UI.Pages.define("/pages/hub/hub.html", {
        // The framework processes Hub/Pivot and the shared section PageControls.
        ready: function (element) {
            function bind(id, action) {
                var button = element.querySelector("#" + id);
                if (button) { button.addEventListener("click", function () {
                    var bar = element.querySelector("#hub-appbar") || element.querySelector("#appBar");
                    if (bar) { bar.winControl.hide(); }
                    action();
                }); }
            }
            bind("add-record-manually", function () { HRT.MedicationUI.edit("record"); });
            bind("add-record-from-plan", function () {
                WinJS.Navigation.navigate("/pages/editor/editor.html", { kind: "record", fromPlan: true });
            });
            bind("add-medication-plan", function () { HRT.MedicationUI.edit("plan"); });
            bind("refresh-home", function () { HRT.Home.refresh(); });
            var desktopAppBar = element.querySelector("#appBar");
            if (desktopAppBar) {
                this._appBarHint = element.querySelector("#bar-to-show-appbar");
                this._showDesktopAppBar = function () {
                    desktopAppBar.winControl.show();
                };
                var showDesktopAppBar = this._showDesktopAppBar;
                this._appBarHintKeyDown = function (event) {
                    if (event.keyCode === 13 || event.keyCode === 32) {
                        event.preventDefault();
                        showDesktopAppBar();
                    }
                };
                this._appBarHint.addEventListener("click", this._showDesktopAppBar);
                this._appBarHint.addEventListener("keydown", this._appBarHintKeyDown);
            }
            var appBarElement = element.querySelector("#hub-appbar");
            if (!appBarElement) { return; }
            var pivot = element.querySelector(".hub").winControl;
            if (WinJS.Navigation.state && typeof WinJS.Navigation.state.pivotIndex === "number") {
                pivot.selectedIndex = WinJS.Navigation.state.pivotIndex;
            }
            var appBar = appBarElement.winControl;
            this._phoneAppBar = appBar;
            var commandsByPage = [
                ["refresh-home"],
                ["add-record-manually", "add-record-from-plan"],
                ["add-medication-plan"],
                ["show-copyright"]
            ];
            this._pivot = pivot;
            this._updateAppBar = function (event) {
                // Ignore selection events bubbling from controls inside a PivotItem.
                if (event && event.target !== pivot.element) { return; }
                WinJS.Navigation.state = WinJS.Navigation.state || {};
                WinJS.Navigation.state.pivotIndex = pivot.selectedIndex;
                appBar.showOnlyCommands(commandsByPage[pivot.selectedIndex] || []);
            };
            pivot.addEventListener("selectionchanged", this._updateAppBar);
            appBarElement.querySelector("#show-copyright").addEventListener("click", showCopyright);
            this._updateAppBar();
        },
        navigationComplete: function () {
            if (this._phoneAppBar) {
                this._phoneAppBar.disabled = false;
                this._updateAppBar();
                this._phoneAppBar.hide();
            }
        },
        unload: function () {
            this._phoneAppBar = null;
            if (this._appBarHint) {
                this._appBarHint.removeEventListener("click", this._showDesktopAppBar);
                this._appBarHint.removeEventListener("keydown", this._appBarHintKeyDown);
            }
            if (this._pivot) {
                this._pivot.removeEventListener("selectionchanged", this._updateAppBar);
            }
        }
    });
})();
