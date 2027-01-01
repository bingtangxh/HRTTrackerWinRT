const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { runtime, plan, record, flush, Element } = require('./runtime.cjs');
const now = new Date(2026, 11, 31, 12).getTime();
const step = 900000, day = 86400000;

function environment(phone = true) {
    const env = runtime();
    env.context.Date = class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } };
    env.context.document.body = { className: phone ? 'phone' : '' };
    const tiles = [], toasts = [], updates = [], registrations = [];
    let access = 2, allowNotifications = false;
    const calls = { tileUpdate: 0, tileClear: 0, toastAdd: 0, toastRemove: 0, tileSchedule: 0, accessRequests: 0 };
    env.context.clearTimeout = clearTimeout;
    function notification(xml, at) { this.content = xml; this.deliveryTime = at; }
    // Explicit 8.1 projection: ID is writable, expirationTime is not available.
    function scheduledToast(xml, at) { this.content = xml; this.deliveryTime = at; this.id = ''; Object.seal(this); }
    const updater = {
        update(n) { calls.tileUpdate++; updates.push(n); }, clear() { calls.tileClear++; updates.length = 0; }, enableNotificationQueue() {},
        getScheduledTileNotifications() { calls.tileSchedule++; throw Error('Tile scheduling is forbidden'); },
        removeFromSchedule() { calls.tileSchedule++; throw Error('Tile scheduling is forbidden'); },
        addToSchedule() { calls.tileSchedule++; throw Error('Tile scheduling is forbidden'); }
    };
    const notifier = {
        setting: 0, getScheduledToastNotifications() { return toasts.slice(); },
        removeFromSchedule(n) { calls.toastRemove++; toasts.splice(toasts.indexOf(n), 1); }, addToSchedule(n) { calls.toastAdd++; toasts.push(n); }
    };
    env.context.Windows.Data = { Xml: { Dom: { XmlDocument: function () { this.loadXml = value => { this.text = value; }; this.getXml = () => this.text; } } } };
    const api = {
        TileUpdateManager: { createTileUpdaterForApplication: () => updater }, ToastNotificationManager: { createToastNotifier: () => notifier },
        TileNotification: notification, ScheduledTileNotification: notification, ScheduledToastNotification: scheduledToast, NotificationSetting: { enabled: 0 }
    };
    env.context.Windows.UI = { WebUI: { WebUIApplication: { addEventListener() {} } } };
    Object.defineProperty(env.context.Windows.UI, 'Notifications', { get() { assert.ok(allowNotifications, 'Foreground accessed notification APIs'); return api; } });
    const bg = env.context.Windows.ApplicationModel = { Background: {
        BackgroundExecutionManager: { getAccessStatus: () => access, requestAccessAsync: () => { calls.accessRequests++; return Promise.resolve(access); } },
        BackgroundTaskRegistration: { allTasks: { first() {
            let i = 0;
            return { get hasCurrent() { return i < registrations.length; }, get current() { return { value: registrations[i] }; }, moveNext() { i++; } };
        } } },
        TimeTrigger: function (minutes, once) { this.minutes = minutes; this.once = once; },
        BackgroundTaskBuilder: function () {
            this.setTrigger = trigger => { this.trigger = trigger; };
            this.register = () => { const task = { ...this, unregister() { registrations.splice(registrations.indexOf(task), 1); } }; registrations.push(task); return task; };
        }
    } };
    env.read('js/pk.js'); env.read('js/forecast.js'); env.read('js/home.js');
    Object.defineProperty(env.context, 'HRT', { value: env.context.HRT, writable: false, configurable: false });
    env.read('js/tile-core.js'); env.read('js/tile-service.js'); env.read('js/tile-notifications.js');
    const requests = [];
    env.context.HRT.PK.simulate = request => { requests.push(request); return Promise.resolve({ timeH: Array.from({ length: 673 }, (_, i) => request.startTimeH + i / 4), concPGmL: Array(673).fill(123.45) }); };
    async function background(cancel = false) {
        allowNotifications = true;
        let closed = 0;
        const context = { Windows: env.context.Windows, HRT: env.context.HRT, Date: env.context.Date, JSON, importScripts() {}, close() { closed++; } };
        let onCancel;
        context.Windows.UI.WebUI.WebUIBackgroundTaskInstance = { current: { addEventListener(name, handler) { onCancel = handler; } } };
        try {
            vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../HRTTrackerWinRT/HRTTrackerWinRT.Shared/js/tile-background.js'), 'utf8'), context);
            if (cancel) onCancel();
            await flush(); assert.equal(closed, 1);
        } finally { allowNotifications = false; }
    }
    return Object.assign(env, { core: env.context.HRT.TileCore, service: env.context.HRT.Tiles, values: env.context.Windows.Storage.ApplicationData.current.localSettings.values,
        tiles, toasts, updates, registrations, requests, bg, calls, background, setAccess(n) { access = n; } });
}
function sourcePlan(id, times = ['13:00']) { return { ...plan(id), route: 'ORAL', ester: 'E2', doseMG: 2, extras: {}, timeOfDay: times, createdAt: now - 2 * day }; }
function sourceRecord(id, at = now - 3600000) { return { ...record(id), route: 'ORAL', ester: 'E2', doseMG: 2, extras: {}, timeH: at / 3600000 }; }

