// Real WinJS -> C++/CX -> C++ model, compared with original Kotlin/JVM results.
(function () {
    "use strict";
    var app = WinJS.Application;
    app.addEventListener("activated", function (event) {
        if (event.detail.arguments !== "pk-runtime-first.json") { return; }
        var report = { passed: false, reference: "original Android Kotlin/JVM", cases: 0, comparedValues: 0,
            maxAbsoluteDifference: 0, maxScaledDifference: 0, invalidRequestsRejected: 0, results: [] };
        function compare(actual, expected, label) {
            if (expected === null) {
                if (actual !== null) { throw new Error(label + ": expected null"); }
                return;
            }
            if (typeof actual !== "number" || !isFinite(actual)) { throw new Error(label + ": invalid numeric result"); }
            var difference = Math.abs(actual - expected);
            report.maxAbsoluteDifference = Math.max(report.maxAbsoluteDifference, difference);
            report.maxScaledDifference = Math.max(report.maxScaledDifference, difference / (1 + Math.abs(expected)));
            report.comparedValues++;
            if (difference > 1e-8 + 1e-9 * Math.abs(expected)) { throw new Error(label + ": " + actual + " != " + expected); }
        }
        var task = Windows.ApplicationModel.Package.current.installedLocation.getFileAsync("pk-reference.json").then(function (file) {
            return Windows.Storage.FileIO.readTextAsync(file);
        }).then(function (json) {
            var fixture = JSON.parse(json);
            report.sourceHashes = fixture.sourceHashes;
            var queue = WinJS.Promise.as();
            fixture.cases.forEach(function (item) {
                queue = queue.then(function () {
                    return HRT.PK.simulate(item.request);
                }).then(function (actual) {
                    var expected = item.expected;
                    ["timeH", "concPGmL", "samples"].forEach(function (key) {
                        if (actual[key].length !== expected[key].length) { throw new Error(item.name + ": " + key + " size mismatch"); }
                        actual[key].forEach(function (value, index) { compare(value, expected[key][index], item.name + ": " + key + "[" + index + "]"); });
                    });
                    compare(actual.auc, expected.auc, item.name + ": AUC");
                    item.request.sampleHours.forEach(function (hour, index) {
                        compare(HRT.PK.concentration(actual, hour), expected.samples[index], item.name + ": JS interpolation");
                    });
                    report.cases++;
                    report.results.push({ name: item.name, points: actual.timeH.length, passed: true });
                });
            });
            return queue;
        }).then(function () {
            var base = { events: [{ route: "ORAL", ester: "E2", timeH: 0, doseMG: 2, extras: {} }], bodyWeightKG: 55,
                startTimeH: 0, endTimeH: 48, numberOfSteps: 193 };
            var invalid = [
                { bodyWeightKG: 0 }, { bodyWeightKG: -1 }, { bodyWeightKG: 301 },
                { numberOfSteps: 1 }, { numberOfSteps: 2.5 }, { numberOfSteps: 100001 },
                { startTimeH: null }, { endTimeH: undefined }, { sampleHours: [null] },
                { events: [{ route: "UNKNOWN", ester: "E2", timeH: 0, doseMG: 2 }] },
                { events: [{ route: "ORAL\u0000suffix", ester: "E2", timeH: 0, doseMG: 2 }] },
                { events: [{ route: "ORAL", ester: "UNKNOWN", timeH: 0, doseMG: 2 }] },
                { events: [{ route: "ORAL", ester: "E2", timeH: 0, doseMG: -2 }] },
                { events: [{ route: "ORAL", ester: "E2", timeH: Infinity, doseMG: 2 }] }
            ];
            var queue = WinJS.Promise.as();
            invalid.forEach(function (changes) {
                queue = queue.then(function () {
                    var request = JSON.parse(JSON.stringify(base));
                    Object.keys(changes).forEach(function (key) { request[key] = changes[key]; });
                    return HRT.PK.simulate(request).then(function () { throw new Error("Invalid request was accepted"); }, function () { report.invalidRequestsRejected++; });
                });
            });
            return queue;
        }).then(function () {
            report.passed = true;
        }).then(null, function (error) {
            report.error = error.message;
            report.number = error.number;
        }).then(function () {
            return Windows.Storage.ApplicationData.current.localFolder.createFileAsync(
                "pk-runtime-first.json", Windows.Storage.CreationCollisionOption.replaceExisting);
        }).then(function (file) {
            return Windows.Storage.FileIO.writeTextAsync(file, JSON.stringify(report));
        });
        event.setPromise(task);
    });
    app.start();
})();
