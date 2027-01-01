const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, record, plan } = require('./runtime.cjs');
const filename = 'medication-data.json';
const backup = 'medication-data.backup.json';

test('editor data reads only needed cached items and returns independent copies without database queries', async () => {
    const env = runtime();
    await env.data.saveRecord(record()); await env.data.savePlan(plan());
    await env.data.savePlan({ ...plan('disabled'), isEnabled: false });
    const before = env.nativeCalls.length;
    const blank = env.data.getEditorData('record', {});
    assert.equal(blank.original, null); assert.equal(blank.sourcePlan, null); assert.equal(blank.plans.length, 0);
    const existing = env.data.getEditorData('record', { id: 'record-1' });
    existing.original.doseMG = 99; existing.original.extras.test = 1;
    assert.equal(env.data.getEditorData('record', { id: 'record-1' }).original.doseMG, 5);
    assert.deepEqual(Object.keys(env.data.getEditorData('record', { id: 'record-1' }).original.extras), []);
    const choose = env.data.getEditorData('record', { fromPlan: true });
    assert.deepEqual(Array.from(choose.plans, item => item.id), ['plan-1']);
    choose.plans[0].name = 'edited';
    assert.equal(env.data.getEditorData('record', { planId: 'plan-1' }).sourcePlan.name, '测试方案');
    assert.equal(env.data.getEditorData('plan', { id: 'disabled' }).original.isEnabled, false);
    assert.equal(env.data.getEditorData('record', { id: 'missing' }).original, null);
    assert.equal(env.nativeCalls.length, before);
});

test('first run, concurrent writes, restart, edit and delete retain independent records', async () => {
    const env = runtime(); await env.data.load();
    await Promise.all([env.data.saveRecord(record()), env.data.savePlan(plan()), env.data.saveRecord(record('record-2'))]);
    assert.equal(env.data.snapshot().records.length, 2);
    assert.equal(env.data.snapshot().plans.length, 1);
    const reopened = runtime(Object.fromEntries(env.files)); await reopened.data.load();
    await reopened.data.saveRecord({ ...record(), doseMG: 7.5 });
    assert.equal(reopened.data.snapshot().records.find(r => r.id === 'record-1').doseMG, 7.5);
    await reopened.data.deletePlan('plan-1');
    assert.equal(reopened.data.snapshot().records.length, 2);
    await reopened.data.deleteRecord('record-2');
    assert.equal(reopened.data.snapshot().records.length, 1);
});

test('failed native write or commit does not change state, notify, or poison the queue', async () => {
    const env = runtime(); await env.data.saveRecord(record());
    let notifications = 0; env.data.subscribe(() => notifications++);
    for (const fault of ['write', 'commit']) {
        const prior = env.files.get(env.storeKey); env.fault[fault] = true;
        await assert.rejects(env.data.saveRecord(record('failed')));
        assert.equal(env.data.snapshot().records.length, 1);
        assert.equal(env.files.get(env.storeKey), prior);
        assert.equal(notifications, 0);
        env.fault[fault] = false;
    }
    await env.data.saveRecord(record('retry'));
    assert.equal(env.data.snapshot().records.length, 2);
    assert.equal(notifications, 1);
});

test('legacy JSON and backup are ignored rather than migrated or modified', async () => {
    const good = JSON.stringify({ version: 1, records: [record()], plans: [] });
    const env = runtime({ [filename]: '{bad', [backup]: good }); await env.data.load();
    assert.equal(env.data.snapshot().records.length, 0);
    assert.equal(env.data.warning(), '');
    await env.data.savePlan(plan());
    assert.equal(env.files.get(backup), good);
    assert.equal(env.files.get(filename), '{bad');
    assert.equal(env.data.snapshot().plans.length, 1);
});

test('unreadable or unsupported native data fails without silently resetting it', async () => {
    for (const contents of ['{bad', JSON.stringify({ version: 9, records: [], plans: [] })]) {
        const env = runtime({ 'native-medication-fixture': contents });
        await assert.rejects(env.data.load());
        await assert.rejects(env.data.saveRecord(record()));
        assert.equal(env.files.get(env.storeKey), contents);
    }
});

test('snapshot and queued inputs are copies across the native bridge', async () => {
    const env = runtime(); await env.data.saveRecord(record());
    const snapshot = env.data.snapshot(); snapshot.records[0].doseMG = 100;
    assert.equal(env.data.snapshot().records[0].doseMG, 5);
    const source = record('captured'); const saving = env.data.saveRecord(source); source.doseMG = 999;
    await saving; assert.equal(env.data.snapshot().records.find(r => r.id === 'captured').doseMG, 5);
});

test('missing native component fails visibly without writing legacy JSON', async () => {
    const env = runtime(); delete env.context.HRTTrackerWinRT_Native;
    await assert.rejects(env.data.load(), /组件未加载/);
    await assert.rejects(env.data.saveRecord(record()), /组件未加载/);
    assert.equal(env.files.size, 0);
});