function settingsElement() {
    const root = new Element('div');
    for (const id of ['live-tile-enabled', 'medication-toasts-enabled']) {
        const label = root.appendChild(new Element('label'));
        const input = label.appendChild(new Element('input')); input.id = id;
    }
    for (const id of ['tile-status', 'tile-background-status', 'tile-refresh']) {
        const child = root.appendChild(new Element('p')); child.id = id;
    }
    return root;
}

test('startup requests missing registration automatically, and desktop uses system notification controls', async () => {
    for (const phone of [false, true]) {
        const env = environment(phone);
        env.values.liveTileEnabled = false; env.values.medicationToastsEnabled = false;
        env.service.start(); await env.service.flush();
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(env.calls.accessRequests, 1); assert.equal(env.registrations.length, 1);
        assert.equal(env.values.liveTileEnabled, !phone); assert.equal(env.values.medicationToastsEnabled, !phone);
        const root = settingsElement(), stop = env.service.initSettings(root);
        assert.equal(!!root.querySelector('#live-tile-enabled'), phone);
        assert.equal(!!root.querySelector('#medication-toasts-enabled'), phone);
        assert.match(root.querySelector('#tile-background-status').textContent, /尚无后台任务运行记录/);
        stop();
        await env.service.registerBackground(); assert.equal(env.calls.accessRequests, 1);
    }
});

test('settings shows persisted worker trigger time and outcome, including missing snapshot failure', async () => {
    const env = environment();
    await env.background();
    const root = settingsElement(), stop = env.service.initSettings(root);
    assert.match(root.querySelector('#tile-background-status').textContent, /上次后台任务触发时间：.+状态：失败：Not found/);
    stop();
    env.values.tileBackgroundRunStatus = 'success'; env.values.tileBackgroundError = ''; env.values.tileBackgroundToastBlocked = true;
    const dispose = env.service.initSettings(root);
    assert.match(root.querySelector('#tile-background-status').textContent, /成功（用药通知已被系统阻止）/);
    dispose();
});

test('reminder occurrences include antiandrogens, retain custom anchor, and match records one-to-one', () => {
    const env = environment();
    const anti = { ...sourcePlan('anti'), route: 'ANTIANDROGEN', extras: { ANTI_ANDROGEN_TYPE: 3 } };
    const otherAnti = { ...sourceRecord('other', now), route: 'ANTIANDROGEN', extras: { ANTI_ANDROGEN_TYPE: 0 } };
    const p = sourcePlan('p', ['11:30', '12:30']);
    const list = env.core.schedule({ plans: [p, anti, { ...p, id: 'off', isEnabled: false }], records: [sourceRecord('r', now), otherAnti] }, now, now + day, env.data.describe);
    const today = list.filter(item => new Date(item.at).getDate() === 31);
    assert.equal(today.filter(item => item.matched).length, 1);
    assert.equal(today.find(item => item.id.startsWith('anti/')).matched, false);
    assert.ok(list.every(item => !item.id.startsWith('off/')));
    const custom = { ...sourcePlan('custom'), scheduleType: 'CUSTOM', intervalDays: 3, createdAt: now - 2 * day };
    const upcoming = env.core.schedule({ plans: [custom], records: [] }, now, now + 5 * day, env.data.describe).filter(item => item.at > now);
    assert.equal(upcoming.length, 2);
    assert.equal(new Date(upcoming[0].at).getDate(), 1);
    assert.equal(new Date(upcoming[1].at).getDate(), 4);
});

