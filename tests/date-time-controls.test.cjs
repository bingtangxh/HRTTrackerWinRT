const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, Element } = require('./runtime.cjs');

test('desktop keeps the supplied WinJS controls', () => {
    const env = runtime(); env.read('js/date-time-controls.js');
    const ui = env.context.HRT.DateTimeControls, date = new Date(2026, 7, 1, 15, 35);
    const dp = ui.datePicker(new Element('div'), date), tp = ui.timePicker(new Element('div'), date, '12HourClock');
    assert.ok(dp instanceof env.context.WinJS.UI.DatePicker); assert.ok(tp instanceof env.context.WinJS.UI.TimePicker);
    assert.equal(tp.current, date); assert.equal(tp.clock, '12HourClock');
});

test('Phone detached date setup preserves the year range, leap days and month-end clamping', () => {
    const env = runtime({}, { phone: true }); env.read('js/date-time-controls.js');
    const host = new Element('div'); env.context.document.body.appendChild(host);
    const picker = env.context.HRT.DateTimeControls.datePicker(host, new Date(2024, 1, 29));
    const [year, month, day] = host.children;
    assert.equal(picker.current.getDate(), 29);
    assert.equal(year.children[0].value, '1900');
    assert.equal(year.children.at(-1).value, String(new Date().getFullYear() + 100));
    year.value = '2025'; year.dispatch('change'); assert.equal(picker.current.getDate(), 28);
    month.value = '3'; month.dispatch('change'); day.value = '31';
    month.value = '4'; month.dispatch('change'); assert.equal(picker.current.getDate(), 30);
    picker.current = new Date(1888, 5, 12);
    assert.equal(picker.current.getFullYear(), 1888); assert.equal(picker.current.getMonth(), 5); assert.equal(picker.current.getDate(), 12);
});

test('phone time changes clock without changing selected time, including midnight and noon', () => {
    const env = runtime({}, { phone: true }); env.read('js/date-time-controls.js');
    for (const hour of [0, 11, 12, 23]) {
        const host = new Element('div');
        const picker = env.context.HRT.DateTimeControls.timePicker(host, new Date(2000, 0, 1, hour, 59), '24HourClock');
        picker.clock = '12HourClock';
        assert.equal(picker.current.getHours(), hour); assert.equal(picker.current.getMinutes(), 59);
        assert.equal(host.children[1].hidden, false);
        picker.clock = '24HourClock'; assert.equal(picker.current.getHours(), hour); assert.equal(host.children[1].hidden, true);
    }
});

test('phone time textbox rejects malformed and out-of-range input with an inline error', () => {
    const env = runtime({}, { phone: true }); env.read('js/date-time-controls.js');
    const host = new Element('div');
    const picker = env.context.HRT.DateTimeControls.timePicker(host, new Date(2000, 0, 1, 10, 15), '24HourClock');
    const input = host.children[0], error = host.children[2];
    assert.equal(input.type, 'text'); assert.equal(host.all(e => e.tagName === 'select').length, 1); assert.equal(host.children[1].hidden, true);
    for (const value of ['', '24:00', '23:60', '12:3', '9', '12:30:00', '-1:00', 'abc', '10.30']) {
        input.value = value; input.dispatch('blur');
        assert.equal(picker.validate(), false, value); assert.equal(input.attributes['aria-invalid'], 'true');
        assert.match(error.textContent, /格式有误/); assert.throws(() => picker.current, /检查用药时间/);
    }
    input.value = '9:05'; input.dispatch('input');
    assert.equal(picker.validate(), true); assert.equal(picker.current.getHours(), 9); assert.equal(picker.current.getMinutes(), 5);
    assert.equal(input.attributes['aria-invalid'], 'false');
});

test('12-hour text input uses an AM/PM dropdown and rejects hours outside 1–12', () => {
    const env = runtime({}, { phone: true }); env.read('js/date-time-controls.js');
    const host = new Element('div');
    const picker = env.context.HRT.DateTimeControls.timePicker(host, new Date(2000, 0, 1, 0, 5), '12HourClock');
    const input = host.children[0], period = host.children[1];
    assert.equal(input.value, '12:05'); assert.equal(period.value, 'am'); assert.equal(period.tagName, 'select');
    period.value = 'pm'; period.dispatch('change');
    assert.equal(picker.current.getHours(), 12); assert.equal(host.all(e => e.type === 'radio').length, 0);
    for (const text of ['00:05', '13:00', '24:00', '12:60']) { input.value = text; assert.equal(picker.validate(), false); }
    input.value = '11:59'; assert.equal(picker.current.getHours(), 23);
    picker.clock = '24HourClock'; assert.equal(input.value, '23:59');
});

test('invalid text survives settings changes and is never normalized into another time', () => {
    const env = runtime({}, { phone: true }); env.read('js/date-time-controls.js');
    const host = new Element('div');
    const picker = env.context.HRT.DateTimeControls.timePicker(host, new Date(2000, 0, 1, 10, 15), '24HourClock');
    host.children[0].value = '25:80'; picker.clock = '12HourClock';
    assert.equal(host.children[0].value, '25:80'); assert.equal(picker.validate(), false);
    picker.clock = '24HourClock'; assert.equal(host.children[0].value, '25:80'); assert.equal(picker.validate(), false);
});
