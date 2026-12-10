import PDFDocument from 'pdfkit';
import { verhoeffCheckDigit } from '../utils/verhoeff.js';

// Generates small, realistic-looking PDFs (with a real text layer) for seeding and for tests, so the OCR / fraud
// pipeline can be exercised end-to-end without any external files. `tamper` options simulate common fraud patterns.

function renderPdf(lines, info = {}) {
  return new Promise((resolve) => {
    // Fixed CreationDate keeps output byte-for-byte deterministic for a given input (needed to test duplicate-file detection).
    const document = new PDFDocument({ size: 'A5', margin: 36, info: { Producer: 'Loan Demo Generator', Creator: 'Loan Demo Generator', CreationDate: new Date('2026-06-01T10:00:00Z'), ...info } });
    const chunks = [];
    document.on('data', (chunk) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    lines.forEach((line, index) => document.font(index === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(index === 0 ? 14 : 11).text(line));
    document.end();
  });
}

export function makeAadhaarNumber(seed = 7341) {
  const body = `${2 + (seed % 7)}${String(seed * 7919).padStart(10, '0').slice(-10)}`;
  return `${body}${verhoeffCheckDigit(body)}`;
}

const formatDob = (iso) => iso.split('-').reverse().join('/');

export async function buildDemoDocument(documentId, profile, tamper = {}) {
  const { name, panName = name, dateOfBirth, monthlyIncome, aadhaar = makeAadhaarNumber(), pan = 'ABCPS1234F' } = profile;
  const info = tamper.producer ? { Producer: tamper.producer, Creator: tamper.producer } : {};
  // `nonce` makes each demo applicant's files unique; omit it to deliberately produce identical (duplicate) files.
  const withRef = (lines) => (profile.nonce ? [...lines, `Ref: ${profile.nonce}`] : lines);

  if (documentId.startsWith('aadhaar')) {
    const number = tamper.badAadhaarChecksum ? `${aadhaar.slice(0, 11)}${(Number(aadhaar[11]) + 1) % 10}` : aadhaar;
    return renderPdf(withRef(['Government of India - Aadhaar', `Name: ${tamper.aadhaarName || name}`, `DOB: ${formatDob(tamper.dateOfBirth || dateOfBirth)}`, `${number.slice(0, 4)} ${number.slice(4, 8)} ${number.slice(8)}`]), info);
  }
  if (documentId.startsWith('pan')) {
    return renderPdf(withRef(['Income Tax Department - Permanent Account Number', `Name: ${tamper.panName || panName}`, `Date of Birth: ${formatDob(dateOfBirth)}`, `PAN: ${pan}`]), info);
  }
  if (documentId.startsWith('salary')) {
    const shown = tamper.payslipIncome ?? monthlyIncome;
    return renderPdf(withRef(['Salary Slip', `Employee: ${name}`, `Gross Salary: Rs. ${Math.round(shown * 1.15).toLocaleString('en-IN')}`, `Net Pay: Rs. ${Math.round(shown).toLocaleString('en-IN')}`]), info);
  }
  return renderPdf(withRef([`${documentId.replace(/-/g, ' ').toUpperCase()}`, `Holder: ${name}`, 'Issued for loan application verification (demo document).']), info);
}

export async function buildDemoFiles(definitions, profile, tamperByDoc = {}) {
  const files = [];
  for (const definition of definitions) {
    if (definition.optional) continue;
    const buffer = await buildDemoDocument(definition.id, profile, tamperByDoc[definition.id] || {});
    files.push({ fieldname: definition.id, originalname: `${definition.filenameHint || definition.id}.pdf`, mimetype: 'application/pdf', size: buffer.length, buffer });
  }
  return files;
}