test('tile selection rejects expired, stale revision, backwards clock and zone changes; XML escapes user text', () => {
    const env = environment();
    const cache = { version: 1, revision: 'v', generatedAt: now, validUntil: now + day, offset: new Date(now).getTimezoneOffset(), clock: '24HourClock', values: Array(97).fill(120),
        occurrences: [{ at: now - 1000, name: '<到期&>', matched: false }, { at: now + 3600000, name: '下次<>', description: '2mg', matched: false }] };
    const model = env.core.select(cache, now + step + 1, 'v');
    assert.equal(model.sampledAt, now + step); assert.equal(model.overdue.length, 1);
    const xml = env.core.tileXml(model, true);
    assert.match(xml, /下次&lt;&gt;/); assert.doesNotMatch(xml, /<到期|150x150|2mg|pg\/mL|到时未记录/); assert.match(xml, /TileSquare310x310TextList03/);
    const phoneXml = env.core.tileXml(model, false);
    assert.match(phoneXml, /TileWide310x150Text09/); assert.doesNotMatch(phoneXml, /TileSquare/);
    for (const [value, revision] of [[now - 1, 'v'], [now + day, 'v'], [now, 'old']]) assert.equal(env.core.select(cache, value, revision), null);
    assert.equal(env.core.select({ ...cache, offset: cache.offset + 60 }, now, 'v'), null);
});

test('foreground builds snapshots without any notification APIs; each worker run updates only one tile', async () => {
    const env = environment();
    await env.data.saveRecord(sourceRecord('r')); await env.data.saveRecord(sourceRecord('future', now + day));
    await env.data.savePlan(sourcePlan('p'));
    env.service.start();
    assert.equal(env.files.has('tile-snapshot.json'), false, 'Startup must not wait for snapshot work');
    await env.service.flush();
    const cache = JSON.parse(env.files.get('tile-snapshot.json'));
    assert.equal(cache.values.length, 673); assert.equal(cache.validUntil, now + day);
    assert.equal(env.requests.length, 1); assert.equal(env.requests[0].events.length, 1);
    assert.equal(env.requests[0].events[0].id, 'r'); assert.equal(env.requests[0].numberOfSteps, 673);
    assert.equal(env.toasts.length, 0); assert.equal(env.tiles.length, 0); assert.equal(env.updates.length, 0);
    env.service.refresh(false); await env.service.flush(); assert.equal(env.requests.length, 1);
    await env.background(); assert.equal(env.calls.tileUpdate, 1); assert.equal(env.calls.tileSchedule, 0);
    env.values.medicationToastsEnabled = true; env.service.refresh(true); await env.service.flush();
    assert.equal(env.toasts.length, 0); await env.background();
    assert.equal(env.toasts.length, 1); assert.match(env.toasts[0].content.text, /用药时间到了/);
    await env.service.registerBackground(false);
    assert.equal(env.registrations[0].trigger.minutes, 15); assert.equal(env.registrations[0].trigger.once, false);
    assert.equal(JSON.parse(env.files.get(env.storeKey)).records.length, 2);
});

