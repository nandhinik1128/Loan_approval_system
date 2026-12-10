import fs from 'node:fs';
import { Router } from 'express';
import { z } from 'zod';
import { getDocumentCatalog } from '../data/loanRules.js';
import { authenticate, authorizeRoles } from '../middleware/auth.js';
import { uploadLimiter } from '../middleware/security.js';
import { upload, uploadErrorHandler } from '../middleware/upload.js';
import { HttpError, asyncHandler, validate } from '../middleware/validate.js';
import { addDocuments, addNote, createLoanApplication, finalizeDecision, generateDocumentRequirements, getApplication, getApplications, reviewApplicationByAdmin } from '../services/applicationService.js';
import { redactVerificationForApplicant } from '../services/documentVerificationService.js';
import { openDocumentFile } from '../services/fileStorageService.js';
import { listOffers, respondToOffer, submitOffer, suggestOffer } from '../services/offerService.js';
import { createDecisionLetter } from '../services/pdfService.js';
import { getAuditTrail, getDocumentFileRecord, verifyAuditTrail } from '../services/store.js';
import { simulate } from '../services/underwritingService.js';
import { adminReviewSchema, createApplicationSchema, financierDecisionSchema, noteSchema, offerResponseSchema, offerSchema, simulateSchema, EMPLOYMENT_TYPES, LOAN_TYPES } from '../validation/schemas.js';

const router = Router();
const applicant = authorizeRoles('applicant');
const staff = authorizeRoles('admin', 'financier');

const INTERNAL_ACTIONS = new Set(['added-note', 'reviewed-application']);

// What an applicant may see: full explainability and their own data, but no internal notes, tamper signals or fraud score.
function redactForApplicant(application) {
  const underwriting = application.underwriting
    ? (({ fraud, inputs, ...visible }) => ({ ...visible, inputs: inputs && { ...inputs, fraudScore: undefined } }))(application.underwriting)
    : null;

  return {
    ...application,
    notes: [],
    fraudScore: undefined,
    flags: (application.flags || []).filter((flag) => !flag.startsWith('Document fraud risk')),
    underwriting,
    checklist: (application.checklist || []).map((document) => ({ ...document, fileSha256: undefined, verification: redactVerificationForApplicant(document.verification) })),
    documents: undefined,
    auditTrail: (application.auditTrail || []).map(({ payload, ...event }) => (INTERNAL_ACTIONS.has(event.action) ? { ...event, message: 'Internal staff action' } : event))
  };
}

async function loadAuthorized(req) {
  const application = await getApplication(req.params.id);
  if (!application) throw new HttpError(404, 'Application not found');
  if (req.user.role === 'applicant' && application.applicantId !== req.user.id) throw new HttpError(403, 'Access denied');
  return application;
}

const present = (req, application) => (req.user.role === 'applicant' ? redactForApplicant(application) : application);

router.post('/generate-documents', authenticate, applicant, validate(z.object({ loanType: z.enum(LOAN_TYPES), employmentType: z.enum(EMPLOYMENT_TYPES) })), asyncHandler(async (req, res) => {
  res.json(generateDocumentRequirements(req.body));
}));

// Stateless what-if scoring for the simulator: same engine as the real decision, nothing is persisted.
router.post('/simulate', authenticate, authorizeRoles('applicant', 'financier', 'admin'), validate(simulateSchema), asyncHandler(async (req, res) => {
  res.json({ simulation: simulate(req.body) });
}));

const parseIdentityDetails = (req, _res, next) => {
  try {
    if (typeof req.body.identityDetails === 'string') {
      req.body.identityDetails = req.body.identityDetails ? JSON.parse(req.body.identityDetails) : {};
    }
    next();
  } catch {
    next(new HttpError(400, 'identityDetails must be valid JSON'));
  }
};

router.post('/', authenticate, applicant, uploadLimiter, upload.any(), uploadErrorHandler, parseIdentityDetails, validate(createApplicationSchema), asyncHandler(async (req, res) => {
  const application = await createLoanApplication(
    { ...req.body, applicantId: req.user.id, applicantEmail: req.user.email, applicantName: req.user.name },
    req.files || []
  );
  res.status(201).json({ application: redactForApplicant(application) });
}));

