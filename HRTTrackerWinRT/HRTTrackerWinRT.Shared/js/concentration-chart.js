(function () {
    "use strict";
    var serial = 0, ns = "http://www.w3.org/2000/svg";
    function init(host) {
        var svg = host.querySelector("svg"), readout = host.querySelector(".chart-readout");
        var message = host.querySelector(".chart-message"), summary = host.querySelector(".chart-summary");
        var model = null, viewStart = 0, viewEnd = 1, selected = null, disposed = false;
        var clipId = "concentration-clip-" + (++serial), width = 420, height = 290;
        var left = 52, right = 14, top = 22, bottom = 244, yMax = 100;
        var listeners = [], pointers = Object.create(null), drag = null, pinch = null;
        function listen(target, type, handler) {
            target.addEventListener(type, handler);
            listeners.push(function () { target.removeEventListener(type, handler); });
        }
        function node(tag, attributes, text, parent) {
            var element = document.createElementNS(ns, tag);
            Object.keys(attributes || {}).forEach(function (key) { element.setAttribute(key, String(attributes[key])); });
            if (text !== undefined) { element.textContent = text; }
            (parent || svg).appendChild(element); return element;
        }
        function x(time) { return left + (time - viewStart) / (viewEnd - viewStart) * (width - left - right); }
        function y(value) { return bottom - Math.max(0, value) / yMax * (bottom - top); }
        function clampView(start, span) {
            if (!model) { return; }
            span = Math.max(2, Math.min(span, model.endH - model.startH));
            viewStart = Math.max(model.startH, Math.min(start, model.endH - span)); viewEnd = viewStart + span;
            render();
        }
        function reset() { if (model) { selected = null; clampView(model.nowH - 24, 36); } }
        function zoom(factor, fraction) {
            if (!model) { return; }
            fraction = fraction === undefined ? 0.5 : Math.max(0, Math.min(1, fraction));
            var anchor = viewStart + (viewEnd - viewStart) * fraction;
            var span = Math.max(2, Math.min((viewEnd - viewStart) * factor, model.endH - model.startH));
            clampView(anchor - span * fraction, span);
        }
        function lowerBound(times, value) {
            var low = 0, high = times.length;
            while (low < high) { var mid = Math.floor((low + high) / 2); if (times[mid] < value) { low = mid + 1; } else { high = mid; } }
            return low;
        }
        function indices(series, start, end) {
            return [Math.max(0, lowerBound(series.timeH, start) - 1), Math.min(series.timeH.length - 1, lowerBound(series.timeH, end) + 1)];
        }
        function line(series, start, end, color, dash, opacity, parent) {
            start = Math.max(start, viewStart); end = Math.min(end, viewEnd);
            if (end <= start || !series.timeH.length) { return; }
            var limits = indices(series, start, end), points = [], bucket = null;
            function flush() {
                if (!bucket) { return; }
                var chosen = [bucket.first, bucket.min, bucket.max, bucket.last].sort(function (a, b) { return a - b; });
                chosen.forEach(function (index, i) { if (!i || index !== chosen[i - 1]) { points.push([series.timeH[index], series.concPGmL[index]]); } });
            }
            for (var i = limits[0]; i <= limits[1]; i++) {
                var pixel = Math.floor(x(series.timeH[i]));
                if (!bucket || bucket.pixel !== pixel) { flush(); bucket = { pixel: pixel, first: i, last: i, min: i, max: i }; }
                else {
                    bucket.last = i;
                    if (series.concPGmL[i] < series.concPGmL[bucket.min]) { bucket.min = i; }
                    if (series.concPGmL[i] > series.concPGmL[bucket.max]) { bucket.max = i; }
                }
            }
            flush();
            var d = "M" + x(start).toFixed(2) + "," + y(HRT.PK.concentration(series, start)).toFixed(2);
            points.forEach(function (point) { if (point[0] > start && point[0] < end) { d += "L" + x(point[0]).toFixed(2) + "," + y(point[1]).toFixed(2); } });
            d += "L" + x(end).toFixed(2) + "," + y(HRT.PK.concentration(series, end)).toFixed(2);
            node("path", { d: d, fill: "none", stroke: color, "stroke-width": 2.2, "stroke-dasharray": dash || "none", opacity: opacity || 1 }, undefined, parent);
        }
        function timeLabel(hour) {
            var date = new Date(hour * 3600000);
            return (date.getMonth() + 1) + "/" + date.getDate() + ((viewEnd - viewStart) <= 72 ? " " + HRT.Data.formatTime(date) : "");
        }
        function render() {
            if (disposed || !model) { return; }
            width = Math.max(280, host.clientWidth || 420);
            svg.setAttribute("viewBox", "0 0 " + width + " " + height);
            svg.textContent = "";
            var max = 0;
            [model.baseline, model.planned].forEach(function (series) {
                var range = indices(series, viewStart, viewEnd);
                for (var i = range[0]; i <= range[1]; i++) { max = Math.max(max, series.concPGmL[i]); }
            });
            var tick = Math.max(25, Math.ceil(max * 1.1 / 4 / 25) * 25);
            yMax = tick * 4;
            node("title", {}, "雌二醇估算：已有记录及按方案继续用药的未来变化");
            var defs = node("defs"), clip = node("clipPath", { id: clipId }, undefined, defs);
            node("rect", { x: left, y: top, width: width - left - right, height: bottom - top }, undefined, clip);
            for (var yi = 0; yi <= 4; yi++) {
                var level = yi * tick, py = y(level);
                node("line", { x1: left, x2: width - right, y1: py, y2: py, stroke: "GrayText", opacity: 0.3 });
                node("text", { x: left - 7, y: py + 4, "text-anchor": "end", fill: "currentColor", "font-size": 11 }, String(level));
            }
            node("text", { x: left, y: 13, fill: "currentColor", "font-size": 11 }, "pg/mL");
            var ticks = width < 480 ? 2 : 4;
            for (var xi = 0; xi <= ticks; xi++) {
                var time = viewStart + (viewEnd - viewStart) * xi / ticks;
                node("line", { x1: x(time), x2: x(time), y1: top, y2: bottom, stroke: "GrayText", opacity: 0.2 });
                node("text", { x: x(time), y: bottom + 22, "text-anchor": xi === 0 ? "start" : xi === ticks ? "end" : "middle", fill: "currentColor", "font-size": 11 }, timeLabel(time));
            }
            var plot = node("g", { "clip-path": "url(#" + clipId + ")" });
            line(model.baseline, model.startH, model.nowH, "#fa618d", null, 1, plot);
            line(model.baseline, model.nowH, model.endH, "#fa618d", "5 4", 0.85, plot);
            if (model.forkH !== null) { line(model.planned, model.forkH, model.endH, "#5bcefa", "8 3", 1, plot); }
            function markers(events, predicted) {
                var pixels = Object.create(null);
                events.forEach(function (event) {
                    if (event.timeH < viewStart || event.timeH > viewEnd) { return; }
                    var px = Math.round(x(event.timeH));
                    if (pixels[px]) { return; } pixels[px] = true;
                    node("circle", { cx: px, cy: bottom - 3, r: 2.5, fill: predicted ? "none" : "#fa618d", stroke: predicted ? "#5bcefa" : "#fa618d" }, undefined, plot);
                });
            }
            markers(model.actualEvents, false); markers(model.predictedEvents, true);
            if (model.nowH >= viewStart && model.nowH <= viewEnd) {
                node("line", { x1: x(model.nowH), x2: x(model.nowH), y1: top, y2: bottom, stroke: "currentColor", "stroke-dasharray": "3 3", opacity: 0.7 }, undefined, plot);
                node("text", { x: x(model.nowH) + 4, y: top + 12, fill: "currentColor", "font-size": 11 }, "现在");
            }
            if (selected !== null && selected >= viewStart && selected <= viewEnd) {
                var baseline = HRT.PK.concentration(model.baseline, selected), planned = HRT.PK.concentration(model.planned, selected);
                var concentration = selected > model.nowH ? planned : baseline;
                node("line", { x1: x(selected), x2: x(selected), y1: top, y2: bottom, stroke: "currentColor", opacity: 0.5 }, undefined, plot);
                node("circle", { cx: x(selected), cy: y(concentration), r: 4, fill: "currentColor" }, undefined, plot);
                readout.textContent = HRT.Data.formatDate(new Date(selected * 3600000)) + "：已有记录 " + Math.max(0, baseline).toFixed(1) +
                    (selected > model.nowH && model.forkH !== null ? "；按方案 " + Math.max(0, planned).toFixed(1) : "") + " pg/mL";
            } else { readout.textContent = "点按曲线查看时间与估算浓度"; }
            summary.textContent = "查看 " + HRT.Data.formatDate(new Date(viewStart * 3600000)) + " 至 " + HRT.Data.formatDate(new Date(viewEnd * 3600000));
        }
        function position(event) {
            var rect = svg.getBoundingClientRect();
            return { x: (event.clientX - rect.left) / Math.max(1, rect.width) * width,
                y: (event.clientY - rect.top) / Math.max(1, rect.height) * height };
        }
        function fraction(point) { return Math.max(0, Math.min(1, (point.x - left) / (width - left - right))); }
        function choose(point) { if (model) { selected = viewStart + fraction(point) * (viewEnd - viewStart); render(); } }
        function down(event) {
            if (!model || (event.button !== undefined && event.button !== 0)) { return; }
            var point = position(event), id = event.pointerId || 1; pointers[id] = point;
            var keys = Object.keys(pointers);
            if (keys.length === 1) {
                drag = { x: point.x, start: viewStart, end: viewEnd, pan: point.y >= bottom };
                if (!drag.pan) { choose(point); }
            } else if (keys.length === 2) {
                var a = pointers[keys[0]], b = pointers[keys[1]], mid = { x: (a.x + b.x) / 2 };
                pinch = { distance: Math.max(1, Math.abs(a.x - b.x)), span: viewEnd - viewStart,
                    anchor: viewStart + fraction(mid) * (viewEnd - viewStart) };
                selected = null;
            }
            try { if (svg.setPointerCapture) { svg.setPointerCapture(id); } else if (svg.msSetPointerCapture) { svg.msSetPointerCapture(id); } } catch (ignore) { }
            event.preventDefault();
        }
        function move(event) {
            var id = event.pointerId || 1;
            if (!pointers[id] || !model) { return; }
            var point = position(event); pointers[id] = point;
            var keys = Object.keys(pointers);
            if (pinch && keys.length >= 2) {
                var a = pointers[keys[0]], b = pointers[keys[1]];
                var span = Math.max(2, Math.min(pinch.span * pinch.distance / Math.max(1, Math.abs(a.x - b.x)), model.endH - model.startH));
                clampView(pinch.anchor - fraction({ x: (a.x + b.x) / 2 }) * span, span);
            } else if (drag) {
                if (drag.pan) { selected = null; clampView(drag.start - (point.x - drag.x) / (width - left - right) * (drag.end - drag.start), drag.end - drag.start); }
                else { choose(point); }
            }
            event.preventDefault();
        }
        function up(event) { delete pointers[event.pointerId || 1]; drag = null; pinch = null; }
        var pointerPrefix = window.PointerEvent ? "pointer" : window.MSPointerEvent ? "MSPointer" : null;
        if (pointerPrefix) {
            listen(svg, pointerPrefix + (pointerPrefix === "pointer" ? "down" : "Down"), down);
            listen(svg, pointerPrefix + (pointerPrefix === "pointer" ? "move" : "Move"), move);
            listen(svg, pointerPrefix + (pointerPrefix === "pointer" ? "up" : "Up"), up);
            listen(svg, pointerPrefix + (pointerPrefix === "pointer" ? "cancel" : "Cancel"), up);
        } else { listen(svg, "mousedown", down); listen(window, "mousemove", move); listen(window, "mouseup", up); }
        listen(svg, "wheel", function (event) { if (model) { event.preventDefault(); selected = null; zoom(event.deltaY < 0 ? 0.8 : 1.25, fraction(position(event))); } });
        listen(svg, "keydown", function (event) {
            if (!model) { return; }
            if (event.keyCode === 37 || event.keyCode === 39) { clampView(viewStart + (event.keyCode === 37 ? -1 : 1) * (viewEnd - viewStart) / 4, viewEnd - viewStart); }
            else if (event.keyCode === 107 || event.keyCode === 187) { zoom(0.5); }
            else if (event.keyCode === 109 || event.keyCode === 189) { zoom(2); }
            else if (event.keyCode === 36) { reset(); }
            else { return; }
            event.preventDefault();
        });
        [ ["zoom-in", function () { zoom(0.5); }], ["zoom-out", function () { zoom(2); }],
            ["previous", function () { clampView(viewStart - (viewEnd - viewStart) / 2, viewEnd - viewStart); }],
            ["next", function () { clampView(viewStart + (viewEnd - viewStart) / 2, viewEnd - viewStart); }],
            ["reset", reset], ["all", function () { if (model) { clampView(model.startH, model.endH - model.startH); } }] ].forEach(function (item) {
            var button = host.querySelector("[data-chart-action='" + item[0] + "']");
            if (button) { listen(button, "click", item[1]); }
        });
        listen(window, "resize", render);
        return {
            update: function (nextModel) {
                if (disposed) { return; }
                var first = !model; model = nextModel; svg.style.display = "block";
                message.textContent = "未来 15 天包含 " + model.predictedEvents.length + " 次虚拟事件；曲线采样间隔约 " + model.stepMinutes.toFixed(1) + " 分钟。";
                if (first) { reset(); } else { clampView(viewStart, viewEnd - viewStart); }
            },
            clear: function (text) {
                model = null; selected = null; svg.textContent = ""; svg.style.display = "none";
                message.textContent = text || "暂无可展示的用药记录或启用方案"; summary.textContent = ""; readout.textContent = "";
            },
            dispose: function () { if (!disposed) { disposed = true; listeners.forEach(function (remove) { remove(); }); listeners = []; model = null; pointers = {}; } }
        };
    }
    WinJS.Namespace.define("HRT.ConcentrationChart", { init: init });
})();
