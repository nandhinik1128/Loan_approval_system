import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { closeDatabase, getDb, openDatabase } from '../db/connection.js';
import { AUDIT_TRIGGERS_SQL } from '../db/schema.js';
import { appendAudit, getAuditHead, listAudit, mapAuditRow, verifyChain } from './auditService.js';

// Public contract is unchanged from the Mongo/in-memory version: same function names, same camelCase
// object shapes (id/_id, checklist/documents, notes, auditTrail), same async signatures.
// Internally everything now goes through a relational schema inside SQLite transactions.

const nowIso = () => new Date().toISOString();
const newId = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const toJson = (value) => (value === undefined || value === null ? null : JSON.stringify(value));
const fromJson = (text, fallback) => {
  if (text === null || text === undefined || text === '') return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
};

/* ------------------------------------------------------------------ users */

const USER_UPDATABLE = {
  name: 'name',
  phone: 'phone',
  passwordHash: 'password_hash',
  role: 'role',
  tokenVersion: 'token_version',
  failedLogins: 'failed_logins',
  lockedUntil: 'locked_until',
  otpHash: 'otp_hash',
  otpExpiresAt: 'otp_expires_at',
  otpAttempts: 'otp_attempts',
  passwordResetAt: 'password_reset_at'
};

const dateToDb = (value) => (value instanceof Date ? value.toISOString() : value ?? null);

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    _id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    passwordHash: row.password_hash,
    tokenVersion: row.token_version,
    failedLogins: row.failed_logins,
    lockedUntil: row.locked_until,
    otpHash: row.otp_hash,
    otpExpiresAt: row.otp_expires_at,
    otpAttempts: row.otp_attempts,
    passwordResetAt: row.password_reset_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function connectStore() {
  openDatabase(env.dbPath);
  return { adapter: 'sqlite', path: env.dbPath };
}

