const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const root = path.join(__dirname, '..', 'HRTTrackerWinRT', 'HRTTrackerWinRT.Shared');

class Element {
    constructor(tag) {
        this.tagName = tag; this.children = []; this.events = {}; this.attributes = {};
        this._text = ''; this._value = ''; this.hidden = false; this.disabled = false; this.style = {};
    }
    set textContent(value) { this._text = value; this.children = []; }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    set value(value) { this._value = String(value); }
    get value() {
        if (this.tagName === 'select' && !this.children.some(c => c.value === this._value)) { return this.children[0]?.value || ''; }
        return this._value;
    }
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; }
    removeChild(child) { this.children.splice(this.children.indexOf(child), 1); }
    contains(child) { return this === child || this.children.some(item => item.contains(child)); }
    get firstElementChild() { return this.children[0] || null; }
    get childElementCount() { return this.children.length; }
    setAttribute(key, value) { this.attributes[key] = value; }
    focus() { this.focused = true; }
    addEventListener(type, handler) { (this.events[type] ||= []).push(handler); }
    removeEventListener(type, handler) { this.events[type] = (this.events[type] || []).filter(h => h !== handler); }
    dispatch(type, detail = {}) {
        const event = { target: this, currentTarget: this, preventDefault() {}, ...detail };
        const results = [];
        for (let current = this; current; current = current.parentNode) {
            event.currentTarget = current;
            for (const handler of current.events[type] || []) results.push(handler(event));
        }
        return results;
    }
    all(predicate) { return this.children.flatMap(c => [ ...(predicate(c) ? [c] : []), ...c.all(predicate) ]); }
    querySelector(selector) {
        const attribute = /^\[([^=]+)='([^']*)'\]$/.exec(selector);
        return this.all(c => attribute ? c.attributes[attribute[1]] === attribute[2] : selector[0] === '.' ? (c.className || '').split(' ').includes(selector.slice(1)) : selector[0] === '#' ? c.id === selector.slice(1) : c.tagName === selector)[0] || null;
    }
}

