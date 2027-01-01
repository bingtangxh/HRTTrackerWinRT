const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, record, plan, flush, Element } = require('./runtime.cjs');
const initialTime = Date.UTC(2026, 11, 31, 12);
const nowH = initialTime / 3600000;

async function setup(items = [], options = {}) {
    const env = runtime(); let clock = initialTime;
    env.context.Date = class extends Date {
        constructor(...args) { super(...(args.length ? args : [clock])); }
        static now() { return clock; }
    };
    for (const item of items) await (item.name ? env.data.savePlan(item) : env.data.saveRecord(item));
    if (options.failRead) env.fault.read = true;
    const calls = [];
    const response = (request, value = 12.345) => ({ timeH: [request.startTimeH, request.endTimeH], concPGmL: [value, value], auc: 0 });
    env.context.HRT.PK = { simulate(request) { calls.push(request); return options.simulate ? options.simulate(request, response) : Promise.resolve(response(request)); } };
    env.read('js/home.js');
    const root = new Element('div');
    for (const [tag, id] of [['span', 'home-concentration'], ['p', 'home-status'], ['time', 'home-updated'], ['span', 'home-weight'], ['p', 'home-weight-notice'], ['button', 'home-retry']]) {
        const child = new Element(tag); child.id = id; root.appendChild(child);
    }
    const controller = env.context.HRT.Home.init(root);
    if (!options.pending) await controller.ready;
    return { ...env, root, controller, calls, response, el: id => root.querySelector('#home-' + id), setTime(value) { clock = value; } };
}

test('home distinguishes empty, antiandrogen-only, removal-only and future records from a calculated zero', async () => {
    for (const seed of [[], [{ ...record(), route: 'ANTIANDROGEN', ester: 'E2', timeH: nowH - 1, extras: { ANTI_ANDROGEN_TYPE: 0 } }],
        [{ ...record(), route: 'PATCH_REMOVE', ester: 'E2', doseMG: 0, timeH: nowH - 1 }],
        [{ ...record(), timeH: nowH + 1 }], [plan()]]) {
        const env = await setup(seed);
        assert.equal(env.calls.length, 0); assert.equal(env.el('concentration').textContent, '—');
        assert.match(env.el('status').textContent, /暂无已发生/); env.controller.dispose();
    }
    const zero = await setup([{ ...record(), timeH: nowH }], { simulate: (request, response) => Promise.resolve(response(request, 0)) });
    assert.equal(zero.el('concentration').textContent, '0.0'); zero.controller.dispose();
});

test('synchronously completed WinJS continuations do not leave empty home permanently busy', async () => {
    const env = await setup(); env.controller.dispose();
    const sync = value => ({ then(fulfilled) { return sync(fulfilled ? fulfilled(value) : value); } });
    env.context.WinJS.Promise.as = sync;
    env.context.HRT.Data.flush = () => undefined;
    env.context.HRT.Data.load = () => undefined;
    let snapshots = 0;
    env.context.HRT.Data.snapshot = () => { snapshots++; return { records: [] }; };
    const controller = env.context.HRT.Home.init(env.root);
    controller.refresh(); controller.refresh();
    assert.equal(snapshots, 3);
    assert.match(env.el('status').textContent, /暂无已发生/);
    assert.equal(env.root.attributes['aria-busy'], 'false'); controller.dispose();
});

test('home uses actual past events chronologically, retains old patches and passes weight without generating plans', async () => {
    const env = await setup([
        { ...record('old-patch'), route: 'PATCH_APPLY', ester: 'E2', doseMG: 0, extras: { RELEASE_RATE_UG_PER_DAY: 50 }, timeH: nowH - 24 * 60 },
        { ...record('removal'), route: 'PATCH_REMOVE', ester: 'E2', doseMG: 0, timeH: nowH - 2 },
        { ...record('oral'), route: 'ORAL', ester: 'E2', timeH: nowH - 1 },
        { ...record('future'), timeH: nowH + 1 }, plan()
    ]);
    assert.deepEqual(Array.from(env.calls[0].events, item => item.id), ['old-patch', 'removal', 'oral']);
    assert.equal(env.calls[0].bodyWeightKG, 55); assert.equal(env.calls[0].numberOfSteps, 2);
    assert.equal(env.calls[0].startTimeH, nowH); assert.ok(env.calls[0].endTimeH > nowH);
    assert.equal(env.el('concentration').textContent, '12.3');
    assert.equal(env.el('updated').attributes.datetime, new Date(initialTime).toISOString());
    assert.equal(env.root.attributes['aria-busy'], 'false'); env.controller.dispose();
});

test('data changes recompute home; failures clear stale values and retry works', async () => {
    let fail = false;
    const env = await setup([{ ...record(), timeH: nowH - 1 }], { simulate: (request, response) => fail ? Promise.reject(Error('native unavailable')) : Promise.resolve(response(request)) });
    await env.data.saveRecord({ ...record(), timeH: nowH - 1, doseMG: 7 }); await flush();
    assert.equal(env.calls.at(-1).events[0].doseMG, 7);
    fail = true; await env.controller.refresh();
    assert.equal(env.el('concentration').textContent, '—'); assert.equal(env.el('updated').textContent, '');
    assert.match(env.el('status').textContent, /native unavailable/); assert.equal(env.el('retry').hidden, false);
    fail = false; env.el('retry').dispatch('click'); await flush();
    assert.equal(env.el('concentration').textContent, '12.3'); assert.equal(env.el('retry').hidden, true);
    await env.data.deleteRecord('record-1'); await flush();
    assert.match(env.el('status').textContent, /暂无已发生/); env.controller.dispose();
});

