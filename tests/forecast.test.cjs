const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, record, plan } = require('./runtime.cjs');
function setup() { const env = runtime(); env.read('js/forecast.js'); return { ...env, forecast: env.context.HRT.Forecast }; }
const date = (day, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute);
function daily(changes = {}) { return { ...plan(), createdAt: date(1).getTime(), ...changes }; }
const localTimes = items => Array.from(items, item => { const d = new Date(item.timeH * 3600000); return [d.getDate(), d.getHours(), d.getMinutes()]; });

test('daily and weekly forecasts use local dates, strict future start and inclusive end', () => {
    const { forecast } = setup();
    const start = date(7, 8), end = date(9, 8); // Monday to Wednesday.
    assert.deepEqual(localTimes(forecast.generate([daily({ timeOfDay: ['08:00', '20:00'] })], start, end)),
        [[7, 20, 0], [8, 8, 0], [8, 20, 0], [9, 8, 0]]);
    assert.deepEqual(localTimes(forecast.generate([daily({ scheduleType: 'WEEKLY', daysOfWeek: [1, 3], timeOfDay: ['08:00', '20:00'] })], start, end)),
        [[7, 20, 0], [9, 8, 0]]);
});

test('custom intervals remain anchored to creation date across refreshes', () => {
    const { forecast } = setup();
    const source = daily({ scheduleType: 'CUSTOM', intervalDays: 3, timeOfDay: ['08:00'] });
    assert.deepEqual(localTimes(forecast.generate([source], date(2), date(10, 8))), [[4, 8, 0], [7, 8, 0], [10, 8, 0]]);
    assert.deepEqual(localTimes(forecast.generate([source], date(5), date(10, 8))), [[7, 8, 0], [10, 8, 0]]);
});

test('forecast metadata and extras are independent; disabled and antiandrogen plans are excluded', () => {
    const { forecast } = setup(); const source = daily({ timeOfDay: ['08:00'], extras: { CONCENTRATION_MG_ML: 10 } });
    const before = JSON.stringify(source);
    const rows = forecast.generate([source, daily({ id: 'disabled', isEnabled: false }), daily({ id: 'anti', route: 'ANTIANDROGEN' })], date(2), date(3));
    assert.equal(rows.length, 1); assert.equal(rows[0].isPredicted, true); assert.equal(rows[0].planId, source.id);
    assert.equal(JSON.stringify(source), before); rows[0].extras.CONCENTRATION_MG_ML = 20;
    assert.equal(source.extras.CONCENTRATION_MG_ML, 10);
    assert.equal(rows[0].id, forecast.generate([source], date(2), date(3))[0].id);
});

test('conflict filter preserves the original same-route/ester, strict-after, inclusive-one-hour rule', () => {
    const { forecast } = setup();
    const predictions = [record('equal'), { ...record('inside'), timeH: 490000.5 }, { ...record('edge'), timeH: 490001 },
        { ...record('outside'), timeH: 490001.01 }, { ...record('different-ester'), ester: 'EC', timeH: 490000.5 }];
    assert.deepEqual(Array.from(forecast.filterConflicts(predictions, [record()]), item => item.id), ['equal', 'outside', 'different-ester']);
    assert.throws(() => forecast.filterConflicts([], [], -1));
});

test('local-time forecasts survive DST transitions without 24-hour drift or duplicate instants', () => {
    const originalTZ = process.env.TZ; process.env.TZ = 'America/New_York';
    try {
        const { forecast } = setup();
        const source = daily({ timeOfDay: ['08:00'], createdAt: new Date(2026, 2, 1).getTime() });
        const rows = forecast.generate([source], new Date(2026, 2, 7), new Date(2026, 2, 10));
        assert.deepEqual(Array.from(rows, item => new Date(item.timeH * 3600000).getHours()), [8, 8, 8]);
        assert.ok(Math.abs(rows[1].timeH - rows[0].timeH - 23) < 1e-8);
        const gap = forecast.generate([daily({ timeOfDay: ['02:30', '03:30'] })], new Date(2026, 2, 8), new Date(2026, 2, 9));
        assert.equal(gap.length, 1); assert.equal(new Date(gap[0].timeH * 3600000).getHours(), 3);
        const overlap = forecast.generate([daily({ timeOfDay: ['01:30'] })], new Date(2026, 10, 1), new Date(2026, 10, 2));
        assert.equal(overlap.length, 1);
    } finally { if (originalTZ === undefined) delete process.env.TZ; else process.env.TZ = originalTZ; }
});

test('forecast simulation supplies two different chronological inputs to native PK without persisting virtual events', async () => {
    const env = setup(), now = date(7, 9).getTime();
    await env.data.saveRecord({ ...record(), timeH: now / 3600000 - 2 });
    await env.data.savePlan(daily({ timeOfDay: ['12:00'] }));
    const before = JSON.stringify(env.data.snapshot()), calls = [];
    env.context.HRT.PK = { simulate(request) {
        calls.push(JSON.parse(JSON.stringify(request)));
        return Promise.resolve({ timeH: [request.startTimeH, request.endTimeH], concPGmL: [0, 0], auc: 0 });
    } };
    const model = await env.forecast.simulate(env.data.snapshot(), now, 55);
    assert.equal(calls.length, 2); assert.equal(calls[0].events.length, 1); assert.ok(calls[1].events.length > 1);
    assert.ok(calls[1].events.every((item, i, rows) => !i || item.timeH >= rows[i - 1].timeH));
    assert.equal(calls[1].numberOfSteps, 8641); assert.equal(model.predictedEvents.length, 15);
    assert.equal(JSON.stringify(env.data.snapshot()), before);
    assert.equal(env.nativeCalls.filter(command => command.operation === 'saveRecord').length, 1);
});

test('no enabled plans reuse the baseline, and plan-only forecasts have an explicit zero-event baseline', async () => {
    const env = setup(), now = date(7, 9).getTime(); const calls = [];
    env.context.HRT.PK = { simulate(request) { calls.push(request.events.length); return Promise.resolve({ timeH: [], concPGmL: [], auc: 0 }); } };
    const row = { ...record(), timeH: now / 3600000 - 1 };
    const baselineOnly = await env.forecast.simulate({ records: [row], plans: [] }, now, 55);
    assert.equal(baselineOnly.baseline, baselineOnly.planned); assert.deepEqual(calls, [1]);
    calls.length = 0;
    await env.forecast.simulate({ records: [], plans: [daily({ timeOfDay: ['12:00'] })] }, now, 55);
    assert.equal(calls[0], 0); assert.equal(calls[1], 15);
    assert.equal(await env.forecast.simulate({ records: [], plans: [] }, now, 55), null);
});

test('large history adapts sampling within native work limits instead of dropping records', async () => {
    const env = setup(), now = date(7).getTime(), events = Array.from({ length: 4000 }, (_, i) => ({ ...record(String(i)), timeH: now / 3600000 - i }));
    let seen;
    env.context.HRT.PK = { simulate(request) { seen = request; return Promise.resolve({ timeH: [], concPGmL: [], auc: 0 }); } };
    const result = await env.forecast.simulate({ records: events, plans: [] }, now, 55);
    assert.equal(seen.events.length, 4000); assert.ok(seen.numberOfSteps * 4000 <= 25000000);
    assert.equal(seen.numberOfSteps % 2, 1); assert.ok(result.stepMinutes > 5);
});
