const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, plan, record, flush, Element } = require('./runtime.cjs');
async function editor(options = {}, seed = [], runtimeOptions = {}) {
    const env = runtime({}, runtimeOptions);
    for (const item of seed) await (item.name ? env.data.savePlan(item) : env.data.saveRecord(item));
    env.read('js/medication-ui.js'); env.read('js/date-time-controls.js'); env.read('pages/editor/editor.js');
    const element = env.editorElement(); const page = Object.create(env.pages['/pages/editor/editor.html']);
    await page.ready(element, options);
    page.navigationComplete();
    const field = label => { const row = element.all(e => (e.className || '').split(' ').includes('editor-field')).find(e => e.children[0].textContent === label); return row?.children[1] || row?.children[0].children[0]; };
    const click = text => element.all(e => e.tagName === 'button' && e.textContent === text)[0].dispatch('click');
    const submit = () => element.querySelector('form').dispatch('submit');
    return { ...env, element, page, field, click, submit };
}

test('record editor rejects an empty dose, handles submit once and saves time', async () => {
    const env = await editor(); env.submit();
    assert.match(env.element.querySelector('.editor-status').textContent, /剂量/);
    env.field('剂量 (mg)').value = '2.5';
    env.field('用药日期').winControl.current = new Date(2026, 6, 15);
    env.field('用药时间').winControl.current = new Date(2000, 0, 1, 20, 35);
    env.submit(); env.submit(); await flush();
    const result = env.data.snapshot().records;
    assert.equal(result.length, 1); assert.equal(result[0].doseMG, 2.5);
    assert.equal(result[0].timeH, new Date(2026, 6, 15, 20, 35).getTime() / 3600000);
    assert.equal(env.context.WinJS.Navigation.backs, 1);
    env.page.unload(); assert.equal(env.navigationEvents.beforenavigate.length, 0);
});

test('Phone add/edit avoids full-history copies and connected option insertion with a large history', async () => {
    for (const edit of [false, true]) {
        const env = runtime({}, { phone: true });
        env.files.set(env.storeKey, JSON.stringify({ version: 1, records: Array.from({ length: 10000 }, (_, i) => record('r' + i)), plans: [] }));
        await env.data.load();
        env.data.snapshot = () => { throw Error('Editor must not copy the whole history'); };
        env.read('js/medication-ui.js'); env.read('js/date-time-controls.js'); env.read('pages/editor/editor.js');
        const element = env.editorElement(); env.context.document.body.appendChild(element);
        const page = Object.create(env.pages['/pages/editor/editor.html']);
        const append = Element.prototype.appendChild;
        let connectedOptions = 0;
        Element.prototype.appendChild = function (child) {
            if (child.tagName === 'option' && env.context.document.body.contains(this)) connectedOptions++;
            return append.call(this, child);
        };
        try {
            await page.ready(element, edit ? { id: 'r5000' } : {});
            assert.ok(element.querySelector('form'));
            assert.equal(connectedOptions, 0);
            assert.equal(page._timePickers.length, 1);
        } finally { page.unload(); Element.prototype.appendChild = append; }
    }
});

test('Phone editor yields before form initialization and does not build after navigation away', async () => {
    const env = runtime({}, { phone: true });
    env.read('js/medication-ui.js'); env.read('js/date-time-controls.js'); env.read('pages/editor/editor.js');
    let resume, loads = 0;
    env.context.WinJS.Promise.timeout = () => new Promise(resolve => { resume = resolve; });
    env.data.load = () => { loads++; return Promise.resolve(); };
    const element = env.editorElement(), page = Object.create(env.pages['/pages/editor/editor.html']);
    const ready = page.ready(element, {});
    assert.equal(loads, 0); assert.equal(element.querySelector('form'), null);
    page.unload(); resume(); await ready;
    assert.equal(loads, 0); assert.equal(element.querySelector('form'), null);
});

