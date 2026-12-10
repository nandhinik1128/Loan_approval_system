import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { bootstrap, profile } from './helpers.js';

await bootstrap();
const { analyzeDocument, aggregateFraud, formLevelSignals, redactVerificationForApplicant } = await import('../src/services/documentVerificationService.js');
const { buildDemoDocument } = await import('../src/data/demoDocuments.js');

const context = { applicantId: 'u1', applicantName: profile.name, monthlyIncome: profile.monthlyIncome, identityDetails: { aadhaarName: profile.name, panName: profile.name, dateOfBirth: profile.dateOfBirth } };

async function analyze(docId, tamper = {}, extra = {}) {
  const buffer = await buildDemoDocument(docId, profile, tamper);
  const file = { buffer, mimetype: 'application/pdf', originalname: `${docId}.pdf`, size: buffer.length, fieldname: docId };
  return analyzeDocument({ file, documentDef: { id: docId, label: docId }, context, ...extra });
}

const codes = (analysis) => analysis.verification.signals.map((signal) => signal.code);

describe('document verification', () => {
  test('a genuine PDF with matching details verifies cleanly', async () => {
    for (const docId of ['aadhaar-card', 'pan-card', 'salary-slips-3-months']) {
      const result = await analyze(docId);
      assert.equal(result.verification.status, 'verified', `${docId}: ${codes(result)}`);
      assert.equal(result.verification.riskScore, 0);
    }
  });

  test('extracts and masks identifiers instead of storing them', async () => {
    const pan = await analyze('pan-card');
    assert.match(pan.verification.extracted.panNumber, /\*\*/);
    const aadhaar = await analyze('aadhaar-card');
    assert.equal(aadhaar.verification.extracted.aadhaarLast4.length, 4);
    assert.equal(aadhaar.verification.extracted.aadhaarChecksumValid, true);
  });

  test('editing-software producer metadata is flagged high', async () => {
    const result = await analyze('pan-card', { producer: 'Adobe Photoshop 25.1' });
    assert.ok(codes(result).includes('metadata-editing-tool'));
    assert.ok(result.verification.riskScore >= 40);
  });

  test('wrong name on the PAN is a consistency mismatch', async () => {
    const result = await analyze('pan-card', { panName: 'Rakesh Menon' });
    assert.ok(codes(result).includes('name-mismatch'));
  });

  test('wrong date of birth is caught', async () => {
    const result = await analyze('aadhaar-card', { dateOfBirth: '1985-01-01' });
    assert.ok(codes(result).includes('dob-mismatch'));
  });

  test('an Aadhaar number with a bad checksum is flagged', async () => {
    const result = await analyze('aadhaar-card', { badAadhaarChecksum: true });
    assert.ok(codes(result).includes('aadhaar-checksum-invalid'));
  });

  test('inflated income versus payslip is flagged', async () => {
    const result = await analyze('salary-slips-3-months', { payslipIncome: 50000 });
    assert.ok(codes(result).includes('income-inflated'));
  });

  test('a PNG renamed to PDF is a content-type spoof', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    const result = await analyzeDocument({ file: { buffer: png, mimetype: 'application/pdf', originalname: 'x.pdf', size: png.length }, documentDef: { id: 'sale-deed', label: 'Sale deed' }, context });
    assert.ok(codes(result).includes('content-type-spoof'));
  });

  test('random bytes with a PDF mime type are rejected as unknown', async () => {
    const result = await analyzeDocument({ file: { buffer: Buffer.from('not a pdf at all, just text'), mimetype: 'application/pdf', originalname: 'x.pdf', size: 30 }, documentDef: { id: 'sale-deed', label: 'Sale deed' }, context });
    assert.ok(codes(result).includes('file-signature-unknown'));
  });

  test('the same file submitted by a different applicant is high risk', async () => {
    const result = await analyze('pan-card', {}, { duplicates: [{ applicationId: 'app_other', applicantId: 'someone-else' }] });
    assert.ok(codes(result).includes('file-reused-other-applicant'));
  });

  test('form-level check: Aadhaar name vs PAN name', () => {
    assert.equal(formLevelSignals({ aadhaarName: 'Ananya Sharma', panName: 'Ananya Sharma' }).length, 0);
    assert.equal(formLevelSignals({ aadhaarName: 'Ananya Sharma', panName: 'Rakesh Menon' })[0].code, 'aadhaar-pan-name-gap');
  });

  test('applicants never see integrity (tamper) findings, only consistency ones', async () => {
    const result = await analyze('pan-card', { producer: 'Adobe Photoshop', panName: 'Rakesh Menon' });
    const visible = redactVerificationForApplicant(result.verification);
    assert.ok(visible.signals.every((signal) => signal.code !== 'metadata-editing-tool'));
    assert.ok(visible.signals.some((signal) => signal.code === 'name-mismatch'));
    assert.notEqual(visible.status, 'suspicious');
  });

  test('application fraud score is dominated by the worst document', async () => {
    const bad = await analyze('pan-card', { producer: 'Adobe Photoshop', panName: 'Rakesh Menon' });
    const good = await analyze('aadhaar-card');
    const aggregate = aggregateFraud([bad.verification, good.verification]);
    assert.ok(aggregate.score >= bad.verification.riskScore);
    assert.equal(aggregate.level, 'high');
  });
});
