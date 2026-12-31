// Independent on-disk checks and controlled fault injection; never shipped.
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const [mode, filename] = process.argv.slice(2);
const db = new DatabaseSync(filename);
try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    if (mode === 'inject-rollback') {
        db.exec(`CREATE TRIGGER fail_snapshot AFTER INSERT ON dose_events
            WHEN NEW.id='runtime-failed' BEGIN
            UPDATE medication_plans SET extras='invalid-json' WHERE id='runtime-plan'; END`);
    } else if (mode === 'verify-rollback-and-inject-version') {
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM dose_events WHERE id='runtime-failed'").get().n, 0);
        assert.equal(JSON.parse(db.prepare("SELECT extras FROM medication_plans WHERE id='runtime-plan'").get().extras).SUBLINGUAL_TIER, 2);
        db.exec('DROP TRIGGER fail_snapshot; PRAGMA user_version=99');
    } else if (mode === 'verify-final') {
        assert.equal(db.prepare('PRAGMA user_version').get().user_version, 99);
        assert.deepEqual(db.prepare('SELECT id FROM dose_events ORDER BY timeH DESC').all().map(row => row.id), ['runtime-later', 'runtime-earlier']);
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM medication_plans').get().n, 1);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('dose_events','medication_plans')").get().n, 2);
        db.exec('PRAGMA user_version=1');
    } else { throw Error('Unknown check mode'); }
} finally { db.close(); }
console.log('PASS: independent SQLite check ' + mode);