test('text identifiers do not collide with JavaScript object prototype names', async () => {
    const env = runtime();
    await env.data.saveRecord(record('__proto__'));
    await env.data.saveRecord(record('constructor'));
    assert.equal(env.data.snapshot().records.length, 2);
});

test('query commands observe queued writes, preserve ordering and do not notify subscribers', async () => {
    const env = runtime(); let notifications = 0;
    env.data.subscribe(() => notifications++);
    const first = env.data.saveRecord({ ...record('early'), timeH: 10 });
    const second = env.data.saveRecord({ ...record('late'), timeH: 20 });
    const range = env.data.getEventsByTimeRange(10, 20);
    await Promise.all([first, second]);
    assert.deepEqual(Array.from(await range, item => item.id), ['early', 'late']);
    assert.deepEqual(Array.from(await env.data.getRecentEvents(1), item => item.id), ['late']);
    assert.deepEqual(Array.from(await env.data.getEventsAfter(20), item => item.id), ['late']);
    await env.data.savePlan(plan()); await env.data.setPlanEnabled('plan-1', false);
    assert.equal((await env.data.getEnabledPlans()).length, 0);
    assert.equal((await env.data.getPlanById('plan-1')).isEnabled, false);
    assert.equal(await env.data.getPlanById('missing'), null);
    assert.equal(notifications, 4);
    await env.data.deleteAllRecords(); assert.equal(env.data.snapshot().plans.length, 1);
    await env.data.deleteAllPlans(); assert.equal(env.data.snapshot().plans.length, 0);
});

test('validate medication routes, dosage, patch mode, sublingual and antiandrogen metadata', () => {
    const { data } = runtime();
    for (const item of [ { ...record(), doseMG: 0 }, { ...record(), doseMG: Infinity }, { ...record(), route: 'GEL', ester: 'EV' }, { ...record(), timeH: NaN } ]) {
        assert.throws(() => data.validateRecord(item));
    }
    data.validateRecord({ ...record(), route: 'PATCH_REMOVE', ester: 'E2', doseMG: 0 });
    data.validateRecord({ ...record(), route: 'PATCH_APPLY', ester: 'E2', doseMG: 0, extras: { RELEASE_RATE_UG_PER_DAY: 100 } });
    assert.throws(() => data.validateRecord({ ...record(), route: 'PATCH_APPLY', ester: 'E2', doseMG: 0, extras: { RELEASE_RATE_UG_PER_DAY: -1 } }));
    for (const [route, key, value] of [['SUBLINGUAL', 'SUBLINGUAL_TIER', 2], ['ANTIANDROGEN', 'ANTI_ANDROGEN_TYPE', 3]]) {
        data.validateRecord({ ...record(), route, ester: 'E2', extras: { [key]: value } });
        assert.throws(() => data.validateRecord({ ...record(), route, ester: 'E2', extras: { [key]: 4 } }));
    }
});

test('weekly/custom schedules require valid days, integer interval, and unique valid times', () => {
    const { data } = runtime();
    data.validatePlan(plan());
    data.validatePlan({ ...plan(), scheduleType: 'WEEKLY', daysOfWeek: [1, 7] });
    data.validatePlan({ ...plan(), scheduleType: 'CUSTOM', intervalDays: 3 });
    for (const changes of [{ name: ' ' }, { timeOfDay: [] }, { timeOfDay: ['25:00'] }, { timeOfDay: ['08:00', '08:00'] }, { scheduleType: 'WEEKLY', daysOfWeek: [] }, { intervalDays: 1.5 }]) {
        assert.throws(() => data.validatePlan({ ...plan(), ...changes }));
    }
});

test('records created from a plan are independent and use the actual selected time', async () => {
    const { data } = runtime(); const source = plan();
    await data.savePlan(source); await data.setPlanEnabled(source.id, false);
    assert.equal(data.snapshot().plans[0].isEnabled, false);
    const date = new Date(2026, 5, 1, 21, 15);
    const entry = data.recordFromPlan(source, date);
    assert.match(entry.id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
    assert.notEqual(entry.id, source.id); assert.equal(entry.timeH, date.getTime() / 3600000);
    entry.doseMG = 2; await data.saveRecord(entry);
    assert.equal(data.snapshot().plans[0].doseMG, 5);
});

test('12/24 hour preference formats midnight, noon and system time consistently', () => {
    const env = runtime(), values = env.context.Windows.Storage.ApplicationData.current.localSettings.values;
    const midnight = new Date(2026, 0, 1, 0, 5), noon = new Date(2026, 0, 1, 12, 30);
    assert.equal(env.data.formatTime(midnight), '00:05');
    values.timeFormat = '12'; assert.equal(env.data.formatTime(midnight), '上午 12:05'); assert.equal(env.data.formatTime(noon), '下午 12:30');
    values.timeFormat = '24'; assert.equal(env.data.formatTime(noon), '12:30');
});
