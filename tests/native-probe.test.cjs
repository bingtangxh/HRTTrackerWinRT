const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, Element, flush } = require('./runtime.cjs');

function setup(implementation) {
    const env = runtime();
    env.context.HRTTrackerWinRT_Native = { SqliteProbe: implementation };
    env.read('js/native-probe.js');
    const root = new Element('div');
    for (const [tag, id] of [['button', 'sqlite-probe-check'], ['p', 'sqlite-probe-status']]) {
        const el = new Element(tag); el.id = id; root.appendChild(el);
    }
    env.context.HRT.NativeProbe.init(root);
    return { root, button: root.children[0], status: root.children[1] };
}

test('settings initializes SQLite verification without activating a calendar probe', async () => {
    let calls = 0;
    const ui = setup(function () { this.runAsync = async () => { calls++; return JSON.stringify({ passed: true, version: '3.test', previousCount: 0, currentCount: 1, integrity: 'ok', sample: '中文' }); }; });
    assert.equal(calls, 0); assert.match(ui.status.textContent, /尚未验证/);
    ui.button.dispatch('click'); assert.equal(ui.button.disabled, true); await flush();
    assert.equal(calls, 1); assert.equal(ui.button.disabled, false); assert.match(ui.status.textContent, /验证通过/);
    assert.match(ui.status.textContent, /中文/);
});

test('SQLite self-test failure is shown and allows retry', async () => {
    const ui = setup(function () { this.runAsync = async () => JSON.stringify({ passed: false, phase: 'rollback', error: 'test failure' }); });
    ui.button.dispatch('click'); await flush();
    assert.match(ui.status.textContent, /rollback.*test failure/); assert.equal(ui.button.disabled, false);
});

test('SQLite activation errors are visible without requiring calendar controls', async () => {
    const ui = setup(); ui.button.dispatch('click'); await flush();
    assert.match(ui.status.textContent, /SQLite 验证失败/); assert.equal(ui.button.disabled, false);
});
