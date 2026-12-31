const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, Element } = require('./runtime.cjs');

function setup(implementation) {
    const env = runtime();
    if (implementation) env.context.HRTTrackerWinRT_Native = { CalendarProbe: implementation };
    env.read('js/native-probe.js');
    const root = new Element('div');
    for (const [tag, id] of [['input', 'native-probe-year'], ['button', 'native-probe-check'], ['p', 'native-probe-status']]) {
        const el = new Element(tag); el.id = id; root.appendChild(el);
    }
    env.context.HRT.NativeProbe.init(root);
    return { root, year: root.children[0], button: root.children[1], status: root.children[2] };
}

test('probe invokes projected camelCase native methods and shows their result', () => {
    const calls = [];
    function NativeFixture() {
        this.isLeapYear = year => { calls.push(year); return new Map([[1900, false], [2000, true], [2024, true], [2100, false], [2028, true]]).get(year); };
        this.getImplementationName = () => 'C++ test fixture';
    }
    const ui = setup(NativeFixture);
    assert.deepEqual(calls, [1900, 2000, 2024, 2100]);
    assert.match(ui.status.textContent, /4 项闰年自检通过/);
    ui.year.value = '2028'; ui.button.dispatch('click');
    assert.equal(calls.at(-1), 2028); assert.match(ui.status.textContent, /2028 年是闰年/);
    ui.year.value = '1900'; ui.button.dispatch('click'); assert.match(ui.status.textContent, /1900 年不是闰年/);
});

test('invalid years do not cross the native boundary', () => {
    let count = 0;
    const ui = setup(function () {
        this.isLeapYear = year => { count++; return year === 2000 || year === 2024; };
        this.getImplementationName = () => 'fixture';
    });
    for (const input of ['', '0', '-1', '2024.5', '10000', '2e3', 'abc']) {
        ui.year.value = input; ui.button.dispatch('click'); assert.equal(ui.year.attributes['aria-invalid'], 'true');
    }
    assert.equal(count, 4);
});

test('missing component and incorrect self-test fail visibly without a JS fallback', () => {
    const absent = setup(); assert.equal(absent.button.disabled, true); assert.match(absent.status.textContent, /尚未加载/);
    const incorrect = setup(function () { this.isLeapYear = () => true; });
    assert.equal(incorrect.button.disabled, true); assert.match(incorrect.status.textContent, /自检失败/);
});
