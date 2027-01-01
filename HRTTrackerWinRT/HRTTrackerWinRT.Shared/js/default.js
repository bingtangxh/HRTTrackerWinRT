// Startup follows VS2015's Hub/Pivot Universal Windows 8.1 template.
(function () {
    "use strict";
    var activation = Windows.ApplicationModel.Activation;
    var app = WinJS.Application;
    var nav = WinJS.Navigation;
    var started = false;

    app.addEventListener("activated", function (args) {
        if (args.detail.kind !== activation.ActivationKind.launch || started) { return; }
        started = true;
        nav.history = app.sessionState.history || {};
        nav.history.current.initialPlaceholder = true;
        WinJS.UI.disableAnimations();
        var promise = WinJS.UI.processAll().then(function () {
            return nav.navigate(nav.location || Application.navigator.home, nav.state);
        }).then(function () {
            WinJS.UI.enableAnimations();
            HRT.Tiles.start();
        }, function (error) {
            WinJS.UI.enableAnimations();
            return WinJS.Promise.wrapError(error);
        });
        args.setPromise(promise);
    });
    app.oncheckpoint = function (event) {
        app.sessionState.history = nav.history;
        HRT.Tiles.leaving();
        event.setPromise(HRT.Data.flush());
    };
    app.onbackclick = function () {
        if (HRT.MedicationUI.busy()) { return true; }
        if (nav.canGoBack) { nav.back(); return true; }
        return false;
    };
    app.start();
})();
