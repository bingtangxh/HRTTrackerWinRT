// JavaScript background task entry point. It never loads the native PK component.
importScripts("/js/tile-core.js");
importScripts("/js/tile-notifications.js");
(function () {
    "use strict";
    var storage = Windows.Storage, settings = storage.ApplicationData.current.localSettings.values;
    var task = Windows.UI.WebUI.WebUIBackgroundTaskInstance.current;
    var canceled = false;
    task.addEventListener("canceled", function () { canceled = true; close(); });
    var revision = settings.tileRevision;
    function active() { return !canceled; }
    storage.ApplicationData.current.localFolder.getFileAsync("tile-snapshot.json").then(function (file) {
        return storage.FileIO.readTextAsync(file);
    }).then(function (text) {
        if (canceled) { return; }
        var cache = JSON.parse(text);
        HRT.TileNotifications.apply(cache, Date.now(), revision, settings, active);
    }).then(function () { close(); }, function (error) {
        if (active() && settings.tileRevision === revision) {
            // Missing/invalid snapshots must not leave reminders for obsolete inputs.
            try { HRT.TileNotifications.apply(null, Date.now(), revision, settings, active); } catch (ignored) {}
            settings.tileBackgroundError = String(error.message || error);
        }
        close();
    });
})();
