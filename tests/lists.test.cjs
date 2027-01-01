const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, plan, record, flush, Element } = require('./runtime.cjs');

function listElement() {
    const root = new Element('div');
    for (const cls of ['list-status', 'medication-list']) { const child = new Element('div'); child.className = cls; root.appendChild(child); }
    return root;
}

test('record list sorts newest first, navigates to edit, confirms deletion and unsubscribes', async () => {
    const env = runtime(); await env.data.saveRecord(record()); await env.data.saveRecord({ ...record('recent'), timeH: 500000 });
    env.read('js/medication-ui.js');
    let command = 'cancel';
    env.context.Windows.UI = { Popups: {
        UICommand: function (label, callback, id) { this.id = id; },
        MessageDialog: function () { this.commands = { append() {} }; this.showAsync = () => Promise.resolve({ id: command }); }
    } };
    const el = listElement(); const stop = env.context.HRT.MedicationUI.initList(el, 'record'); await flush();
    const cards = () => el.all(e => e.tagName === 'article');
    cards()[0].all(e => e.tagName === 'button' && e.textContent === '编辑')[0].dispatch('click');
    assert.equal(env.context.WinJS.Navigation.last.options.id, 'recent');
    cards()[0].all(e => e.tagName === 'button' && e.textContent === '删除')[0].dispatch('click'); await flush();
    assert.equal(env.data.snapshot().records.length, 2);
    command = 'delete'; cards()[0].all(e => e.tagName === 'button' && e.textContent === '删除')[0].dispatch('click'); await flush();
    assert.equal(env.data.snapshot().records.length, 1); assert.equal(cards().length, 1);
    stop(); await env.data.saveRecord(record('after-stop')); assert.equal(cards().length, 1);
});

test('plan list toggle controls availability for adding a record', async () => {
    const env = runtime(); await env.data.savePlan(plan()); env.read('js/medication-ui.js');
    const el = listElement(); const stop = env.context.HRT.MedicationUI.initList(el, 'plan'); await flush();
    const buttons = text => el.all(e => e.tagName === 'button' && e.textContent === text);
    assert.equal(buttons('按此方案添加记录').length, 1);
    buttons('停用')[0].dispatch('click'); await flush();
    assert.equal(buttons('按此方案添加记录').length, 0);
    buttons('启用')[0].dispatch('click'); await flush(); buttons('按此方案添加记录')[0].dispatch('click');
    assert.equal(env.context.WinJS.Navigation.last.options.planId, 'plan-1'); stop();
});

test('desktop entry buttons and phone Pivot retain the correct navigation state', () => {
    const env = runtime(); env.read('js/medication-ui.js'); env.read('js/home.js'); env.read('pages/hub/hub.js');
    let refreshes = 0; env.context.HRT.Home.refresh = () => { refreshes++; };
    for (const phone of [false, true]) {
        const el = new Element('div');
        for (const id of ['add-record-manually', 'add-record-from-plan', 'add-medication-plan', 'refresh-home']) {
            const button = new Element('button'); button.id = id; el.appendChild(button);
        }
        const bar = new Element('div'); bar.id = phone ? 'hub-appbar' : 'appBar';
        let commands;
        bar.winControl = { hide() {}, show() {}, showOnlyCommands(ids) { commands = Array.from(ids); } }; el.appendChild(bar);
        if (phone) {
            const copyright = new Element('button'); copyright.id = 'show-copyright'; bar.appendChild(copyright);
            const pivot = new Element('div'); pivot.className = 'hub'; pivot.winControl = { element: pivot, selectedIndex: 0, addEventListener: pivot.addEventListener.bind(pivot), removeEventListener: pivot.removeEventListener.bind(pivot) }; el.appendChild(pivot);
            env.context.WinJS.Navigation.state = { pivotIndex: 2 };
        } else {
            const hint = new Element('div'); hint.id = 'bar-to-show-appbar'; el.appendChild(hint);
        }
        const page = Object.create(env.pages['/pages/hub/hub.html']); page.ready(el);
        page.navigationComplete();
        if (phone) assert.deepEqual(commands, ['add-medication-plan']);
        el.querySelector('#add-record-manually').dispatch('click'); assert.equal(env.context.WinJS.Navigation.last.options.kind, 'record');
        el.querySelector('#add-record-from-plan').dispatch('click'); assert.equal(env.context.WinJS.Navigation.last.options.fromPlan, true);
        el.querySelector('#add-medication-plan').dispatch('click'); assert.equal(env.context.WinJS.Navigation.last.options.kind, 'plan');
        el.querySelector('#refresh-home').dispatch('click');
        page.unload();
    }
    assert.equal(refreshes, 2);
});