function runtime(initial = {}, options = {}) {
    const files = new Map(Object.entries(initial));
    const fault = {};
    const missing = () => Object.assign(new Error('Not found'), { number: -2147024894 });
    function file(name) {
        return {
            name,
            copyAsync(folder, target) { if (fault.copy) return Promise.reject(Error('copy failed')); files.set(target, files.get(name)); return Promise.resolve(file(target)); },
            moveAsync(folder, target) { if (fault.move) return Promise.reject(Error('move failed')); files.set(target, files.get(name)); files.delete(name); return Promise.resolve(); }
        };
    }
    const folder = {
        getFileAsync(name) { return files.has(name) ? Promise.resolve(file(name)) : Promise.reject(missing()); },
        createFileAsync(name) { files.set(name, ''); return Promise.resolve(file(name)); }
    };
    const pages = {}, navigationEvents = {};
    const documentEvents = {}, timers = new Map(); let nextTimer = 0;
    // Projection fixture only. Real SQLite is exercised by the packaged runtime tests.
    const storeKey = 'native-medication-fixture';
    const nativeCalls = [];
    const copy = value => JSON.parse(JSON.stringify(value));
    function MedicationStoreFixture() {
        this.executeAsync = async json => {
            const command = JSON.parse(json); nativeCalls.push(command);
            if (fault.read) return JSON.stringify({ ok: false, error: 'database read failed' });
            const state = files.has(storeKey) ? JSON.parse(files.get(storeKey)) : { version: 1, records: [], plans: [] };
            if (state.version !== 1) return JSON.stringify({ ok: false, error: 'unsupported database version' });
            let result = state, writing = true;
            const isPlan = /Plan/.test(command.operation), items = isPlan ? state.plans : state.records;
            switch (command.operation) {
            case 'load': writing = false; break;
            case 'saveRecord': case 'savePlan': {
                const index = items.findIndex(item => item.id === command.item.id);
                if (index < 0) items.push(command.item); else items[index] = command.item;
                break;
            }
            case 'deleteRecord': case 'deletePlan': {
                const index = items.findIndex(item => item.id === command.id);
                if (index >= 0) items.splice(index, 1);
                break;
            }
            case 'deleteAllRecords': state.records = []; break;
            case 'deleteAllPlans': state.plans = []; break;
            case 'setPlanEnabled': {
                const item = state.plans.find(item => item.id === command.id);
                if (!item) return JSON.stringify({ ok: false, error: 'plan not found' });
                item.isEnabled = command.enabled; break;
            }
            case 'getEventsByTimeRange': result = state.records.filter(item => item.timeH >= command.startTimeH && item.timeH <= command.endTimeH).sort((a, b) => a.timeH - b.timeH); writing = false; break;
            case 'getEventsAfter': result = state.records.filter(item => item.timeH >= command.startTimeH).sort((a, b) => a.timeH - b.timeH); writing = false; break;
            case 'getRecentEvents': result = state.records.slice().sort((a, b) => b.timeH - a.timeH).slice(0, command.limit); writing = false; break;
            case 'getEnabledPlans': result = state.plans.filter(item => item.isEnabled).sort((a, b) => b.createdAt - a.createdAt); writing = false; break;
            case 'getPlanById': result = state.plans.find(item => item.id === command.id) || null; writing = false; break;
            default: throw Error('Unknown projection fixture command');
            }
            state.records.sort((a, b) => b.timeH - a.timeH || a.id.localeCompare(b.id));
            state.plans.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
            if (writing) {
                if (fault.write || fault.commit) return JSON.stringify({ ok: false, error: 'database commit failed' });
                files.set(storeKey, JSON.stringify(state));
            }
            return JSON.stringify({ ok: true, data: copy(result) });
        };
    }
    const context = {
        console, Date, JSON, isFinite, setTimeout, clearTimeout,
        setInterval(handler) { const id = ++nextTimer; timers.set(id, handler); return id; },
        clearInterval(id) { timers.delete(id); },
        HRTTrackerWinRT_Native: { MedicationStore: MedicationStoreFixture },
        document: {
            body: Object.assign(new Element('body'), { className: options.phone ? 'phone' : '' }),
            createElement: tag => new Element(tag), createTextNode: text => Object.assign(new Element('#text'), { textContent: text }), getElementById: () => null,
            addEventListener(name, handler) { (documentEvents[name] ||= []).push(handler); },
            removeEventListener(name, handler) { documentEvents[name] = (documentEvents[name] || []).filter(item => item !== handler); }
        },
        Windows: {
            Storage: {
                ApplicationData: { current: { localFolder: folder, localSettings: { values: {} } } },
                CreationCollisionOption: { replaceExisting: 0 }, NameCollisionOption: { replaceExisting: 0 },
                FileIO: {
                    readTextAsync(f) { return Promise.resolve(files.get(f.name)); },
                    writeTextAsync(f, text) { if (fault.write) return Promise.reject(Error('write failed')); files.set(f.name, text); return Promise.resolve(); }
                }
            },
            Security: { Cryptography: { CryptographicBuffer: { generateRandom: n => crypto.randomBytes(n), encodeToHexString: b => b.toString('hex') } } },
            Globalization: { DateTimeFormatting: { DateTimeFormatter: function () { this.clock = '24HourClock'; } } }
        },
        WinJS: {
            Promise: Object.assign(function (init) { return new Promise(init); }, {
                as: value => Promise.resolve(value), join: values => Promise.all(values),
                wrapError: error => Promise.reject(error), timeout: () => Promise.resolve()
            }),
            UI: {
                Pages: { define: (uri, page) => { pages[uri] = page; return page; } },
                DatePicker: function (el, options) { Object.assign(this, options); el.winControl = this; },
                TimePicker: function (el, options) { Object.assign(this, options); el.winControl = this; }
            },
            Utilities: { disposeSubTree() {} },
            Navigation: {
                canGoBack: true, backs: 0,
                back() { this.backs++; }, navigate(uri, options) { this.last = { uri, options }; return Promise.resolve(); },
                addEventListener: (name, handler) => (navigationEvents[name] ||= []).push(handler),
                removeEventListener: (name, handler) => navigationEvents[name] = navigationEvents[name].filter(h => h !== handler)
            },
            Namespace: { define(name, values) { let target = context; for (const key of name.split('.')) target = target[key] ||= {}; Object.assign(target, values); } }
        }
    };
    const phoneCommandBar = { visible: false, isOpen: false, owner: null, commands: [] };
    if (options.phone) {
        delete context.WinJS.UI.DatePicker;
        delete context.WinJS.UI.TimePicker;
        context.WinJS.UI.AppBarCommand = function (el, options) {
            this.element = el || new Element('button'); this.element.winControl = this; this.element.type = 'button';
            Object.defineProperty(this, 'disabled', { get: () => this.element.disabled, set: value => { this.element.disabled = value; } });
            Object.assign(this, options); this.element.textContent = options.label;
            if (options.id) this.element.id = options.id;
        };
        context.WinJS.UI.AppBar = function (el, options) {
            this.element = el; el.winControl = this; this.commands = options.commands;
            for (const command of this.commands) el.appendChild(command.element);
            let disabled;
            Object.defineProperty(this, 'disabled', {
                get: () => disabled,
                set: value => {
                    value = !!value; if (value === disabled) return;
                    disabled = value;
                    if (value) phoneCommandBar.visible = false;
                    else { phoneCommandBar.owner = this; phoneCommandBar.commands = this.commands.filter(c => !c.hidden); phoneCommandBar.visible = true; }
                }
            });
            this.disabled = !!options.disabled;
            this.showOnlyCommands = ids => {
                if (this.disabled) return;
                for (const command of this.commands) command.hidden = !ids.includes(command.element.id);
                phoneCommandBar.commands = this.commands.filter(c => !c.hidden);
            };
            this.show = () => { if (!this.disabled) { this.shown = true; phoneCommandBar.isOpen = true; } };
            this.hide = () => { if (!this.disabled) phoneCommandBar.isOpen = false; };
            this.dispose = () => { if (!this.disposed) { this.disposed = true; this.disabled = true; } };
        };
    }
    vm.createContext(context);
    function read(relative) { vm.runInContext(fs.readFileSync(path.join(root, relative), 'utf8'), context, { filename: relative }); }
    read('js/data.js');
    function editorElement() {
        const el = new Element('div');
        for (const [tag, cls] of [['h1', 'editor-title'], ['p', 'editor-status'], ['div', 'editor-fields']]) {
            const child = new Element(tag); child.className = cls; el.appendChild(child);
        }
        return el;
    }
    return { context, data: context.HRT.Data, files, fault, pages, read, editorElement, navigationEvents, nativeCalls, storeKey, documentEvents, timers, phoneCommandBar };
}
const record = (id = 'record-1') => ({ id, route: 'INJECTION', ester: 'EV', doseMG: 5, extras: {}, timeH: 490000 });
const plan = (id = 'plan-1') => ({ ...record(id), name: '测试方案', scheduleType: 'DAILY', timeOfDay: ['08:00', '23:30'], daysOfWeek: [], intervalDays: 1, isEnabled: true, createdAt: 1700000000000 });
const flush = () => new Promise(resolve => setImmediate(resolve));
module.exports = { runtime, record, plan, flush, Element };
