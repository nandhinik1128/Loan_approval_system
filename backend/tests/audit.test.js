import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { bootstrap } from './helpers.js';

const { store } = await bootstrap();
const { getDb } = await import('../src/db/connection.js');
const { AUDIT_TRIGGERS_SQL } = await import('../src/db/schema.js');

async function seedApplication() {
  const user = await store.createUser({ name: 'A', email: `a${Math.random()}@x.com`, password: 'Str0ng!Passw0rd', role: 'applicant' });
  return store.createApplication({
    applicantId: user.id, applicantEmail: user.email, applicantName: 'A', loanType: 'personal-loan', employmentType: 'salaried',
    requestedAmount: 100000, monthlyIncome: 50000, monthlyObligations: 0, creditScore: 700, tenureMonths: 12, interestRate: 12, status: 'submitted',
    checklist: [], auditTrail: [{ actorRole: 'applicant', action: 'submitted-application', message: 'one' }, { actorRole: 'admin', action: 'reviewed-application', message: 'two' }, { actorRole: 'financier', action: 'finalized-decision', message: 'three' }]
  });
}

describe('tamper-evident audit log', () => {
  test('events are hash-chained from a per-application genesis value', async () => {
    const application = await seedApplication();
    const trail = application.auditTrail;
    assert.equal(trail.length, 3);
    assert.equal(trail[0].prevHash, `GENESIS:${application.id}`);
    assert.equal(trail[1].prevHash, trail[0].hash);
    assert.equal(trail[2].prevHash, trail[1].hash);
    assert.deepEqual(await store.verifyAuditTrail(application.id), { valid: true, length: 3, headHash: trail[2].hash, headSeq: 3 });
  });

  test('the database refuses UPDATE and DELETE on audit rows', async () => {
    const application = await seedApplication();
    assert.throws(() => getDb().prepare("UPDATE audit_log SET message = 'x' WHERE application_id = ?").run(application.id), /append-only/);
    assert.throws(() => getDb().prepare('DELETE FROM audit_log WHERE application_id = ?').run(application.id), /append-only/);
  });

  test('even a privileged edit that bypasses the triggers is detected by the chain', async () => {
    const application = await seedApplication();
    const db = getDb();
    db.exec('DROP TRIGGER audit_log_no_update; DROP TRIGGER audit_log_no_delete;');
    try {
      db.prepare("UPDATE audit_log SET message = 'forged' WHERE application_id = ? AND seq = 2").run(application.id);
      const result = await store.verifyAuditTrail(application.id);
      assert.equal(result.valid, false);
      assert.equal(result.brokenAtSeq, 2);
    } finally {
      db.exec(AUDIT_TRIGGERS_SQL);
    }
  });

  test('deleting a middle event is detected as a sequence gap', async () => {
    const application = await seedApplication();
    const db = getDb();
    db.exec('DROP TRIGGER audit_log_no_update; DROP TRIGGER audit_log_no_delete;');
    try {
      db.prepare('DELETE FROM audit_log WHERE application_id = ? AND seq = 2').run(application.id);
      const result = await store.verifyAuditTrail(application.id);
      assert.equal(result.valid, false);
      assert.equal(result.brokenAtSeq, 2);
    } finally {
      db.exec(AUDIT_TRIGGERS_SQL);
    }
  });

  test('legacy callers passing the whole auditTrail array only ever append the new tail', async () => {
    const application = await seedApplication();
    const updated = await store.updateApplication(application.id, { auditTrail: [...application.auditTrail, { actorRole: 'admin', action: 'x', message: 'four' }] });
    assert.equal(updated.auditTrail.length, 4);
    assert.deepEqual(updated.auditTrail.slice(0, 3).map((event) => event.hash), application.auditTrail.map((event) => event.hash));
  });
});

describe('store contract', () => {
  test('createUser ignores unknown fields and never stores a plain-text password', async () => {
    const user = await store.createUser({ name: 'B', email: 'b@x.com', password: 'Str0ng!Passw0rd', role: 'applicant', isAdmin: true, password_plain: 'x' });
    assert.equal(user.role, 'applicant');
    assert.notEqual(user.passwordHash, 'Str0ng!Passw0rd');
    assert.ok(await store.comparePassword('Str0ng!Passw0rd', user.passwordHash));
  });

  test('e-mail lookup is case-insensitive and unique', async () => {
    await store.createUser({ name: 'C', email: 'Case@x.com', password: 'Str0ng!Passw0rd' });
    assert.ok(await store.findUserByEmail('case@X.COM'));
    await assert.rejects(() => store.createUser({ name: 'C2', email: 'CASE@x.com', password: 'Str0ng!Passw0rd' }));
  });

  test('list filters are whitelisted (no SQL injection through keys)', async () => {
    await assert.rejects(() => store.listApplications({ 'status = status OR 1': 'x' }), /Unsupported application filter/);
  });
});
