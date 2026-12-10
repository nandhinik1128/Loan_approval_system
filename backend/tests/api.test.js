import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import request from 'supertest';
import { bootstrap, goodLoan, profile, randomNonce, register, strongPassword } from './helpers.js';

const { app, store } = await bootstrap();
const { buildDemoFiles } = await import('../src/data/demoDocuments.js');
const { getDocumentCatalog, flattenDocuments } = await import('../src/data/loanRules.js');
const { getDb } = await import('../src/db/connection.js');

const auth = (token) => ({ Authorization: `Bearer ${token}` });

async function staffToken(role) {
  const { response } = await register(request, app, { role, inviteCode: 'TEST-INVITE', name: `${role} user` });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.token;
}

async function submitApplication(token, loan = goodLoan, tamper = {}, nonce = randomNonce()) {
  const definitions = flattenDocuments(getDocumentCatalog(loan.loanType, loan.employmentType));
  const files = await buildDemoFiles(definitions, { ...profile, nonce }, tamper);
  let call = request(app).post('/api/applications').set(auth(token));
  for (const [key, value] of Object.entries(loan)) call = call.field(key, String(value));
  call = call.field('identityDetails', JSON.stringify({ aadhaarName: profile.name, panName: profile.name, dateOfBirth: profile.dateOfBirth }));
  for (const file of files) call = call.attach(file.fieldname, file.buffer, { filename: file.originalname, contentType: file.mimetype });
  return call;
}