test('plan editor saves weekly multi-time schedule; disabled plans remain disabled', async () => {
    const source = { ...plan(), isEnabled: false };
    const env = await editor({ kind: 'plan', id: source.id }, [source]);
    env.field('给药周期').value = 'WEEKLY'; env.field('给药周期').dispatch('change');
    const checks = env.element.all(e => e.className === 'weekday-option');
    checks[0].children[0].checked = true; checks[4].children[0].checked = true;
    env.submit(); await flush();
    const result = env.data.snapshot().plans[0];
    assert.equal(result.scheduleType, 'WEEKLY'); assert.deepEqual(Array.from(result.daysOfWeek), [1, 5]);
    assert.deepEqual(Array.from(result.timeOfDay), ['08:00', '23:30']); assert.equal(result.isEnabled, false);
});

test('plan selection excludes disabled plans and saves an editable copy', async () => {
    const env = await editor({ fromPlan: true }, [plan(), { ...plan('disabled'), name: '停用方案', isEnabled: false }]);
    assert.equal(env.element.all(e => e.tagName === 'button' && e.textContent === '使用此方案').length, 1);
    env.click('使用此方案'); env.field('剂量 (mg)').value = '3'; env.submit(); await flush();
    assert.equal(env.data.snapshot().records[0].doseMG, 3);
    assert.equal(env.data.snapshot().plans[0].doseMG, 5);
});

test('route switch constrains esters; patch rate and removal record need no dose', async () => {
    const env = await editor(); const route = env.field('给药途径');
    route.value = 'PATCH_APPLY'; route.dispatch('change');
    assert.deepEqual(env.field('药物类型').children.map(c => c.value), ['E2']);
    env.field('贴片剂量方式').value = 'rate'; env.field('贴片剂量方式').dispatch('change');
    env.field('贴片释放速率 (µg/天)').value = '50'; env.submit(); await flush();
    assert.equal(env.data.snapshot().records[0].extras.RELEASE_RATE_UG_PER_DAY, 50);
    const removal = await editor(); removal.field('给药途径').value = 'PATCH_REMOVE'; removal.field('给药途径').dispatch('change');
    removal.submit(); await flush(); assert.equal(removal.data.snapshot().records[0].doseMG, 0);
});

test('save failure retains editor values for retry; cancellation never saves', async () => {
    const env = await editor(); env.field('剂量 (mg)').value = '6'; env.fault.write = true;
    env.submit(); await flush(); assert.equal(env.data.snapshot().records.length, 0);
    assert.equal(env.field('剂量 (mg)').value, '6'); assert.match(env.element.querySelector('.editor-status').textContent, /保存失败/);
    env.fault.write = false; env.submit(); await flush(); assert.equal(env.data.snapshot().records.length, 1);
    const cancel = await editor(); cancel.field('剂量 (mg)').value = '8'; cancel.click('取消');
    assert.equal(cancel.data.snapshot().records.length, 0);
});

test('editor waits for maintenance before returning and reports a post-save failure accurately', async () => {
    for (const fail of [false, true]) {
        const env = await editor({}, [], { phone: true });
        let finish, reject;
        env.context.HRT.Tiles = { maintain: () => new Promise((resolve, error) => { finish = resolve; reject = error; }) };
        env.field('剂量 (mg)').value = '2'; env.submit(); await flush();
        assert.equal(env.data.snapshot().records.length, 1);
        assert.equal(env.context.WinJS.Navigation.backs, 0);
        assert.equal(env.page._saving, true);
        assert.ok(env.context.document.body.querySelector('.maintenance-overlay'));
        if (fail) reject(Error('notification service unavailable')); else finish();
        await flush();
        assert.equal(env.page._saving, false);
        assert.equal(env.context.document.body.querySelector('.maintenance-overlay'), null);
        assert.equal(env.context.WinJS.Navigation.backs, fail ? 0 : 1);
        if (fail) assert.match(env.element.querySelector('.editor-status').textContent, /数据已保存.*更新失败/);
        env.page.unload();
    }
});

test('editing a record retains identity and preserves hidden model parameters', async () => {
    const source = { ...record(), extras: { CONCENTRATION_MG_ML: 10 } };
    const env = await editor({ id: source.id }, [source]);
    env.field('剂量 (mg)').value = '4'; env.submit(); await flush();
    const result = env.data.snapshot().records;
    assert.equal(result.length, 1); assert.equal(result[0].id, source.id); assert.equal(result[0].extras.CONCENTRATION_MG_ML, 10);
});