test('background diffs reminders, preserves unchanged entries after weight edits, and cancels matched or disabled plans', async () => {
    const env = environment(); env.values.medicationToastsEnabled = true;
    await env.data.savePlan(sourcePlan('p', ['12:30'])); await env.data.saveRecord(sourceRecord('past'));
    env.service.start(); await env.service.flush(); await env.background();
    assert.equal(env.toasts.length, 7); const initial = env.toasts.slice();
    env.values.bodyWeightKg = 60; env.service.refresh(true); await env.service.flush(); await env.background();
    assert.deepEqual(env.toasts, initial); assert.equal(env.calls.toastAdd, 7); assert.equal(env.calls.toastRemove, 0);
    const revision = env.values.tileRevision;
    await env.data.saveRecord(sourceRecord('done', now));
    assert.equal(env.toasts.length, 7, 'Save must finish before any background work');
    await env.service.flush(); await env.background();
    assert.notEqual(env.values.tileRevision, revision); assert.equal(env.toasts.length, 6);
    await env.data.setPlanEnabled('p', false); await env.service.flush(); await env.background(); assert.equal(env.toasts.length, 0);
    assert.equal(env.calls.tileSchedule, 0);
});

test('late native results cannot republish after a record edit or disabling both features', async () => {
    const env = environment(); await env.data.saveRecord(sourceRecord('r'));
    let resolve;
    env.context.HRT.PK.simulate = () => new Promise(done => { resolve = done; });
    env.service.start(); const initial = env.service.flush(); await flush();
    env.values.liveTileEnabled = false; env.values.medicationToastsEnabled = false;
    env.service.refresh(true);
    resolve({ concPGmL: Array(673).fill(100) }); await initial; await env.service.flush();
    assert.equal(env.tiles.length, 0); assert.equal(env.updates.length, 0); assert.equal(env.toasts.length, 0);
});

test('denied background access is handled and repeat registration does not duplicate tasks', async () => {
    const env = environment();
    await env.service.registerBackground(true); await env.service.registerBackground(true); assert.equal(env.registrations.length, 1);
    assert.equal(env.calls.accessRequests, 1);
    env.setAccess(3); await env.service.registerBackground(true); assert.equal(env.registrations.length, 0);
});

test('worker clears stale, expired and missing snapshots without PK or tile schedule operations', async () => {
    const env = environment(); await env.data.saveRecord(sourceRecord('r')); env.service.start(); await env.service.flush();
    await env.background(); assert.equal(env.updates.length, 1); assert.equal(env.values.tileBackgroundLastRun, now);
    assert.equal(env.values.tileBackgroundRunStatus, 'success');
    env.values.tileRevision = 'newer'; await env.background(); assert.equal(env.updates.length, 0);
    assert.equal(env.values.tileBackgroundRunStatus, 'stale');
    const cache = JSON.parse(env.files.get('tile-snapshot.json')); cache.revision = 'newer'; cache.validUntil = now;
    env.files.set('tile-snapshot.json', JSON.stringify(cache)); await env.background(); assert.equal(env.updates.length, 0);
    env.files.delete('tile-snapshot.json'); await env.background(); assert.match(env.values.tileBackgroundError, /Not found/);
    assert.equal(env.values.tileBackgroundRunStatus, 'failed'); assert.equal(env.values.tileBackgroundLastRun, now);
    await env.background(true); assert.equal(env.values.tileBackgroundRunStatus, 'canceled');
    assert.equal(env.requests.length, 1); assert.equal(env.calls.tileSchedule, 0);
});

test('bursty saves coalesce snapshot work and plan-only changes reuse the native concentration series', async () => {
    const env = environment(); await env.data.saveRecord(sourceRecord('r')); env.service.start(); await env.service.flush();
    assert.equal(env.requests.length, 1);
    for (let i = 0; i < 20; i++) await env.data.savePlan(sourcePlan('p' + i));
    assert.equal(env.requests.length, 1, 'Data save must not enter snapshot work synchronously');
    await env.service.flush(); assert.equal(env.requests.length, 1, 'Changing plans must not recompute actual-only PK');
    assert.equal(env.calls.tileUpdate, 0); assert.equal(env.calls.toastAdd, 0);
    env.fault.write = true; env.service.refresh(true); await env.service.flush();
    assert.notEqual(JSON.parse(env.files.get('tile-snapshot.json')).revision, env.values.tileRevision);
    assert.equal(env.calls.tileClear, 0);
});