describe('authentication hardening', () => {
  test('SECURITY: cannot self-register as admin or financier without the staff invite code', async () => {
    const { response } = await register(request, app, { role: 'admin' });
    assert.equal(response.status, 403);
    const wrong = await register(request, app, { role: 'financier', inviteCode: 'guess' });
    assert.equal(wrong.response.status, 403);
  });

  test('a valid invite code creates a staff account; unknown body fields never leak into the user', async () => {
    const { response } = await register(request, app, { role: 'admin', inviteCode: 'TEST-INVITE', isSuperuser: true });
    assert.equal(response.status, 201);
    assert.equal(response.body.user.role, 'admin');
    assert.equal(response.body.user.isSuperuser, undefined);
  });

  test('weak passwords are rejected with a clear message', async () => {
    const { response } = await register(request, app, { password: 'password' });
    assert.equal(response.status, 422);
    assert.match(response.body.message, /at least 10 characters/);
  });

  test('wrong password and unknown user return the same error', async () => {
    const { email } = await register(request, app);
    const wrongPassword = await request(app).post('/api/auth/login').send({ email, password: 'Wr0ng!Password' });
    const unknownUser = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'Wr0ng!Password' });
    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownUser.status, 401);
    assert.equal(wrongPassword.body.message, unknownUser.body.message);
  });

  test('account locks after repeated failures, even for the right password', async () => {
    const { email } = await register(request, app);
    for (let attempt = 0; attempt < 5; attempt += 1) await request(app).post('/api/auth/login').send({ email, password: 'Wr0ng!Password' });
    const locked = await request(app).post('/api/auth/login').send({ email, password: strongPassword });
    assert.equal(locked.status, 423);
  });

  test('logout really revokes the token', async () => {
    const { token } = await register(request, app);
    assert.equal((await request(app).get('/api/auth/me').set(auth(token))).status, 200);
    await request(app).post('/api/auth/logout').set(auth(token));
    assert.equal((await request(app).get('/api/auth/me').set(auth(token))).status, 401);
  });

  test('forged tokens (alg none / wrong secret) are rejected', async () => {
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from('{"sub":"x","role":"admin"}').toString('base64url')}.`;
    assert.equal((await request(app).get('/api/auth/me').set(auth(none))).status, 401);
  });

  test('password reset: OTP is single-use, wrong OTPs are limited, and old sessions die', async () => {
    const { email, token } = await register(request, app);
    const issued = await request(app).post('/api/auth/forgot-password').send({ email });
    assert.match(issued.body.otpForDemo, /^\d{6}$/);
    const stored = (await store.findUserByEmail(email)).otpHash;
    assert.notEqual(stored, issued.body.otpForDemo, 'OTP must be stored hashed');

    const bad = await request(app).post('/api/auth/reset-password').send({ email, otp: '000000', newPassword: 'N3w!Passw0rdXyz' });
    assert.equal(bad.status, 400);
    const ok = await request(app).post('/api/auth/reset-password').send({ email, otp: issued.body.otpForDemo, newPassword: 'N3w!Passw0rdXyz' });
    assert.equal(ok.status, 200);
    const reuse = await request(app).post('/api/auth/reset-password').send({ email, otp: issued.body.otpForDemo, newPassword: 'An0ther!Passw0rd' });
    assert.equal(reuse.status, 400);
    assert.equal((await request(app).get('/api/auth/me').set(auth(token))).status, 401);
  });

  test('forgot-password does not reveal whether an account exists', async () => {
    const unknown = await request(app).post('/api/auth/forgot-password').send({ email: 'ghost@example.com' });
    assert.equal(unknown.status, 200);
    assert.equal(unknown.body.otpForDemo, undefined);
  });
});

describe('role-based access control', () => {
  test('applicants cannot reach staff endpoints; staff cannot create applications', async () => {
    const { token } = await register(request, app);
    assert.equal((await request(app).get('/api/applications').set(auth(token))).status, 403);
    assert.equal((await request(app).get('/api/analytics/overview').set(auth(token))).status, 403);
    const admin = await staffToken('admin');
    assert.equal((await submitApplication(admin)).status, 403);
  });

  test('an applicant cannot read another applicant\'s application (IDOR)', async () => {
    const owner = await register(request, app);
    const other = await register(request, app);
    const created = await submitApplication(owner.token);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal((await request(app).get(`/api/applications/${created.body.application.id}`).set(auth(other.token))).status, 403);
  });
});

describe('application lifecycle', () => {
  test('submission runs verification + hybrid underwriting and returns an explanation', async () => {
    const { token } = await register(request, app);
    const response = await submitApplication(token);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const { application } = response.body;
    assert.equal(application.status, 'submitted');
    assert.equal(application.underwriting.recommendation, 'APPROVE');
    assert.ok(application.underwriting.ml.contributions.length === 10);
    assert.ok(application.checklist.filter((doc) => doc.required).every((doc) => doc.status === 'uploaded'));
    assert.ok(application.decisionSummary.emi > 0);
  });

  test('applicants get explainability but never internal fraud data or staff notes', async () => {
    const { token } = await register(request, app);
    const { body } = await submitApplication(token, goodLoan, { 'pan-card': { producer: 'Adobe Photoshop', panName: 'Rakesh Menon' } });
    const admin = await staffToken('admin');
    await request(app).post(`/api/applications/${body.application.id}/notes`).set(auth(admin)).send({ note: 'Looks forged, escalate.' });

    const mine = await request(app).get(`/api/applications/${body.application.id}`).set(auth(token));
    const view = mine.body.application;
    assert.equal(view.fraudScore, undefined);
    assert.deepEqual(view.notes, []);
    assert.equal(view.underwriting.fraud, undefined);
    assert.ok(!JSON.stringify(view).includes('metadata-editing-tool'));
    assert.ok(!JSON.stringify(view).includes('Looks forged'));

    const staffView = (await request(app).get(`/api/applications/${body.application.id}`).set(auth(admin))).body.application;
    assert.ok(staffView.fraudScore >= 40);
    assert.ok(JSON.stringify(staffView.checklist).includes('metadata-editing-tool'));
  });

  test('invalid input is rejected field-by-field with 422', async () => {
    const { token } = await register(request, app);
    const response = await submitApplication(token, { ...goodLoan, creditScore: 1200, requestedAmount: -5 });
    assert.equal(response.status, 422);
    assert.ok(response.body.details.some((detail) => detail.field === 'creditScore'));
  });

  test('upload hardening: disallowed mime type and oversize files are refused', async () => {
    const { token } = await register(request, app);
    const exe = await request(app).post('/api/applications').set(auth(token)).field('loanType', 'personal-loan').attach('pan-card', Buffer.from('MZ'), { filename: 'pan-card.exe', contentType: 'application/x-msdownload' });
    assert.equal(exe.status, 415);
    const huge = await request(app).post('/api/applications').set(auth(token)).field('loanType', 'personal-loan').attach('pan-card', Buffer.alloc(6 * 1024 * 1024, 1), { filename: 'pan-card.pdf', contentType: 'application/pdf' });
    assert.equal(huge.status, 413);
  });

  test('a draft application can be completed later through the documents endpoint', async () => {
    const { token } = await register(request, app);
    const draft = await request(app).post('/api/applications').set(auth(token))
      .field('loanType', 'personal-loan').field('employmentType', 'salaried').field('requestedAmount', '300000').field('monthlyIncome', '120000')
      .field('monthlyObligations', '10000').field('creditScore', '760').field('tenureMonths', '36').field('interestRate', '12')
      .field('identityDetails', JSON.stringify({ aadhaarName: profile.name, panName: profile.name, dateOfBirth: profile.dateOfBirth }));
    assert.equal(draft.status, 201);
    assert.equal(draft.body.application.status, 'draft');

    const definitions = flattenDocuments(getDocumentCatalog('personal-loan', 'salaried'));
    const files = await buildDemoFiles(definitions, { ...profile, nonce: randomNonce() });
    let call = request(app).post(`/api/applications/${draft.body.application.id}/documents`).set(auth(token));
    for (const file of files) call = call.attach(file.fieldname, file.buffer, { filename: file.originalname, contentType: file.mimetype });
    const completed = await call;
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    assert.equal(completed.body.application.status, 'submitted');
  });

  test('duplicate document across two different applicants is flagged high for staff', async () => {
    const first = await register(request, app);
    const second = await register(request, app);
    const sharedNonce = randomNonce();
    await submitApplication(first.token, goodLoan, {}, sharedNonce);
    const reused = await submitApplication(second.token, goodLoan, {}, sharedNonce);
    const admin = await staffToken('admin');
    const view = (await request(app).get(`/api/applications/${reused.body.application.id}`).set(auth(admin))).body.application;
    assert.ok(JSON.stringify(view.checklist).includes('file-reused-other-applicant'));
  });

  test('admin review then financier decision; policy breach needs a documented override', async () => {
    const { token } = await register(request, app);
    const { body } = await submitApplication(token, { ...goodLoan, requestedAmount: 4000000, tenureMonths: 60 });
    const id = body.application.id;
    assert.ok(body.application.underwriting.hardBreaches.length > 0);

    const admin = await staffToken('admin');
    const financier = await staffToken('financier');
    const review = await request(app).patch(`/api/applications/${id}/admin-review`).set(auth(admin)).send({ adminRecommendation: 'APPROVE', flaggedDocuments: [], mismatchedDocuments: [] });
    assert.equal(review.status, 200);

    const blocked = await request(app).patch(`/api/applications/${id}/financier-decision`).set(auth(financier)).send({ financierDecision: 'SANCTION' });
    assert.equal(blocked.status, 422);
    const overridden = await request(app).patch(`/api/applications/${id}/financier-decision`).set(auth(financier)).send({ financierDecision: 'SANCTION', overrideReason: 'Senior management exception approved on file.' });
    assert.equal(overridden.status, 200);
    assert.equal(overridden.body.application.status, 'sanctioned');
    const final = await request(app).patch(`/api/applications/${id}/financier-decision`).set(auth(financier)).send({ financierDecision: 'REJECT' });
    assert.equal(final.status, 409);
  });
});

describe('counter-offer negotiation, sanction letter and verification', () => {
  test('full flow: offer -> applicant counter -> financier accepts -> sanctioned -> letter -> public QR verification', async () => {
    const applicant = await register(request, app);
    const { body } = await submitApplication(applicant.token, { ...goodLoan, requestedAmount: 600000, monthlyObligations: 30000 });
    const id = body.application.id;
    const financier = await staffToken('financier');

    const suggestion = await request(app).get(`/api/applications/${id}/offers/suggestion`).set(auth(financier));
    assert.equal(suggestion.status, 200);
    assert.ok(suggestion.body.suggestion.amount > 0);

    const offer = await request(app).post(`/api/applications/${id}/offers`).set(auth(financier)).send({ amount: 500000, interestRate: 13, tenureMonths: 48, message: 'Reduced amount', conditions: ['Salary account with us'] });
    assert.equal(offer.status, 201, JSON.stringify(offer.body));
    const first = offer.body.offers[0];
    assert.equal(first.status, 'PENDING');

    // a second concurrent PENDING offer from the same party replaces (withdraws) the first
    const replaced = await request(app).post(`/api/applications/${id}/offers`).set(auth(financier)).send({ amount: 480000, interestRate: 13, tenureMonths: 48 });
    assert.equal(replaced.body.offers.filter((item) => item.status === 'PENDING').length, 1);
    assert.equal(replaced.body.offers[0].status, 'WITHDRAWN');

    assert.equal((await request(app).post(`/api/applications/${id}/offers/${replaced.body.offers[1].id}/respond`).set(auth(financier)).send({ action: 'accept' })).status, 403, 'proposer cannot accept own offer');

    const counter = await request(app).post(`/api/applications/${id}/offers`).set(auth(applicant.token)).send({ amount: 480000, interestRate: 12.5, tenureMonths: 60 });
    assert.equal(counter.status, 201, JSON.stringify(counter.body));
    const pending = counter.body.offers.find((item) => item.status === 'PENDING');
    assert.equal(pending.proposedByRole, 'applicant');

    const accepted = await request(app).post(`/api/applications/${id}/offers/${pending.id}/respond`).set(auth(financier)).send({ action: 'accept' });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));

    const application = (await request(app).get(`/api/applications/${id}`).set(auth(applicant.token))).body.application;
    assert.equal(application.status, 'sanctioned');
    assert.equal(application.decisionSummary.sanctionedAmount, 480000);

    const letter = await request(app).get(`/api/applications/${id}/decision-letter`).set(auth(applicant.token)).buffer(true).parse((res, callback) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    });
    assert.equal(letter.status, 200);
    assert.equal(letter.headers['content-type'], 'application/pdf');
    assert.equal(letter.body.subarray(0, 5).toString(), '%PDF-');

    const seal = getDb().prepare('SELECT hash FROM sanction_letters WHERE application_id = ?').get(id).hash;
    const verified = await request(app).get(`/api/verify/${id}/${seal}`);
    assert.equal(verified.status, 200);
    assert.equal(verified.body.status, 'VALID');
    assert.match(verified.body.holder, /\*/);
    assert.equal(verified.body.sanctionedAmount, 480000);
    assert.equal(verified.body.email, undefined);

    // tampering with the stored terms (or the audit history) invalidates the QR code
    getDb().prepare("UPDATE sanction_letters SET terms = REPLACE(terms, '480000', '4800000') WHERE application_id = ?").run(id);
    assert.equal((await request(app).get(`/api/verify/${id}/${seal}`)).body.status, 'TAMPERED');
    assert.equal((await request(app).get(`/api/verify/${id}/${'0'.repeat(64)}`)).status, 404);

    const trail = await request(app).get(`/api/applications/${id}/audit`).set(auth(applicant.token));
    assert.equal(trail.body.integrity.valid, true);
    assert.ok(trail.body.events.some((event) => event.action === 'offer-accepted'));
  });

  test('offers that break hard policy limits are refused for both parties', async () => {
    const applicant = await register(request, app);
    const { body } = await submitApplication(applicant.token);
    const financier = await staffToken('financier');
    const tooBig = await request(app).post(`/api/applications/${body.application.id}/offers`).set(auth(financier)).send({ amount: 9000000, interestRate: 12, tenureMonths: 36 });
    assert.equal(tooBig.status, 422);
    const belowFloor = await request(app).post(`/api/applications/${body.application.id}/offers`).set(auth(financier)).send({ amount: 100000, interestRate: 2, tenureMonths: 36 });
    assert.equal(belowFloor.status, 422);
  });

  test('applicants cannot download a letter before sanction', async () => {
    const applicant = await register(request, app);
    const { body } = await submitApplication(applicant.token);
    assert.equal((await request(app).get(`/api/applications/${body.application.id}/decision-letter`).set(auth(applicant.token))).status, 403);
  });
});

describe('simulator and analytics', () => {
  test('/simulate returns the same explanation structure without persisting anything', async () => {
    const { token } = await register(request, app);
    const before = getDb().prepare('SELECT COUNT(*) AS n FROM applications').get().n;
    const response = await request(app).post('/api/applications/simulate').set(auth(token)).send({ ...goodLoan, requestedAmount: 2500000, loanType: 'home-loan', propertyValue: 4000000, tenureMonths: 240 });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.ok(response.body.simulation.ml.pd > 0);
    assert.ok(Array.isArray(response.body.simulation.pathToApproval.options));
    assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM applications').get().n, before);
  });

  test('analytics overview aggregates the portfolio for staff', async () => {
    const financier = await staffToken('financier');
    const response = await request(app).get('/api/analytics/overview').set(auth(financier));
    assert.equal(response.status, 200);
    const { overview } = response.body;
    assert.ok(overview.totals.applications > 0);
    assert.equal(overview.pdHistogram.length, 6);
    assert.equal(overview.funnel.length, 4);
    assert.ok(response.body.model.version.startsWith('pd-logreg-'));
  });

  test('unknown routes and malformed JSON return clean errors, not stack traces', async () => {
    assert.equal((await request(app).get('/api/nope')).status, 404);
    const bad = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    assert.equal(bad.status, 400);
    assert.ok(!JSON.stringify(bad.body).includes('node_modules'));
  });
});
