const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('./runtime.cjs');

test('PK wrapper captures requests and calls the projected async component', async () => {
    const env = runtime(); const calls = [];
    env.context.HRTTrackerWinRT_Native.Pharmacokinetics = function () {
        this.simulateAsync = json => { calls.push(JSON.parse(json)); return Promise.resolve(JSON.stringify({ ok: true, data: { timeH: [0, 1], concPGmL: [0, 10], auc: 5 } })); };
    };
    env.read('js/pk.js');
    const request = { events: [], bodyWeightKG: 55 };
    const task = env.context.HRT.PK.simulate(request); request.bodyWeightKG = 100;
    const result = await task;
    assert.equal(calls[0].bodyWeightKG, 55); assert.equal(result.auc, 5);
});

test('PK failures reject visibly without a JavaScript model fallback', async () => {
    const env = runtime(); env.read('js/pk.js');
    await assert.rejects(env.context.HRT.PK.simulate({}), /组件未加载/);
    env.context.HRTTrackerWinRT_Native.Pharmacokinetics = function () { this.simulateAsync = () => Promise.resolve('{"ok":false,"error":"invalid weight"}'); };
    await assert.rejects(env.context.HRT.PK.simulate({}), /invalid weight/);
    const cyclic = {}; cyclic.self = cyclic;
    await assert.rejects(env.context.HRT.PK.simulate(cyclic), /circular/i);
});

test('concentration interpolation matches Android endpoint and empty-series semantics', () => {
    const env = runtime(); env.read('js/pk.js'); const concentration = env.context.HRT.PK.concentration;
    const result = { timeH: [0, 1, 2], concPGmL: [0, 10, 4] };
    assert.equal(concentration(result, -1), 0); assert.equal(concentration(result, 3), 4);
    assert.equal(concentration(result, 1), 10); assert.equal(concentration(result, 1.5), 7);
    assert.equal(concentration({ timeH: [], concPGmL: [] }, 1), null);
    assert.equal(concentration({ timeH: [0], concPGmL: [] }, 1), null);
    assert.equal(concentration(result, NaN), null);
});
