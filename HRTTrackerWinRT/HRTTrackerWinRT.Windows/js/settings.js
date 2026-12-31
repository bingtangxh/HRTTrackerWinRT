(function () {
    "use strict";

    WinJS.Application.addEventListener("settings", function (event) {
        event.detail.applicationcommands = {
            "app-settings": {
                title: "设置 Settings",
                href: "/pages/settings/settings.html"
            }
        };
        WinJS.UI.SettingsFlyout.populateSettings(event);
    });

    WinJS.UI.Pages.define("/pages/settings/settings.html", {
        ready: function (element) {
            element.querySelector(".settings-back").addEventListener("click", function () {
                WinJS.UI.SettingsFlyout.show();
            });
            element.querySelector("#show-copyright").addEventListener("click", HRT.Settings.showCopyright);
        }
    });
})();