export async function createUser(payload) {
  const db = getDb();
  const id = newId('user');
  const timestamp = nowIso();
  const passwordHash = await bcrypt.hash(payload.password, env.bcryptRounds);

  // Explicit field list: unknown keys in `payload` (the old `...payload` spread) can never reach the table.
  db.prepare(
    `INSERT INTO users (id, name, email, phone, password_hash, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, payload.name, String(payload.email).toLowerCase(), payload.phone ?? null, passwordHash, payload.role || 'applicant', timestamp, timestamp);

  return findUserById(id);
}

export async function seedUser(user) {
  const existing = await findUserByEmail(user.email);
  return existing || createUser(user);
}

export async function listUsers() {
  return getDb().prepare('SELECT * FROM users ORDER BY created_at ASC').all().map(mapUser);
}

export async function findUserByEmail(email) {
  if (!email) return null;
  return mapUser(getDb().prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(String(email)));
}

export async function findUserById(userId) {
  if (!userId) return null;
  return mapUser(getDb().prepare('SELECT * FROM users WHERE id = ?').get(String(userId)));
}

export async function updateUser(userId, updates) {
  const db = getDb();
  const assignments = [];
  const values = [];

  for (const [key, column] of Object.entries(USER_UPDATABLE)) {
    if (key in updates) {
      assignments.push(`${column} = ?`);
      values.push(dateToDb(updates[key]));
    }
  }

  if (!assignments.length) return findUserById(userId);

  assignments.push('updated_at = ?');
  values.push(nowIso(), String(userId));
  db.prepare(`UPDATE users SET ${assignments.join(', ')} WHERE id = ?`).run(...values);
  return findUserById(userId);
}

export async function comparePassword(password, hash) {
  return bcrypt.compare(password, hash);
}

/* ----------------------------------------------------------- applications */

// camelCase field -> [column, kind]
const APPLICATION_FIELDS = {
  applicantId: ['applicant_id', 'text'],
  applicantEmail: ['applicant_email', 'text'],
  applicantName: ['applicant_name', 'text'],
  loanType: ['loan_type', 'text'],
  employmentType: ['employment_type', 'text'],
  requestedAmount: ['requested_amount', 'number'],
  monthlyIncome: ['monthly_income', 'number'],
  monthlyObligations: ['monthly_obligations', 'number'],
  creditScore: ['credit_score', 'number'],
  tenureMonths: ['tenure_months', 'number'],
  interestRate: ['interest_rate', 'number'],
  propertyValue: ['property_value', 'number'],
  identityDetails: ['identity_details', 'json'],
  status: ['status', 'text'],
  adminRecommendation: ['admin_recommendation', 'text'],
  financierDecision: ['financier_decision', 'text'],
  riskScore: ['risk_score', 'number'],
  riskBand: ['risk_band', 'text'],
  pd: ['pd', 'number'],
  fraudScore: ['fraud_score', 'number'],
  modelVersion: ['model_version', 'text'],
  debtToIncome: ['debt_to_income', 'number'],
  flags: ['flags', 'json'],
  decisionSummary: ['decision_summary', 'json'],
  underwriting: ['underwriting', 'json']
};

const FILTERABLE = new Set(['applicantId', 'status', 'loanType', 'financierDecision', 'adminRecommendation']);

function encodeField(kind, value) {
  if (kind === 'json') return toJson(value);
  if (kind === 'number') return value === undefined || value === null || Number.isNaN(Number(value)) ? null : Number(value);
  return value ?? null;
}

function mapDocument(row) {
  return {
    id: row.doc_id,
    groupTitle: row.group_title,
    label: row.label,
    required: Boolean(row.required),
    optional: Boolean(row.optional),
    instructions: row.instructions,
    filenameHint: row.filename_hint,
    allowedFormats: fromJson(row.allowed_formats, []),
    maxSizeMb: row.max_size_mb,
    status: row.status,
    flagReasons: fromJson(row.flag_reasons, []),
    uploadedAt: row.uploaded_at,
    originalName: row.original_name,
    mimeType: row.mime_type,
    fileSize: row.file_size,
    fileSha256: row.file_sha256,
    hasFile: Boolean(row.file_path),
    verification: fromJson(row.verification, null)
  };
}

function mapNote(row) {
  return { id: row.id, actorRole: row.actor_role, message: row.message, createdAt: row.created_at };
}

function mapApplication(row, children) {
  if (!row) return null;
  const checklist = children.documents;
  return {
    id: row.id,
    _id: row.id,
    applicantId: row.applicant_id,
    applicantEmail: row.applicant_email,
    applicantName: row.applicant_name,
    loanType: row.loan_type,
    employmentType: row.employment_type,
    requestedAmount: row.requested_amount,
    monthlyIncome: row.monthly_income,
    monthlyObligations: row.monthly_obligations,
    creditScore: row.credit_score,
    tenureMonths: row.tenure_months,
    interestRate: row.interest_rate,
    propertyValue: row.property_value,
    identityDetails: fromJson(row.identity_details, {}),
    status: row.status,
    adminRecommendation: row.admin_recommendation,
    financierDecision: row.financier_decision,
    riskScore: row.risk_score,
    riskBand: row.risk_band,
    pd: row.pd,
    fraudScore: row.fraud_score,
    modelVersion: row.model_version,
    debtToIncome: row.debt_to_income,
    flags: fromJson(row.flags, []),
    decisionSummary: fromJson(row.decision_summary, {}),
    underwriting: fromJson(row.underwriting, null),
    documents: checklist,
    checklist,
    notes: children.notes,
    auditTrail: children.audit,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// Batch-loads child rows for many applications with three queries instead of 3N.
function loadChildren(db, ids) {
  const result = new Map(ids.map((id) => [id, { documents: [], notes: [], audit: [] }]));
  if (!ids.length) return result;

  const marks = ids.map(() => '?').join(',');
  for (const row of db.prepare(`SELECT * FROM application_documents WHERE application_id IN (${marks}) ORDER BY position ASC`).all(...ids)) {
    result.get(row.application_id).documents.push(mapDocument(row));
  }
  for (const row of db.prepare(`SELECT * FROM notes WHERE application_id IN (${marks}) ORDER BY created_at DESC, rowid DESC`).all(...ids)) {
    result.get(row.application_id).notes.push(mapNote(row));
  }
  for (const row of db.prepare(`SELECT * FROM audit_log WHERE application_id IN (${marks}) ORDER BY seq ASC`).all(...ids)) {
    result.get(row.application_id).audit.push(mapAuditRow(row));
  }
  return result;
}

function upsertDocuments(db, applicationId, checklist) {
  const statement = db.prepare(
    `INSERT INTO application_documents
       (application_id, doc_id, position, group_title, label, required, optional, instructions, filename_hint,
        allowed_formats, max_size_mb, status, flag_reasons, uploaded_at, original_name, mime_type, file_size,
        file_sha256, file_path, verification)
     VALUES (@applicationId, @docId, @position, @groupTitle, @label, @required, @optional, @instructions, @filenameHint,
        @allowedFormats, @maxSizeMb, @status, @flagReasons, @uploadedAt, @originalName, @mimeType, @fileSize,
        @fileSha256, @filePath, @verification)
     ON CONFLICT (application_id, doc_id) DO UPDATE SET
       position = excluded.position,
       group_title = excluded.group_title,
       label = excluded.label,
       required = excluded.required,
       optional = excluded.optional,
       instructions = excluded.instructions,
       filename_hint = excluded.filename_hint,
       allowed_formats = excluded.allowed_formats,
       max_size_mb = excluded.max_size_mb,
       status = excluded.status,
       flag_reasons = excluded.flag_reasons,
       uploaded_at = COALESCE(excluded.uploaded_at, application_documents.uploaded_at),
       original_name = COALESCE(excluded.original_name, application_documents.original_name),
       mime_type = COALESCE(excluded.mime_type, application_documents.mime_type),
       file_size = COALESCE(excluded.file_size, application_documents.file_size),
       file_sha256 = COALESCE(excluded.file_sha256, application_documents.file_sha256),
       file_path = COALESCE(excluded.file_path, application_documents.file_path),
       verification = COALESCE(excluded.verification, application_documents.verification)`
  );

  checklist.forEach((item, index) => {
    statement.run({
      applicationId,
      docId: item.id,
      position: index,
      groupTitle: item.groupTitle ?? null,
      label: item.label,
      required: item.required ? 1 : 0,
      optional: item.optional ? 1 : 0,
      instructions: item.instructions ?? null,
      filenameHint: item.filenameHint ?? null,
      allowedFormats: toJson(item.allowedFormats ?? []),
      maxSizeMb: item.maxSizeMb ?? null,
      status: item.status || 'missing',
      flagReasons: toJson(item.flagReasons ?? []),
      uploadedAt: item.uploadedAt ?? null,
      originalName: item.originalName ?? null,
      mimeType: item.mimeType ?? null,
      fileSize: item.fileSize ?? null,
      fileSha256: item.fileSha256 ?? null,
      filePath: item.filePath ?? null,
      verification: item.verification === undefined ? null : toJson(item.verification)
    });
  });
}

function insertMissingNotes(db, applicationId, notes) {
  const exists = db.prepare('SELECT 1 FROM notes WHERE id = ?');
  const insert = db.prepare('INSERT INTO notes (id, application_id, actor_role, message, created_at) VALUES (?, ?, ?, ?, ?)');
  // Callers pass newest-first arrays; insert oldest-first so rowid order matches chronology.
  [...notes].reverse().forEach((note) => {
    const id = note.id || newId('note');
    if (exists.get(id)) return;
    insert.run(id, applicationId, note.actorRole || note.authorRole || 'system', note.message, note.createdAt || nowIso());
  });
}

export async function createApplication(payload) {
  const db = getDb();
  const id = newId('app');
  const timestamp = nowIso();

  db.transaction(() => {
    const columns = ['id', 'created_at', 'updated_at'];
    const values = [id, timestamp, timestamp];
    for (const [field, [column, kind]] of Object.entries(APPLICATION_FIELDS)) {
      if (payload[field] !== undefined) {
        columns.push(column);
        values.push(encodeField(kind, payload[field]));
      }
    }
    db.prepare(`INSERT INTO applications (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...values);

    const checklist = payload.checklist || payload.documents || [];
    upsertDocuments(db, id, checklist);
    insertMissingNotes(db, id, payload.notes || []);

    for (const event of payload.auditTrail || []) {
      appendAudit(db, {
        applicationId: id,
        actorId: event.actorId ?? payload.applicantId ?? null,
        actorRole: event.actorRole,
        action: event.action,
        message: event.message,
        payload: event.payload
      });
    }
  })();

  return findApplicationById(id);
}