test('equivalent E2 entry converts to raw ester dose, while untouched stored dose is exact', async () => {
    const source = { ...record(), doseMG: 1.23456789123 };
    const edit = await editor({ id: source.id }, [source]); edit.submit(); await flush();
    assert.equal(edit.data.snapshot().records[0].doseMG, source.doseMG);
    const env = await editor();
    env.field('等效雌二醇剂量 (mg E2)').value = '2'; env.field('等效雌二醇剂量 (mg E2)').dispatch('input');
    env.submit(); await flush();
    assert.ok(Math.abs(env.data.snapshot().records[0].doseMG - 2 * 356.50 / 272.38) < 1e-12);
});

test('time format changes also update open editor pickers and back is blocked during save', async () => {
    const env = await editor();
    env.context.Windows.Storage.ApplicationData.current.localSettings.values.timeFormat = '12'; env.data.changed();
    assert.equal(env.field('用药时间').winControl.clock, '12HourClock');
    env.field('剂量 (mg)').value = '2'; env.submit();
    let prevented;
    env.navigationEvents.beforenavigate[0]({ detail: { setPromise: value => prevented = value } });
    assert.equal(await prevented, true); await flush();
    env.page.unload();
    assert.notEqual(env.page._disposed, true, 'custom unload must not bypass WinJS PageControl.dispose');
});

test('new plans and manual records default to oral, but editing and plan copies preserve route', async () => {
    const entry = await editor(); assert.equal(entry.field('给药途径').value, 'ORAL');
    const newPlan = await editor({ kind: 'plan' }); assert.equal(newPlan.field('给药途径').value, 'ORAL');
    const edited = await editor({ id: 'record-1' }, [record()]); assert.equal(edited.field('给药途径').value, 'INJECTION');
    const copied = await editor({ planId: 'plan-1' }, [plan()]); assert.equal(copied.field('给药途径').value, 'INJECTION');
});

test('plan drug and cycle radios remain exclusive and filter medicines when route changes', async () => {
    const env = await editor({ kind: 'plan' });
    const ester = env.field('药物类型'), cycle = env.field('给药周期');
    const choices = group => group.all(e => e.tagName === 'input' && e.type === 'radio');
    const choose = (group, value) => { const target = choices(group).find(c => c.value === value); target.checked = true; target.dispatch('change'); };
    assert.deepEqual(choices(ester).map(c => c.value), ['E2', 'EV']);
    assert.equal(cycle.parentNode.children[0].tagName, 'legend');
    assert.equal(choices(cycle).length, 3);
    choose(cycle, 'WEEKLY');
    assert.equal(choices(cycle).filter(c => c.checked).length, 1);
    assert.equal(env.element.all(e => e.tagName === 'fieldset' && e.children[0]?.textContent === '每周用药日期')[0].hidden, false);
    choose(cycle, 'CUSTOM'); assert.equal(env.field('间隔天数').parentNode.hidden, false);
    env.field('给药途径').value = 'INJECTION'; env.field('给药途径').dispatch('change');
    assert.deepEqual(choices(ester).map(c => c.value), ['E2', 'EB', 'EV', 'EC', 'EN']);
    choose(ester, 'EC');
    env.field('给药途径').value = 'GEL'; env.field('给药途径').dispatch('change');
    assert.deepEqual(choices(ester).map(c => c.value), ['E2']); assert.equal(ester.value, 'E2');
    env.field('方案名称').value = '凝胶方案'; env.field('剂量 (mg)').value = '1'; env.field('间隔天数').value = '3';
    env.submit(); await flush();
    const saved = env.data.snapshot().plans[0];
    assert.equal(saved.ester, 'E2'); assert.equal(saved.route, 'GEL'); assert.equal(saved.scheduleType, 'CUSTOM'); assert.equal(saved.intervalDays, 3);
});

