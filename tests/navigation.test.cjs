const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, Element } = require('./runtime.cjs');

test('Phone navigator activates each AppBar after outgoing disposal across repeated hub/editor navigation', async () => {
    const env = runtime({}, { phone: true });
    env.context.window = { getComputedStyle: () => ({ direction: 'ltr' }) };
    env.context.WinJS.Class = { define(ctor, members) {
        for (const [key, value] of Object.entries(members)) Object.defineProperty(ctor.prototype, key,
            value && typeof value === 'object' && (value.get || value.set) ? value : { value, writable: true, configurable: true });
        return ctor;
    } };
    let pageEntrances = 0, editorFades = 0;
    env.context.WinJS.UI.Animation = {
        enterPage: () => { pageEntrances++; return { done() {} }; },
        fadeIn: () => { editorFades++; return { done() {} }; }
    };
    env.read('js/medication-ui.js'); env.read('js/date-time-controls.js'); env.read('js/home.js');
    env.read('pages/hub/hub.js'); env.read('pages/editor/editor.js'); env.read('js/navigator.js');
    const UI = env.context.WinJS.UI;
    const hubLocation = '/pages/hub/hub.html', editorLocation = '/pages/editor/editor.html';
    function hub(element) {
        const pivot = new Element('div'); pivot.className = 'hub';
        pivot.winControl = { element: pivot, selectedIndex: 0, addEventListener: pivot.addEventListener.bind(pivot), removeEventListener: pivot.removeEventListener.bind(pivot) };
        element.appendChild(pivot);
        const bar = new Element('div'); bar.id = 'hub-appbar'; element.appendChild(bar);
        new UI.AppBar(bar, { disabled: true, commands: ['refresh-home', 'add-record-manually', 'add-record-from-plan', 'add-medication-plan', 'show-copyright'].map(id => new UI.AppBarCommand(null, { id, label: id, hidden: true })) });
    }
    UI.Pages.render = async (location, element, options) => {
        if (location === hubLocation) hub(element);
        else for (const child of env.editorElement().children) element.appendChild(child);
        const page = Object.create(env.pages[location]); element.winControl = page;
        page.dispose = () => { for (const child of element.all(e => e.winControl && e.winControl instanceof UI.AppBar)) child.winControl.dispose(); };
        await page.ready(element, options);
        const bar = page._appBar || page._phoneAppBar;
        assert.equal(bar.disabled, true, 'Incoming page must not take the shared bar during render');
    };
    const navigator = Object.create(env.context.Application.PageControlNavigator.prototype);
    navigator._element = new Element('div'); navigator._element.appendChild(new Element('div'));
    const names = () => Array.from(env.phoneCommandBar.commands, c => c.label);
    async function navigate(location, options = {}) {
        let promise;
        navigator._lastNavigationPromise = { cancel() {} };
        navigator._navigating({ detail: { location, state: options, setPromise(value) { promise = value; } } });
        await promise;
        assert.equal(env.phoneCommandBar.visible, false, 'Old dispose must happen before activation');
        navigator._navigated();
        assert.equal(env.phoneCommandBar.visible, true, 'Navigation completion must restore native command-bar visibility');
        assert.equal(env.phoneCommandBar.owner, navigator.pageControl._appBar || navigator.pageControl._phoneAppBar);
        assert.equal(navigator._element.childElementCount, 1);
    }
    env.context.WinJS.Navigation.state = { pivotIndex: 2 };
    await navigate(hubLocation); assert.deepEqual(names(), ['add-medication-plan']);
    for (const kind of ['record', 'plan', 'record', 'plan']) {
        await navigate(editorLocation, { kind }); assert.deepEqual(names(), ['保存', '取消']);
        assert.equal(env.phoneCommandBar.isOpen, false, 'Editor commands must start collapsed');
        await navigate(hubLocation); assert.deepEqual(names(), ['add-medication-plan']);
        assert.equal(env.phoneCommandBar.isOpen, false);
    }
    navigator.pageControl.unload(); navigator.pageControl.dispose();
    assert.equal(editorFades, 4, 'Phone editor must use the short fade instead of the 1000 ms entrance');
    assert.equal(pageEntrances, 5, 'Other pages retain their existing entrance');
});
