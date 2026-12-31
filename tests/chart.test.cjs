const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, Element } = require('./runtime.cjs');
function setup() {
    const env = runtime(), windowEvents = {};
    env.context.window = { PointerEvent: function () {}, addEventListener(type, fn) { (windowEvents[type] ||= []).push(fn); },
        removeEventListener(type, fn) { windowEvents[type] = (windowEvents[type] || []).filter(item => item !== fn); } };
    env.context.document.createElementNS = (ns, tag) => new Element(tag);
    env.read('js/pk.js'); env.read('js/concentration-chart.js');
    const host = new Element('div'); host.clientWidth = 420;
    const svg = new Element('svg'); svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: host.clientWidth, height: 290 }); host.appendChild(svg);
    for (const cls of ['chart-readout', 'chart-message', 'chart-summary']) { const item = new Element('p'); item.className = cls; host.appendChild(item); }
    const buttons = {};
    for (const action of ['zoom-in', 'zoom-out', 'previous', 'next', 'reset', 'all']) { const item = new Element('button'); item.setAttribute('data-chart-action', action); host.appendChild(item); buttons[action] = item; }
    const times = Array.from({ length: 8641 }, (_, i) => -360 + i / 12);
    const baseline = { timeH: times, concPGmL: times.map(t => t < -10 ? 0 : 100 * Math.exp(-Math.abs(t) / 10)) };
    const planned = { timeH: times, concPGmL: times.map((t, i) => baseline.concPGmL[i] + (t > 2 ? 100 * Math.exp(-Math.abs(t - 4) / 10) : 0)) };
    const model = { baseline, planned, nowH: 0, startH: -360, endH: 360, forkH: 2, stepMinutes: 5, actualEvents: [{ timeH: -2 }], predictedEvents: [{ timeH: 2 }] };
    const chart = env.context.HRT.ConcentrationChart.init(host); chart.update(model);
    return { ...env, host, svg, buttons, chart, model, windowEvents };
}
test('SVG draws distinct histories and futures with finite paths, bounded point counts and responsive axes', () => {
    const env = setup(); const paths = () => env.svg.all(e => e.tagName === 'path');
    assert.equal(paths().length, 3); assert.ok(paths().every(e => !/NaN|Infinity/.test(e.attributes.d)));
    env.buttons.all.dispatch('click'); assert.ok(paths().every(e => e.attributes.d.length < 150000));
    env.host.clientWidth = 320; env.windowEvents.resize[0](); assert.equal(env.svg.attributes.viewBox, '0 0 320 290');
    assert.ok(env.svg.all(e => e.tagName === 'circle').length >= 2); env.chart.dispose();
});
test('chart controls, pointer selection and disposal preserve a usable viewport without listeners leaking', () => {
    const env = setup(), summary = () => env.host.querySelector('.chart-summary').textContent;
    const initial = summary(); env.buttons.all.dispatch('click'); assert.notEqual(summary(), initial);
    env.buttons['zoom-in'].dispatch('click'); env.buttons.reset.dispatch('click'); assert.equal(summary(), initial);
    env.svg.dispatch('pointerdown', { pointerId: 1, button: 0, clientX: 250, clientY: 100 });
    assert.match(env.host.querySelector('.chart-readout').textContent, /pg\/mL/);
    env.svg.dispatch('pointerup', { pointerId: 1 });
    env.svg.dispatch('wheel', { deltaY: -1, clientX: 250, clientY: 100 }); assert.notEqual(summary(), initial);
    env.chart.clear('no data'); assert.equal(env.svg.style.display, 'none');
    env.chart.dispose(); assert.equal(env.windowEvents.resize.length, 0);
    assert.equal(env.svg.events.pointerdown.length, 0); assert.equal(env.buttons.all.events.click.length, 0);
});