router.get('/my', authenticate, applicant, asyncHandler(async (req, res) => {
  const applications = await getApplications({ applicantId: req.user.id });
  res.json({ applications: applications.map(redactForApplicant) });
}));

router.get('/', authenticate, staff, asyncHandler(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 200, 500);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const filter = req.query.status ? { status: String(req.query.status) } : {};
  res.json({ applications: await getApplications(filter, { limit, offset }) });
}));

router.get('/:id', authenticate, asyncHandler(async (req, res) => {
  const application = await loadAuthorized(req);
  res.json({ application: present(req, application), documentCatalog: getDocumentCatalog(application.loanType, application.employmentType) });
}));

router.post('/:id/documents', authenticate, applicant, uploadLimiter, upload.any(), uploadErrorHandler, asyncHandler(async (req, res) => {
  const application = await addDocuments(req.params.id, req.files || [], { id: req.user.id, role: 'applicant' });
  res.json({ application: redactForApplicant(application) });
}));

router.get('/:id/documents/:docId/file', authenticate, asyncHandler(async (req, res) => {
  await loadAuthorized(req);
  const record = await getDocumentFileRecord(req.params.id, req.params.docId);
  const absolute = record && openDocumentFile(record.filePath);
  if (!absolute) throw new HttpError(404, 'Document file not found');
  res.setHeader('Content-Type', record.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', 'inline; filename="document"');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(absolute).pipe(res);
}));

router.patch('/:id/admin-review', authenticate, authorizeRoles('admin'), validate(adminReviewSchema), asyncHandler(async (req, res) => {
  res.json({ application: await reviewApplicationByAdmin(req.params.id, req.body, req.user) });
}));

router.patch('/:id/financier-decision', authenticate, authorizeRoles('financier'), validate(financierDecisionSchema), asyncHandler(async (req, res) => {
  res.json({ application: await finalizeDecision(req.params.id, req.body, req.user) });
}));

router.post('/:id/notes', authenticate, staff, validate(noteSchema), asyncHandler(async (req, res) => {
  res.json({ application: await addNote(req.params.id, req.body.note, req.user) });
}));

router.get('/:id/decision-letter', authenticate, asyncHandler(async (req, res) => {
  const application = await loadAuthorized(req);
  if (req.user.role === 'applicant' && !['sanctioned', 'conditional'].includes(application.status)) {
    throw new HttpError(403, 'Your sanction letter is available once the loan is sanctioned.');
  }

  const document = await createDecisionLetter(application);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename=loan-decision-${application.id}.pdf`);
  document.pipe(res);
}));

/* ---------------------------------------------------------------- audit */

router.get('/:id/audit', authenticate, asyncHandler(async (req, res) => {
  await loadAuthorized(req);
  const events = await getAuditTrail(req.params.id);
  const integrity = await verifyAuditTrail(req.params.id);
  const shaped = req.user.role === 'applicant'
    ? events.map(({ payload, ...event }) => (INTERNAL_ACTIONS.has(event.action) ? { ...event, message: 'Internal staff action' } : event))
    : events;
  res.json({ events: shaped, integrity });
}));

/* --------------------------------------------------------------- offers */

router.get('/:id/offers', authenticate, asyncHandler(async (req, res) => {
  await loadAuthorized(req);
  res.json({ offers: listOffers(req.params.id) });
}));

router.get('/:id/offers/suggestion', authenticate, authorizeRoles('financier'), asyncHandler(async (req, res) => {
  const application = await loadAuthorized(req);
  res.json({ suggestion: suggestOffer(application) });
}));

router.post('/:id/offers', authenticate, authorizeRoles('financier', 'applicant'), validate(offerSchema), asyncHandler(async (req, res) => {
  res.status(201).json({ offers: submitOffer(req.params.id, req.user, req.body) });
}));

router.post('/:id/offers/:offerId/respond', authenticate, authorizeRoles('financier', 'applicant'), validate(offerResponseSchema), asyncHandler(async (req, res) => {
  res.json({ offers: respondToOffer(req.params.id, req.params.offerId, req.user, req.body.action) });
}));

export default router;
