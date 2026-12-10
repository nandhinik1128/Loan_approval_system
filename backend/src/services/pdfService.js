import crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { env } from '../config/env.js';
import { getDb } from '../db/connection.js';
import { buildAmortizationSchedule } from '../utils/emi.js';
import { canonicalize, getAuditHead, verifyChain } from './auditService.js';

// Sanction letter with a full amortization schedule and a QR code that proves the letter is genuine.
//
// Trust model: when a letter is issued, its commercial terms are frozen and sealed with
//     seal = HMAC-SHA256(DOCUMENT_HMAC_SECRET, canonical(terms))
// The seal is printed in the QR URL. Anyone who scans it hits GET /api/verify/:applicationId/:seal, which recomputes the
// seal from the stored terms, checks the application's audit chain is intact, and confirms the chain still contains the
// head recorded at issue time. A forged or edited letter has no matching seal; a tampered database has a broken chain.

const BLUE = '#12305a';
const GREY = '#5b6573';
const PAGE = { left: 48, right: 547, bottom: 780 };
const ROWS_PER_PAGE = 42;

const inr = (value, digits = 0) => `Rs. ${new Intl.NumberFormat('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(value) || 0)}`;
const money2 = (value) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) || 0);
const label = (value) => String(value || '').replace(/-/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

export const isSanctionState = (application) => ['sanctioned', 'conditional'].includes(application.status);

export function sanctionTerms(application) {
  const summary = application.decisionSummary || {};
  return {
    applicationId: application.id,
    applicantName: application.applicantName,
    loanType: application.loanType,
    decision: application.financierDecision,
    sanctionedAmount: Number(summary.sanctionedAmount ?? application.requestedAmount),
    interestRate: Number(summary.interestRate ?? application.interestRate),
    tenureMonths: Number(summary.tenureMonths ?? application.tenureMonths),
    emi: Number(summary.monthlyInstallment ?? summary.emi ?? 0),
    conditions: summary.conditions || []
  };
}

export const sealTerms = (terms) => crypto.createHmac('sha256', env.documentHmacSecret).update(canonicalize(terms)).digest('hex');

// Freezes the terms and the audit-chain head at the moment of issue. Re-issuing identical terms is idempotent.
export function issueSanctionLetter(application) {
  const db = getDb();
  const terms = sanctionTerms(application);
  const seal = sealTerms(terms);
  const head = getAuditHead(db, application.id);

  db.prepare(
    `INSERT OR IGNORE INTO sanction_letters (id, application_id, terms, hash, audit_seq, audit_head, issued_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(`letter_${crypto.randomUUID()}`, application.id, JSON.stringify(terms), seal, head.seq, head.hash, new Date().toISOString());

  const row = db.prepare('SELECT * FROM sanction_letters WHERE application_id = ? AND hash = ?').get(application.id, seal);
  return { terms, seal, issuedAt: row.issued_at, auditSeq: row.audit_seq };
}

export function verifySanctionLetter(applicationId, seal) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM sanction_letters WHERE application_id = ? AND hash = ?').get(String(applicationId), String(seal));
  if (!row) return { valid: false, status: 'NOT_FOUND', message: 'No sanction letter with this code exists.' };

  const terms = JSON.parse(row.terms);
  if (sealTerms(terms) !== row.hash) {
    return { valid: false, status: 'TAMPERED', message: 'The stored terms no longer match their seal.' };
  }

  const chain = verifyChain(db, applicationId);
  const anchor = db.prepare('SELECT hash FROM audit_log WHERE application_id = ? AND seq = ?').get(applicationId, row.audit_seq);
  const anchored = row.audit_seq === 0 || anchor?.hash === row.audit_head;
  if (!chain.valid || !anchored) {
    return { valid: false, status: 'AUDIT_BROKEN', message: 'The audit history behind this letter fails its integrity check.' };
  }

  const current = db.prepare('SELECT status, decision_summary FROM applications WHERE id = ?').get(applicationId);
  const summary = JSON.parse(current.decision_summary || '{}');
  const superseded = ['sanctioned', 'conditional'].includes(current.status) === false || Number(summary.interestRate) !== terms.interestRate || Number(summary.tenureMonths) !== terms.tenureMonths;

  const [first, ...rest] = String(terms.applicantName).split(' ');
  return {
    valid: !superseded,
    status: superseded ? 'SUPERSEDED' : 'VALID',
    message: superseded ? 'This letter was genuine but its terms have since been replaced.' : 'This sanction letter is genuine and its terms are unaltered.',
    issuedAt: row.issued_at,
    holder: `${first[0]}${'*'.repeat(Math.max(first.length - 1, 2))} ${rest.map((part) => `${part[0]}${'*'.repeat(Math.max(part.length - 1, 2))}`).join(' ')}`.trim(),
    loanType: terms.loanType,
    sanctionedAmount: terms.sanctionedAmount,
    tenureMonths: terms.tenureMonths,
    interestRate: terms.interestRate,
    auditEvents: chain.length
  };
}

function drawScheduleHeader(document, y) {
  document.rect(PAGE.left, y, 499, 18).fill(BLUE);
  document.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5);
  const columns = [
    ['No.', PAGE.left + 6, 40, 'left'],
    ['EMI (Rs.)', PAGE.left + 52, 90, 'right'],
    ['Principal (Rs.)', PAGE.left + 150, 100, 'right'],
    ['Interest (Rs.)', PAGE.left + 258, 100, 'right'],
    ['Balance (Rs.)', PAGE.left + 366, 128, 'right']
  ];
  columns.forEach(([text, x, width, align]) => document.text(text, x, y + 5, { width, align, lineBreak: false }));
  document.fillColor('#111111').font('Helvetica').fontSize(8.5);
  return y + 22;
}

function drawScheduleRow(document, y, row, shaded) {
  if (shaded) document.rect(PAGE.left, y - 2, 499, 13).fill('#f1f4f9').fillColor('#111111');
  document.text(String(row.month), PAGE.left + 6, y, { width: 40, lineBreak: false });
  document.text(money2(row.payment), PAGE.left + 52, y, { width: 90, align: 'right', lineBreak: false });
  document.text(money2(row.principal), PAGE.left + 150, y, { width: 100, align: 'right', lineBreak: false });
  document.text(money2(row.interest), PAGE.left + 258, y, { width: 100, align: 'right', lineBreak: false });
  document.text(money2(row.balance), PAGE.left + 366, y, { width: 128, align: 'right', lineBreak: false });
}

function keyValueRows(document, rows, startY) {
  let y = startY;
  rows.forEach(([key, value], index) => {
    if (index % 2 === 0) document.rect(PAGE.left, y - 3, 499, 17).fill('#f6f8fb');
    document.fillColor(GREY).font('Helvetica').fontSize(9.5).text(key, PAGE.left + 8, y, { width: 190, lineBreak: false });
    document.fillColor('#111111').font('Helvetica-Bold').text(String(value), PAGE.left + 210, y, { width: 280, lineBreak: false });
    y += 17;
  });
  return y;
}

export async function createDecisionLetter(application) {
  const sanctioned = isSanctionState(application);
  const document = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true, info: { Title: `Loan decision ${application.id}`, Author: 'Loan Approval System', Producer: 'Loan Approval System' } });
  const reference = `LAS/${new Date().getFullYear()}/${application.id.slice(-8).toUpperCase()}`;

  document.rect(0, 0, 595, 70).fill(BLUE);
  document.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text(sanctioned ? 'Loan Sanction Letter' : 'Loan Decision Summary', PAGE.left, 24);
  document.font('Helvetica').fontSize(9).text(`Ref: ${reference}   |   Date: ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`, PAGE.left, 50);

  let y = 92;
  document.fillColor('#111111').font('Helvetica-Bold').fontSize(12).text('Applicant', PAGE.left, y);
  y = keyValueRows(document, [
    ['Name', application.applicantName || 'Unknown'],
    ['Email', application.applicantEmail || 'Unknown'],
    ['Loan type', label(application.loanType)],
    ['Application status', label(application.status)]
  ], y + 20);

  let seal = null;
  if (sanctioned) {
    const issued = issueSanctionLetter(application);
    seal = issued.seal;
    const terms = issued.terms;
    const schedule = buildAmortizationSchedule(terms.sanctionedAmount, terms.interestRate, terms.tenureMonths);

    document.fillColor('#111111').font('Helvetica-Bold').fontSize(12).text('Sanction terms', PAGE.left, y + 12);
    y = keyValueRows(document, [
      ['Sanctioned amount', inr(terms.sanctionedAmount)],
      ['Interest rate (reducing balance)', `${terms.interestRate}% p.a.`],
      ['Tenure', `${terms.tenureMonths} months`],
      ['Monthly instalment (EMI)', inr(terms.emi)],
      ['Total interest payable', inr(schedule.totals.totalInterest)],
      ['Total amount payable', inr(schedule.totals.totalPayable)],
      ['Decision', terms.decision]
    ], y + 32);

    if (terms.conditions.length) {
      document.fillColor('#111111').font('Helvetica-Bold').fontSize(11).text('Conditions of sanction', PAGE.left, y + 10);
      document.font('Helvetica').fontSize(9.5);
      terms.conditions.forEach((condition) => document.text(`- ${condition}`, PAGE.left + 8, document.y + 3, { width: 480 }));
      y = document.y;
    }

    // QR verification block
    const verifyUrl = `${env.publicUrl.replace(/\/$/, '')}/verify/${application.id}/${seal}`;
    const qr = await QRCode.toBuffer(verifyUrl, { margin: 1, width: 220, errorCorrectionLevel: 'M' });
    document.image(qr, 440, 92, { width: 107 });
    document.fillColor(GREY).font('Helvetica').fontSize(7).text('Scan to verify authenticity', 440, 200, { width: 107, align: 'center' });
    document.text(`Seal ${seal.slice(0, 16)}...`, 440, 210, { width: 107, align: 'center' });

    document.fillColor('#111111').font('Helvetica-Bold').fontSize(12).text('Repayment schedule', PAGE.left, Math.max(y + 18, 250));
    y = drawScheduleHeader(document, Math.max(y + 38, 270));
    document.fillColor('#111111').font('Helvetica').fontSize(8.5);

    let rowsOnPage = 0;
    schedule.rows.forEach((row, index) => {
      if (rowsOnPage >= ROWS_PER_PAGE || y > PAGE.bottom - 30) {
        document.addPage();
        y = drawScheduleHeader(document, 56);
        rowsOnPage = 0;
      }
      drawScheduleRow(document, y, row, index % 2 === 1);
      y += 13;
      rowsOnPage += 1;
    });
  } else {
    document.fillColor('#b42318').font('Helvetica-Bold').fontSize(13).text('PROVISIONAL - THIS IS NOT A SANCTION', PAGE.left, y + 14);
    y = keyValueRows(document, [
      ['Financier decision', application.financierDecision || 'PENDING'],
      ['Admin recommendation', application.adminRecommendation || 'PENDING'],
      ['Internal risk grade', `${application.riskBand || '-'} (score ${application.riskScore ?? 0}/100)`],
      ['Requested amount', inr(application.requestedAmount)]
    ], y + 40);
    document.fillColor(GREY).font('Helvetica').fontSize(9).text('A sanction letter with a repayment schedule and verification code is issued only once the loan is sanctioned.', PAGE.left, y + 12, { width: 480 });
  }

  const range = document.bufferedPageRange();
  for (let index = 0; index < range.count; index += 1) {
    document.switchToPage(index);
    document.page.margins.bottom = 0; // allow footer text below the normal margin without triggering a new page
    document.fillColor(GREY).font('Helvetica').fontSize(7.5);
    document.text('System-generated document. Authenticity can be verified online using the QR code on page 1.', PAGE.left, 806, { width: 380, lineBreak: false });
    document.text(`Page ${index + 1} of ${range.count}`, 460, 806, { width: 87, align: 'right', lineBreak: false });
  }

  document.end();
  return document;
}
