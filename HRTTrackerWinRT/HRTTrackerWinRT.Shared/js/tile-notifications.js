// Shared foreground/background publisher. One current tile and one expiry fallback.
(function (root) {
    "use strict";
    function xml(text) { var document = new Windows.Data.Xml.Dom.XmlDocument(); document.loadXml(text); return document; }
    function apply(cache, now, revision, settings, active, tileOnly) {
        function current() { return active() && settings.tileRevision === revision; }
        if (!current()) { return; }
        var api = Windows.UI.Notifications;
        var model = HRT.TileCore.select(cache, now, revision);
        var tiles = api.TileUpdateManager.createTileUpdaterForApplication();
        var large = settings.tileLargeSupported !== false;
        if (cache && typeof cache.large === "boolean") { large = cache.large; }
        var expired = { lines: ["数据已过期，请打开此应用程序", "", ""] };
        // A single fallback replaces stale concentration even if Windows never runs us again.
        tiles.getScheduledTileNotifications().forEach(function (item) {
            if (item.id === "hrtExpired" && current()) { tiles.removeFromSchedule(item); }
        });
        if (settings.liveTileEnabled !== false) {
            var notification = new api.TileNotification(xml(HRT.TileCore.tileXml(model || expired, large)));
            if (model) { notification.expirationTime = new Date(model.expires); }
            if (current()) { tiles.enableNotificationQueue(false); tiles.update(notification); }
            if (model && current()) {
                var fallback = new api.ScheduledTileNotification(xml(HRT.TileCore.tileXml(expired, large)), new Date(model.expires));
                fallback.id = "hrtExpired"; tiles.addToSchedule(fallback);
            }
        } else if (current()) { tiles.clear(); }
        if (tileOnly) { return; }

        // Stable IDs and content comparisons preserve unchanged pending Toasts.
        // Bound rolling coverage to 64 distinct upcoming times per background run.
        var desired = Object.create(null), groups = Object.create(null);
        if (model && settings.medicationToastsEnabled === true) {
            cache.occurrences.forEach(function (item) {
                if (item.at > now + 5000 && item.at < cache.validUntil) {
                    (groups[item.at] || (groups[item.at] = [])).push(item);
                }
            });
            Object.keys(groups).map(Number).sort(function (a, b) { return a - b; }).slice(0, 64).forEach(function (at) {
                var body = groups[at].map(function (item) { return item.name + " · " + item.description; }).join("；").slice(0, 800);
                var content = xml('<toast><visual><binding template="ToastText02"><text id="1">用药时间到了</text><text id="2">' + HRT.TileCore.escape(body) + '</text></binding></visual></toast>');
                desired["hrtN" + at.toString(36)] = { content: content, at: at };
            });
        }
        var toasts = api.ToastNotificationManager.createToastNotifier(), added = 0, removed = 0;
        toasts.getScheduledToastNotifications().forEach(function (item) {
            if (!item.id || item.id.indexOf("hrtN") !== 0 || !current()) { return; }
            var wanted = desired[item.id];
            if (wanted && item.content.getXml() === wanted.content.getXml()) { delete desired[item.id]; }
            else { toasts.removeFromSchedule(item); removed++; }
        });
        Object.keys(desired).forEach(function (id) {
            if (!current()) { return; }
            var item = desired[id], toast = new api.ScheduledToastNotification(item.content, new Date(item.at));
            toast.id = id; toasts.addToSchedule(toast); added++;
        });
        if (current()) {
            settings.tileBackgroundToastChanges = added + "/" + removed;
            settings.tileBackgroundToastBlocked = settings.medicationToastsEnabled === true && toasts.setting !== api.NotificationSetting.enabled;
        }
    }
    if (!root.HRT) { root.HRT = {}; }
    root.HRT.TileNotifications = { apply: apply };
})(this);
