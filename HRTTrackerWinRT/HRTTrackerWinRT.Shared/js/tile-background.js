// JavaScript background task entry point. It never loads the native PK component.
importScripts("/js/tile-core.js");
importScripts("/js/tile-notifications.js");
(function () {
    "use strict";
    var storage = Windows.Storage, settings = storage.ApplicationData.current.localSettings.values;
    var task = Windows.UI.WebUI.WebUIBackgroundTaskInstance.current;
    var canceled = false;
    settings.tileBackgroundLastRun = Date.now();
    settings.tileBackgroundRunStatus = "running";
    settings.tileBackgroundError = "";
    task.addEventListener("canceled", function () {
        canceled = true; settings.tileBackgroundRunStatus = "canceled"; close();
    });
    var revision = settings.tileRevision;
    function active() { return !canceled; }
    storage.ApplicationData.current.localFolder.getFileAsync("tile-snapshot.json").then(function (file) {
        return storage.FileIO.readTextAsync(file);
    }).then(function (text) {
        if (canceled) { return; }
        var cache = JSON.parse(text);
        var valid = !!HRT.TileCore.select(cache, Date.now(), revision);
        HRT.TileNotifications.apply(cache, Date.now(), revision, settings, active);
        if (active()) { settings.tileBackgroundRunStatus = settings.tileRevision === revision && valid ? "success" : "stale"; }
    }).then(function () { if (active()) { close(); } }, function (error) {
        if (active() && settings.tileRevision === revision) {
            // Missing/invalid snapshots must not leave reminders for obsolete inputs.
            try { HRT.TileNotifications.apply(null, Date.now(), revision, settings, active); } catch (ignored) {}
        }
        if (active()) {
            settings.tileBackgroundRunStatus = "failed";
            settings.tileBackgroundError = String(error.message || error);
        }
        if (active()) { close(); }
    });
})();
