// Injected only into the isolated development test package.
(function () {
    "use strict";
    var app = WinJS.Application;
    app.addEventListener("activated", function (event) {
        var name = event.detail.arguments;
        if (!/^sqlite-runtime-(first|second)\.json$/.test(name)) { return; }
        var report = { passed: false, results: [] };
        var probe = new HRTTrackerWinRT_Native.SqliteProbe();
        var task = probe.runAsync().then(function (json) {
            var result = JSON.parse(json);
            report.results.push(result);
            if (!result.passed) { throw new Error(result.phase + ": " + result.error); }
            return probe.runAsync();
        }).then(function (json) {
            var result = JSON.parse(json);
            report.results.push(result);
            if (!result.passed) { throw new Error(result.phase + ": " + result.error); }
            if (report.results[1].previousCount !== report.results[0].currentCount) {
                throw new Error("Counter did not persist between native calls");
            }
            report.passed = true;
        }).then(null, function (error) {
            report.error = error.message;
            report.number = error.number;
        }).then(function () {
            return Windows.Storage.ApplicationData.current.localFolder.createFileAsync(
                name, Windows.Storage.CreationCollisionOption.replaceExisting);
        }).then(function (file) {
            return Windows.Storage.FileIO.writeTextAsync(file, JSON.stringify(report));
        });
        event.setPromise(task);
    });
    app.start();
})();