test('phone without WinJS pickers builds the complete record form and saves selected local date/time', async () => {
    const env = await editor({}, [], { phone: true });
    assert.equal(env.context.WinJS.UI.DatePicker, undefined); assert.equal(env.context.WinJS.UI.TimePicker, undefined);
    assert.equal(env.element.all(e => e.tagName === 'button' && e.textContent === '重试').length, 0);
    assert.equal(env.element.all(e => e.tagName === 'button' && e.textContent === '保存').length, 1);
    assert.equal(env.element.all(e => e.tagName === 'button' && e.textContent === '取消').length, 1);
    env.field('用药日期').winControl.current = new Date(2028, 1, 29);
    const date = env.field('用药日期');
    const year = date.children[0]; year.value = '2029'; year.dispatch('change');
    assert.equal(date.winControl.current.getDate(), 28, 'leap day is clamped after changing year');
    env.field('用药时间').winControl.current = new Date(2000, 0, 1, 23, 47);
    env.field('剂量 (mg)').value = '2'; env.submit(); await flush();
    assert.equal(env.data.snapshot().records[0].timeH, new Date(2029, 1, 28, 23, 47).getTime() / 3600000);
});

test('phone plan renders time rows, enabled checkbox and actions, then saves multiple 12-hour times', async () => {
    const env = await editor({ kind: 'plan' }, [], { phone: true });
    assert.equal(env.element.all(e => e.tagName === 'button' && e.textContent === '重试').length, 0);
    assert.equal(env.field('启用此方案').checked, true);
    env.context.Windows.Storage.ApplicationData.current.localSettings.values.timeFormat = '12'; env.data.changed();
    const rows = () => env.element.all(e => e.className === 'plan-time-row');
    const first = rows()[0].children[0];
    assert.equal(first.winControl.clock, '12HourClock');
    first.children[0].value = '12:05';
    first.children[1].value = 'am'; first.children[1].dispatch('change');
    env.click('添加时间'); const second = rows()[1].children[0];
    second.children[0].value = '12:30';
    second.children[1].value = 'pm'; second.children[1].dispatch('change');
    env.field('方案名称').value = '口服方案'; env.field('剂量 (mg)').value = '2';
    env.submit(); await flush();
    assert.deepEqual(Array.from(env.data.snapshot().plans[0].timeOfDay), ['00:05', '12:30']);
    assert.equal(env.data.snapshot().plans[0].route, 'ORAL');
});

test('phone record rejects invalid time, focuses the error and saves only after correction', async () => {
    const before = new Date(); const env = await editor({}, [], { phone: true }); const after = new Date();
    const host = env.field('用药时间'), input = host.children[0];
    const minute = date => date.getHours() * 60 + date.getMinutes();
    assert.ok([minute(before), minute(after)].includes(minute(host.winControl.current)), 'prefills the current system time');
    env.field('剂量 (mg)').value = '2'; input.value = '24:15'; env.submit(); await flush();
    assert.equal(env.data.snapshot().records.length, 0); assert.equal(input.focused, true);
    assert.equal(input.attributes['aria-invalid'], 'true'); assert.match(env.element.querySelector('.editor-status').textContent, /检查标出的用药时间/);
    input.value = '21:15'; env.submit(); await flush(); assert.equal(env.data.snapshot().records.length, 1);
    assert.equal(new Date(env.data.snapshot().records[0].timeH * 3600000).getHours(), 21);
});

test('phone plan prefills current time for each new row and checks every row before saving', async () => {
    const before = new Date(); const env = await editor({ kind: 'plan' }, [], { phone: true }); const after = new Date();
    const rows = () => env.element.all(e => e.className === 'plan-time-row');
    const format = date => String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
    assert.ok([format(before), format(after)].includes(rows()[0].children[0].children[0].value));
    const beforeAdd = new Date(); env.click('添加时间'); const afterAdd = new Date();
    assert.ok([format(beforeAdd), format(afterAdd)].includes(rows()[1].children[0].children[0].value));
    env.field('方案名称').value = '测试'; env.field('剂量 (mg)').value = '2';
    const first = rows()[0].children[0].children[0], second = rows()[1].children[0].children[0];
    first.value = '09:60'; second.value = 'not a time'; env.submit(); await flush();
    assert.equal(env.data.snapshot().plans.length, 0); assert.equal(first.attributes['aria-invalid'], 'true'); assert.equal(second.attributes['aria-invalid'], 'true');
    first.value = '09:05'; second.value = '21:30'; env.submit(); await flush();
    assert.deepEqual(Array.from(env.data.snapshot().plans[0].timeOfDay), ['09:05', '21:30']);
});