export function findApplicationSync(applicationId) {
  if (!applicationId) return null;
  const db = getDb();
  const row = db.prepare('SELECT * FROM applications WHERE id = ?').get(String(applicationId));
  if (!row) return null;
  return mapApplication(row, loadChildren(db, [row.id]).get(row.id));
}

export async function findApplicationById(applicationId) {
  return findApplicationSync(applicationId);
}

export async function listApplications(filter = {}, { limit = 500, offset = 0 } = {}) {
  const db = getDb();
  const clauses = [];
  const values = [];

  for (const [key, value] of Object.entries(filter)) {
    if (!FILTERABLE.has(key)) {
      throw new Error(`Unsupported application filter: ${key}`);
    }
    clauses.push(`${APPLICATION_FIELDS[key][0]} = ?`);
    values.push(value);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM applications ${where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`).all(...values, limit, offset);
  const children = loadChildren(db, rows.map((row) => row.id));
  return rows.map((row) => mapApplication(row, children.get(row.id)));
}

// Synchronous body so callers (e.g. the offer workflow) can compose several writes plus audit events in ONE transaction.
export function updateApplicationSync(applicationId, updates) {
  const db = getDb();
  const existing = db.prepare('SELECT id FROM applications WHERE id = ?').get(String(applicationId));
  if (!existing) return false;

  const assignments = [];
  const values = [];
  for (const [field, [column, kind]] of Object.entries(APPLICATION_FIELDS)) {
    if (field in updates) {
      assignments.push(`${column} = ?`);
      values.push(encodeField(kind, updates[field]));
    }
  }
  assignments.push('updated_at = ?');
  values.push(nowIso(), existing.id);
  db.prepare(`UPDATE applications SET ${assignments.join(', ')} WHERE id = ?`).run(...values);

  const checklist = updates.checklist || updates.documents;
  if (checklist) upsertDocuments(db, existing.id, checklist);
  if (updates.notes) insertMissingNotes(db, existing.id, updates.notes);

  // Back-compat shim: legacy callers pass the *entire* auditTrail array with new entries appended.
  // Only the tail beyond what is already stored is appended - history is never rewritten.
  if (updates.auditTrail) {
    const stored = db.prepare('SELECT COUNT(*) AS count FROM audit_log WHERE application_id = ?').get(existing.id).count;
    for (const event of updates.auditTrail.slice(stored)) {
      appendAudit(db, {
        applicationId: existing.id,
        actorId: event.actorId ?? null,
        actorRole: event.actorRole,
        action: event.action,
        message: event.message,
        payload: event.payload
      });
    }
  }
  return true;
}

export async function updateApplication(applicationId, updates) {
  const found = getDb().transaction(() => updateApplicationSync(applicationId, updates))();
  return found ? findApplicationById(applicationId) : null;
}

/* -------------------------------------------------- new relational helpers */

// Run several store operations atomically (used by the offer workflow so a state change and its audit event commit together).
export function withTransaction(callback) {
  const db = getDb();
  return db.transaction(callback)(db);
}

export function recordAudit(event, db = getDb()) {
  return appendAudit(db, event);
}

export async function getAuditTrail(applicationId) {
  return listAudit(getDb(), applicationId);
}

export async function verifyAuditTrail(applicationId) {
  return verifyChain(getDb(), applicationId);
}

export function currentAuditHead(applicationId, db = getDb()) {
  return getAuditHead(db, applicationId);
}

export async function getDocumentFileRecord(applicationId, docId) {
  const row = getDb()
    .prepare('SELECT file_path, original_name, mime_type FROM application_documents WHERE application_id = ? AND doc_id = ?')
    .get(String(applicationId), String(docId));
  return row && row.file_path ? { filePath: row.file_path, originalName: row.original_name, mimeType: row.mime_type } : null;
}

export async function findDuplicateFileHashes(fileHash, excludeApplicationId) {
  return getDb()
    .prepare(
      `SELECT d.application_id AS applicationId, d.doc_id AS docId, a.applicant_id AS applicantId
         FROM application_documents d JOIN applications a ON a.id = d.application_id
        WHERE d.file_sha256 = ? AND d.application_id != ?`
    )
    .all(fileHash, String(excludeApplicationId || ''));
}

export async function resetStore() {
  const db = getDb();
  db.transaction(() => {
    // The append-only triggers are lifted only for this explicit test/admin helper, then restored.
    db.exec('DROP TRIGGER IF EXISTS audit_log_no_update; DROP TRIGGER IF EXISTS audit_log_no_delete;');
    for (const table of ['sanction_letters', 'offers', 'notes', 'audit_log', 'application_documents', 'applications', 'users']) {
      db.exec(`DELETE FROM ${table}`);
    }
    db.exec(AUDIT_TRIGGERS_SQL);
  })();
}

export function shutdownStore() {
  closeDatabase();
}
