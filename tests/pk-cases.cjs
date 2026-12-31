// Deterministic inputs shared by the Kotlin reference runner and packaged C++ test.
const cases = [];
const event = (route, ester = 'E2', extras = {}, timeH = 0, doseMG = 2) => ({ route, ester, extras, timeH, doseMG });
function add(name, events, changes = {}) {
    cases.push({ name, request: { events, bodyWeightKG: 55, startTimeH: -1, endTimeH: 48, numberOfSteps: 197,
        sampleHours: [-100, -1, 0, 0.125, 1, 2.123, 24, 48, 1000], ...changes } });
}
for (const ester of ['E2', 'EB', 'EV', 'EC', 'EN']) {
    add('injection-' + ester, [event('INJECTION', ester, {}, 0, 5)], { endTimeH: 720, numberOfSteps: 722 });
}
for (const ester of ['E2', 'EV']) {
    add('oral-' + ester, [event('ORAL', ester)]);
    for (let tier = 0; tier <= 3; tier++) add('sublingual-' + ester + '-tier-' + tier, [event('SUBLINGUAL', ester, { SUBLINGUAL_TIER: tier })]);
    add('sublingual-' + ester + '-default', [event('SUBLINGUAL', ester)]);
    add('sublingual-' + ester + '-theta-overrides-tier', [event('SUBLINGUAL', ester, { SUBLINGUAL_THETA: 0.37, SUBLINGUAL_TIER: 0 })]);
}
for (const [name, extras] of [
    ['theta-low-clamp', { SUBLINGUAL_THETA: -2 }], ['theta-high-clamp', { SUBLINGUAL_THETA: 3 }],
    ['unknown-tier', { SUBLINGUAL_TIER: 99 }], ['fractional-tier', { SUBLINGUAL_TIER: 1.9 }],
    ['negative-fractional-tier', { SUBLINGUAL_TIER: -0.5 }]
]) add(name, [event('SUBLINGUAL', 'EV', extras)]);
for (const area of [100, 750, 2000]) add('gel-area-' + area, [event('GEL', 'E2', { AREA_CM2: area }, 0, 0.75)], { endTimeH: 96 });
add('gel-zero-dose', [event('GEL', 'E2', {}, 0, 0)]);
const remove = time => event('PATCH_REMOVE', 'E2', {}, time, 0);
for (const [name, extras, dose] of [['rate', { RELEASE_RATE_UG_PER_DAY: 100 }, 0], ['legacy', {}, 2]]) {
    add('patch-' + name + '-no-removal', [event('PATCH_APPLY', 'E2', extras, 0, dose)], { endTimeH: 168 });
    add('patch-' + name + '-remove', [event('PATCH_APPLY', 'E2', extras, 0, dose), remove(24)], { endTimeH: 96, numberOfSteps: 389 });
    add('patch-' + name + '-same-time-remove', [event('PATCH_APPLY', 'E2', extras, 0, dose), remove(0), remove(24)]);
    add('patch-' + name + '-unsorted-removals', [event('PATCH_APPLY', 'E2', extras, 0, dose), remove(40), remove(24)]);
}
add('patch-multiple-applies', [event('PATCH_APPLY', 'E2', { RELEASE_RATE_UG_PER_DAY: 50 }, 0, 0),
    event('PATCH_APPLY', 'E2', {}, 10, 1), remove(36), event('PATCH_APPLY', 'E2', {}, 48, 2), remove(72)], { endTimeH: 120 });
add('patch-remove-only', [remove(0)]);
add('antiandrogen-only', [event('ANTIANDROGEN', 'E2', { ANTI_ANDROGEN_TYPE: 0 }, 0, 25)]);
const mixed = [event('INJECTION', 'EV', {}, -72, 5), event('ORAL', 'E2'),
    event('SUBLINGUAL', 'EV', { SUBLINGUAL_TIER: 2 }, 12), event('GEL', 'E2', {}, 24, 0.75),
    event('PATCH_APPLY', 'E2', { RELEASE_RATE_UG_PER_DAY: 50 }, -24, 0), remove(36), event('ANTIANDROGEN')];
add('mixed-routes', mixed, { endTimeH: 168, numberOfSteps: 1001 });
add('mixed-weight-110', mixed, { bodyWeightKG: 110, endTimeH: 168, numberOfSteps: 1001 });
add('repeated-doses', Array.from({ length: 60 }, (_, i) => event('ORAL', 'EV', {}, (i - 30) * 12)), { startTimeH: -48, endTimeH: 168, numberOfSteps: 865 });
add('absolute-unix-hours', [event('ORAL', 'E2', {}, 490000.123)], {
    startTimeH: 490000, endTimeH: 490048, sampleHours: [490000, 490000.123, 490001.333, 490048], numberOfSteps: 193
});
add('empty-explicit-range', []);
add('reversed-range', [event('ORAL')], { startTimeH: 10, endTimeH: 0 });
add('equal-range', [event('ORAL')], { startTimeH: 0, endTimeH: 0 });
for (const [name, events] of [['auto-range', [remove(40), event('PATCH_APPLY', 'E2', {}, 0, 2), remove(24)]], ['empty-auto-range', []]]) {
    const request = { events, bodyWeightKG: 55, numberOfSteps: 193, sampleHours: [-24, 0, 10, 24, 40, 1000] };
    cases.push({ name, request });
}
module.exports = cases;