test('late results cannot overwrite changed records or a disposed home', async () => {
    const pending = [];
    const env = await setup([{ ...record(), timeH: nowH - 1 }], { pending: true,
        simulate: (request, response) => new Promise(resolve => pending.push(value => resolve(response(request, value)))) });
    await flush(); assert.equal(pending.length, 1);
    await env.data.saveRecord({ ...record(), timeH: nowH - 1, doseMG: 9 });
    pending[0](100); await flush();
    assert.equal(pending.length, 2); assert.equal(env.el('concentration').textContent, '—');
    assert.equal(env.calls[1].events[0].doseMG, 9);
    pending[1](200); await env.controller.ready;
    assert.equal(env.el('concentration').textContent, '200.0');
    const task = env.controller.refresh(); await flush(); env.controller.dispose();
    pending[2](300); await task;
    assert.equal(env.el('concentration').textContent, '—');
    assert.equal(env.timers.size, 0);
    assert.equal(env.documentEvents.visibilitychange.length, 0);
    const before = env.calls.length; await env.data.saveRecord({ ...record(), timeH: nowH - 1 }); await flush();
    assert.equal(env.calls.length, before);
});

test('minute timer pauses when hidden and visibility changes catch up with the clock', async () => {
    const env = await setup([{ ...record(), timeH: nowH - 1 }]);
    env.setTime(initialTime + 60000); for (const handler of env.timers.values()) handler(); await flush();
    assert.equal(env.calls.at(-1).startTimeH, (initialTime + 60000) / 3600000);
    const before = env.calls.length; env.context.document.hidden = true;
    for (const handler of env.timers.values()) handler(); await flush(); assert.equal(env.calls.length, before);
    env.context.document.hidden = false; env.setTime(initialTime + 120000);
    env.documentEvents.visibilitychange[0](); await flush();
    assert.equal(env.calls.at(-1).startTimeH, (initialTime + 120000) / 3600000); env.controller.dispose();
});

test('a future-dated actual record starts contributing only after its timestamp is reached', async () => {
    const env = await setup([{ ...record(), timeH: nowH + 1 / 60 }]);
    assert.equal(env.calls.length, 0);
    env.setTime(initialTime + 61000); for (const handler of env.timers.values()) handler(); await flush();
    assert.equal(env.calls.length, 1); assert.equal(env.el('concentration').textContent, '12.3'); env.controller.dispose();
});

test('database load errors are visible and can be retried', async () => {
    const env = await setup([], { failRead: true });
    assert.match(env.el('status').textContent, /database read failed/);
    assert.equal(env.el('retry').hidden, false);
    env.fault.read = false;
    await env.data.saveRecord({ ...record(), timeH: nowH - 1 }); await env.controller.refresh();
    assert.equal(env.el('concentration').textContent, '12.3'); env.controller.dispose();
});

test('settings weight updates trigger concentration recomputation and invalid input preserves the previous setting', async () => {
    const env = await setup([{ ...record(), timeH: nowH - 1 }]);
    assert.equal(env.el('weight-notice').hidden, false);
    env.context.HRT.NativeProbe = { init() {} }; env.read('pages/hub/hub.js');
    const settings = new Element('div');
    for (const id of ['body-weight', 'weight-feedback', 'time-format', 'time-format-feedback']) {
        const child = new Element('input'); child.id = id; settings.appendChild(child);
    }
    env.pages['/pages/sections/settings.html'].ready(settings);
    const input = settings.querySelector('#body-weight'); input.value = '110'; input.dispatch('input'); await flush();
    assert.equal(env.calls.at(-1).bodyWeightKG, 110); assert.equal(env.el('weight').textContent, '110');
    assert.equal(env.el('weight-notice').hidden, true);
    const before = env.calls.length; input.value = ''; input.dispatch('input'); await flush();
    assert.equal(env.calls.length, before);
    assert.equal(env.context.HRT.Home.readWeight(), 110); env.controller.dispose();
});

test('chart caching avoids minute-by-minute full simulations but invalidates at a future actual record and plan edits', async () => {
    const env = await setup([{ ...record(), timeH: nowH - 1 }, { ...record('later'), timeH: nowH + 2 / 60 }]);
    env.controller.dispose(); const host = new Element('div'); host.id = 'home-chart'; env.root.appendChild(host);
    let simulations = 0, updates = 0, disposed = 0;
    env.context.HRT.ConcentrationChart = { init: () => ({ update() { updates++; }, clear() {}, dispose() { disposed++; } }) };
    env.context.HRT.Forecast = { simulate: async (snapshot, now) => { simulations++; return { generatedAt: now, forkH: nowH + 1, nowH: now / 3600000 }; } };
    const controller = env.context.HRT.Home.init(env.root); await controller.ready;
    env.setTime(initialTime + 60000); await controller.refresh(); assert.equal(simulations, 1);
    env.setTime(initialTime + 121000); await controller.refresh(); assert.equal(simulations, 2);
    await env.data.savePlan(plan()); await controller.refresh(); assert.equal(simulations, 3);
    assert.ok(updates >= 4); controller.dispose(); assert.equal(disposed, 1);
});

test('forecast failure leaves a valid current concentration visible and offers retry', async () => {
    const env = await setup([{ ...record(), timeH: nowH - 1 }]); env.controller.dispose();
    const host = new Element('div'); host.id = 'home-chart'; env.root.appendChild(host);
    let error = '';
    env.context.HRT.ConcentrationChart = { init: () => ({ update() {}, clear(text) { error = text; }, dispose() {} }) };
    env.context.HRT.Forecast = { simulate: () => Promise.reject(Error('forecast unavailable')) };
    const controller = env.context.HRT.Home.init(env.root); await controller.ready;
    assert.equal(env.el('concentration').textContent, '12.3'); assert.match(error, /forecast unavailable/);
    assert.equal(env.el('retry').hidden, false); controller.dispose();
});
