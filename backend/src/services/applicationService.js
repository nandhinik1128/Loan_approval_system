import { getDocumentCatalog, getLoanRule, flattenDocuments } from '../data/loanRules.js';
import { getPolicy } from '../data/policy.js';
import { HttpError } from '../middleware/validate.js';
import { calculateDebtToIncome } from '../utils/scores.js';
import { calculateEmi } from '../utils/emi.js';
import { analyzeDocument, sha256 } from './documentVerificationService.js';
import { saveDocumentFile } from './fileStorageService.js';
import { buildDocumentChecklist, summarizeChecklist } from './validationService.js';
import { underwrite } from './underwritingService.js';
import { createApplication, findApplicationById, findDuplicateFileHashes, listApplications, recordAudit, updateApplicationSync, withTransaction } from './store.js';

const UPLOADABLE_STATUSES = new Set(['draft', 'needs-documents', 'submitted']);
const ANALYSIS_CONCURRENCY = 3;

function buildFilesByField(files = []) {
  return files.reduce((accumulator, file) => {
    accumulator[file.fieldname] = file;
    return accumulator;
  }, {});
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

export function generateDocumentRequirements({ loanType, employmentType }) {
  const catalog = getDocumentCatalog(loanType, employmentType);
  return {
    loanType,
    employmentType,
    loanTitle: getLoanRule(loanType)?.title || loanType,
    documentGroups: catalog,
    documents: flattenDocuments(catalog)
  };
}

// Runs the full document pipeline for the files in `files` (basic validation, magic bytes, metadata, OCR,
// cross-validation, duplicate detection), stores the evidence, then re-underwrites the whole application.
async function processDocuments(application, files, actor) {
  const catalog = getDocumentCatalog(application.loanType, application.employmentType);
  const filesByField = buildFilesByField(files);
  const definitions = flattenDocuments(catalog);
  const checklist = buildDocumentChecklist(catalog, filesByField, application.checklist || []);

  const context = {
    applicantId: application.applicantId,
    applicantName: application.applicantName,
    identityDetails: application.identityDetails,
    monthlyIncome: application.monthlyIncome
  };

  const batch = files
    .map((file) => ({ file, definition: definitions.find((item) => item.id === file.fieldname), digest: sha256(file.buffer) }))
    .filter((entry) => entry.definition);

  const analyses = await mapWithConcurrency(batch, ANALYSIS_CONCURRENCY, async ({ file, definition, digest }) => {
    const duplicates = await findDuplicateFileHashes(digest, application.id);
    const sameApplicationDuplicates = [
      ...batch.filter((other) => other.digest === digest && other.definition.id !== definition.id).map((other) => other.definition.label),
      ...(application.checklist || []).filter((item) => item.fileSha256 === digest && item.id !== definition.id && !filesByField[item.id]).map((item) => item.label)
    ];
    const analysis = await analyzeDocument({ file, documentDef: definition, context, duplicates, sameApplicationDuplicates });
    return { definition, file, analysis };
  });

  for (const { definition, file, analysis } of analyses) {
    const item = checklist.find((entry) => entry.id === definition.id);
    const filePath = saveDocumentFile({ applicationId: application.id, docId: definition.id, buffer: file.buffer, detectedType: analysis.detectedType, sha256: analysis.sha256 });

    item.originalName = file.originalname.slice(0, 120);
    item.mimeType = file.mimetype;
    item.fileSize = file.size;
    item.fileSha256 = analysis.sha256;
    item.filePath = filePath;
    item.verification = analysis.verification;

    if (analysis.verification.status === 'suspicious') {
      item.status = 'flagged';
      // Applicant-safe wording: integrity findings are never spelled out to the person who may be tampering.
      item.flagReasons = Array.from(new Set([...item.flagReasons, 'Automated verification needs a manual review by an officer']));
    }
    for (const signal of analysis.verification.signals) {
      if (signal.category === 'consistency' && signal.severity !== 'low' && signal.severity !== 'info') {
        item.flagReasons = Array.from(new Set([...item.flagReasons, signal.message]));
        if (item.status === 'uploaded') item.status = 'flagged';
      }
    }
  }

  const summary = summarizeChecklist(checklist);
  const derived = underwrite(application, checklist);

  const status = ['draft', 'needs-documents', 'submitted'].includes(application.status) ? (summary.missing > 0 ? (application.status === 'needs-documents' ? 'needs-documents' : 'draft') : 'submitted') : application.status;

  withTransaction(() => {
    updateApplicationSync(application.id, {
      checklist,
      status,
      ...derived,
      decisionSummary: { ...(application.decisionSummary || {}), emi: calculateEmi(application.requestedAmount, application.interestRate || 10, application.tenureMonths), foir: derived.underwriting.metrics.foir, summary }
    });
    if (analyses.length) {
      recordAudit({
        applicationId: application.id,
        actorId: actor.id,
        actorRole: actor.role,
        action: 'documents-uploaded',
        message: `${analyses.length} document(s) uploaded and verified automatically.`,
        payload: { documents: analyses.map(({ definition, analysis }) => ({ id: definition.id, sha256: analysis.sha256, verification: analysis.verification.status, risk: analysis.verification.riskScore })), fraudScore: derived.fraudScore }
      });
    }
  });

  return findApplicationById(application.id);
}

export async function createLoanApplication(payload, files = []) {
  const catalog = getDocumentCatalog(payload.loanType, payload.employmentType);
  const policy = getPolicy(payload.loanType);

  if (!catalog.length) {
    throw new HttpError(400, `Unsupported loan type: ${payload.loanType}`);
  }
  if (Number(payload.tenureMonths) > policy.maxTenureMonths) {
    throw new HttpError(422, `Maximum tenure for this loan type is ${policy.maxTenureMonths} months.`);
  }

  const initialChecklist = buildDocumentChecklist(catalog, {});
  const application = await createApplication({
    applicantId: payload.applicantId,
    applicantEmail: payload.applicantEmail,
    applicantName: payload.applicantName,
    loanType: payload.loanType,
    employmentType: payload.employmentType,
    requestedAmount: Number(payload.requestedAmount),
    monthlyIncome: Number(payload.monthlyIncome),
    monthlyObligations: Number(payload.monthlyObligations),
    creditScore: Number(payload.creditScore),
    tenureMonths: Number(payload.tenureMonths),
    interestRate: Number(payload.interestRate || 10),
    propertyValue: Number(payload.propertyValue || 0),
    identityDetails: payload.identityDetails || {},
    checklist: initialChecklist,
    notes: payload.notes || [],
    status: 'draft',
    adminRecommendation: 'PENDING',
    financierDecision: 'PENDING',
    debtToIncome: calculateDebtToIncome(payload.monthlyIncome, payload.monthlyObligations),
    decisionSummary: {},
    auditTrail: [
      {
        actorId: payload.applicantId,
        actorRole: 'applicant',
        action: 'submitted-application',
        message: 'Applicant submitted the loan application with the tailored checklist.'
      }
    ]
  });

  return processDocuments(application, files, { id: payload.applicantId, role: 'applicant' });
}

// New: lets an applicant complete a draft / "needs documents" application (previously such files were impossible to add).
export async function addDocuments(applicationId, files, actor) {
  const application = await findApplicationById(applicationId);
  if (!application) throw new HttpError(404, 'Application not found');
  if (actor.role === 'applicant' && application.applicantId !== actor.id) throw new HttpError(403, 'Access denied');
  if (!UPLOADABLE_STATUSES.has(application.status)) {
    throw new HttpError(409, `Documents can no longer be changed while the application is "${application.status}".`);
  }
  if (!files.length) throw new HttpError(400, 'Attach at least one document.');
  return processDocuments(application, files, actor);
}

export async function getApplication(applicationId) {
  return findApplicationById(applicationId);
}

export async function getApplications(filter = {}, paging) {
  return listApplications(filter, paging);
}

export async function addNote(applicationId, note, actor) {
  const application = await findApplicationById(applicationId);
  if (!application) {
    throw new HttpError(404, 'Application not found');
  }

  withTransaction(() => {
    updateApplicationSync(applicationId, { notes: [{ actorRole: actor.role, message: note, createdAt: new Date().toISOString() }] });
    recordAudit({ applicationId, actorId: actor.id, actorRole: actor.role, action: 'added-note', message: note });
  });

  return findApplicationById(applicationId);
}

export async function reviewApplicationByAdmin(applicationId, payload, actor = { role: 'admin' }) {
  const application = await findApplicationById(applicationId);
  if (!application) {
    throw new HttpError(404, 'Application not found');
  }
  if (['sanctioned', 'rejected'].includes(application.status)) {
    throw new HttpError(409, 'This application already has a final decision.');
  }

  const updatedChecklist = (application.checklist || []).map((document) => {
    if (payload.mismatchedDocuments?.includes(document.id)) {
      return { ...document, status: 'mismatch', flagReasons: [...new Set([...(document.flagReasons || []), 'Identity details mismatch'])] };
    }

    if (payload.flaggedDocuments?.includes(document.id)) {
      return { ...document, status: 'flagged', flagReasons: [...new Set([...(document.flagReasons || []), 'Flagged by admin review'])] };
    }

    return document;
  });

  const derived = underwrite(application, updatedChecklist);
  const status = payload.adminRecommendation === 'APPROVE' ? 'admin-approved' : payload.adminRecommendation === 'REJECT' ? 'admin-rejected' : 'admin-review';

  withTransaction(() => {
    updateApplicationSync(applicationId, {
      checklist: updatedChecklist,
      ...derived,
      adminRecommendation: payload.adminRecommendation,
      status,
      ...(payload.note ? { notes: [{ actorRole: 'admin', message: payload.note, createdAt: new Date().toISOString() }] } : {})
    });
    recordAudit({
      applicationId,
      actorId: actor.id,
      actorRole: 'admin',
      action: 'reviewed-application',
      message: payload.adminRecommendation,
      payload: { flagged: payload.flaggedDocuments || [], mismatched: payload.mismatchedDocuments || [], engineRecommendation: derived.underwriting.recommendation }
    });
  });

  return findApplicationById(applicationId);
}

const DECISION_STATUS = {
  SANCTION: 'sanctioned',
  'SANCTION WITH CONDITIONS': 'conditional',
  REJECT: 'rejected',
  'REQUEST MORE DOCUMENTS': 'needs-documents'
};

export async function finalizeDecision(applicationId, payload, actor = { role: 'financier' }) {
  const application = await findApplicationById(applicationId);
  if (!application) {
    throw new HttpError(404, 'Application not found');
  }
  if (application.status === 'draft') {
    throw new HttpError(409, 'The applicant has not completed the required documents yet.');
  }
  if (['sanctioned', 'rejected'].includes(application.status)) {
    throw new HttpError(409, 'This application already has a final decision.');
  }

  const interestRate = Number(payload.interestRate || application.interestRate || 0);
  const tenureMonths = Number(payload.tenureMonths || application.tenureMonths || 0);
  const policy = getPolicy(application.loanType);
  const sanctioning = payload.financierDecision === 'SANCTION' || payload.financierDecision === 'SANCTION WITH CONDITIONS';

  if (sanctioning) {
    if (tenureMonths > policy.maxTenureMonths) {
      throw new HttpError(422, `Maximum tenure for this loan type is ${policy.maxTenureMonths} months.`);
    }
    // Governance: the engine's hard policy limits cannot be waved through silently. A documented exception is required.
    const breaches = application.underwriting?.hardBreaches || [];
    if (breaches.length && !(payload.overrideReason && payload.overrideReason.length >= 15)) {
      throw new HttpError(422, `Policy breach (${breaches.join(', ')}). Provide an override reason of at least 15 characters, or issue a counter-offer within policy.`);
    }
  }

  const emi = calculateEmi(application.requestedAmount, interestRate, tenureMonths);
  const decisionSummary = {
    ...(application.decisionSummary || {}),
    emi,
    monthlyInstallment: emi,
    totalRepayable: Math.round(emi * tenureMonths),
    interestRate,
    tenureMonths,
    sanctionedAmount: sanctioning ? application.requestedAmount : null
  };

  withTransaction(() => {
    updateApplicationSync(applicationId, {
      interestRate,
      tenureMonths,
      financierDecision: payload.financierDecision,
      status: DECISION_STATUS[payload.financierDecision] || 'conditional',
      decisionSummary
    });
    recordAudit({
      applicationId,
      actorId: actor.id,
      actorRole: 'financier',
      action: 'finalized-decision',
      message: payload.financierDecision,
      payload: { interestRate, tenureMonths, modelRecommendation: application.underwriting?.recommendation, pd: application.pd, override: payload.overrideReason || null }
    });
  });

  return findApplicationById(applicationId);
}