test('phone plan dropdowns, shared time hint and checkbox label stay compact while desktop keeps radios', async () => {
    const env = await editor({ kind: 'plan' }, [], { phone: true });
    for (const label of ['药物类型', '抗雄药物', '给药周期']) assert.equal(env.field(label).tagName, 'select');
    env.field('给药途径').value = 'INJECTION'; env.field('给药途径').dispatch('change');
    assert.deepEqual(env.field('药物类型').children.map(c => c.value), ['E2', 'EB', 'EV', 'EC', 'EN']);
    env.field('给药周期').value = 'WEEKLY'; env.field('给药周期').dispatch('change');
    assert.equal(env.element.all(e => e.tagName === 'fieldset' && e.children[0]?.textContent === '每周用药日期')[0].hidden, false);
    env.click('添加时间'); env.click('添加时间');
    const hints = env.element.all(e => e.className === 'plan-time-format');
    assert.equal(hints.length, 1); assert.match(hints[0].textContent, /HH:mm/);
    for (const row of env.element.all(e => e.className === 'plan-time-row')) {
        assert.equal(row.children[1].textContent, '移除');
        assert.equal(row.children[0].children[2].textContent, '');
        assert.match(row.children[0].children[0].attributes['aria-describedby'], new RegExp(hints[0].id));
    }
    env.context.Windows.Storage.ApplicationData.current.localSettings.values.timeFormat = '12'; env.data.changed();
    assert.match(hints[0].textContent, /1–12/); assert.equal(env.element.all(e => e.type === 'radio').length, 0);
    const enabled = env.field('启用此方案');
    assert.equal(enabled.parentNode.tagName, 'label'); assert.equal(enabled.parentNode.children[0], enabled);
    env.click('移除'); assert.equal(env.element.all(e => e.className === 'plan-time-row').length, 2);
});

test('phone AppBar saves once, disables both commands during I/O, allows cancellation and disposes with the page', async () => {
    const env = await editor({}, [], { phone: true });
    assert.equal(env.element.querySelector('.editor-back'), null); assert.equal(env.element.querySelector('.editor-actions'), null);
    assert.equal(env.phoneCommandBar.visible, true);
    assert.equal(env.phoneCommandBar.isOpen, false);
    const [save, cancel] = env.page._appBar.commands;
    env.field('剂量 (mg)').value = '2'; env.click('保存');
    assert.equal(save.disabled, true); assert.equal(cancel.disabled, true);
    env.click('保存'); env.click('取消'); assert.equal(env.context.WinJS.Navigation.backs, 0);
    await flush(); assert.equal(env.data.snapshot().records.length, 1); assert.equal(env.context.WinJS.Navigation.backs, 1);
    const bar = env.page._appBar; env.page.unload(); assert.equal(bar.disposed, true);
    const canceled = await editor({}, [], { phone: true }); canceled.click('取消');
    assert.equal(canceled.context.WinJS.Navigation.backs, 1); assert.equal(canceled.data.snapshot().records.length, 0);
    const desktop = await editor(); assert.equal(desktop.element.querySelector('.editor-back'), null);
    assert.ok(desktop.element.querySelector('.editor-actions')); assert.equal(desktop.element.querySelector('.editor-appbar'), null);
});

test('phone AppBar save is unavailable while choosing a plan and becomes usable after a choice', async () => {
    const env = await editor({ fromPlan: true }, [plan()], { phone: true });
    assert.equal(env.page._appBar.commands[0].disabled, true);
    env.click('使用此方案'); assert.equal(env.page._appBar.commands[0].disabled, false);
    env.fault.write = true; env.click('保存'); await flush();
    assert.equal(env.page._appBar.commands[0].disabled, false); assert.equal(env.page._appBar.commands[1].disabled, false);
    assert.match(env.element.querySelector('.editor-status').textContent, /保存失败/);
});
