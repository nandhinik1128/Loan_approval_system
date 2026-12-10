import crypto from 'node:crypto';

// Tamper-evident audit trail: every event stores sha256(prevHash | canonical(event)).
// Editing, deleting or re-ordering any historical row changes its hash and breaks every hash after it.
// SQLite triggers (see db/schema.js) additionally forbid UPDATE/DELETE on the table.

export function canonicalize(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value === undefined ? null : value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`).join(',')}}`;
}

export function computeAuditHash(prevHash, record) {
  return crypto.createHash('sha256').update(`${prevHash}|${canonicalize(record)}`).digest('hex');
}

const genesisHash = (applicationId) => `GENESIS:${applicationId}`;

function toRecord(row, payload) {
  return {
    applicationId: row.application_id,
    seq: row.seq,
    actorId: row.actor_id ?? null,
    actorRole: row.actor_role,
    action: row.action,
    message: row.message ?? '',
    payload: payload ?? null,
    createdAt: row.created_at
  };
}

// `db` is passed in (instead of imported) so callers can append inside their own transaction.
export function appendAudit(db, { applicationId, actorId = null, actorRole, action, message = '', payload = null }) {
  const last = db.prepare('SELECT seq, hash FROM audit_log WHERE application_id = ? ORDER BY seq DESC LIMIT 1').get(applicationId);
  const seq = last ? last.seq + 1 : 1;
  const prevHash = last ? last.hash : genesisHash(applicationId);
  const createdAt = new Date().toISOString();

  const record = { applicationId, seq, actorId, actorRole, action, message, payload, createdAt };
  const hash = computeAuditHash(prevHash, record);

  db.prepare(
    `INSERT INTO audit_log (application_id, seq, actor_id, actor_role, action, message, payload, created_at, prev_hash, hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(applicationId, seq, actorId, actorRole, action, message, payload ? JSON.stringify(payload) : null, createdAt, prevHash, hash);

  return { seq, hash, prevHash, createdAt };
}

export function listAudit(db, applicationId) {
  return db
    .prepare('SELECT * FROM audit_log WHERE application_id = ? ORDER BY seq ASC')
    .all(applicationId)
    .map(mapAuditRow);
}

export function mapAuditRow(row) {
  return {
    seq: row.seq,
    actorId: row.actor_id,
    actorRole: row.actor_role,
    action: row.action,
    message: row.message,
    payload: row.payload ? JSON.parse(row.payload) : null,
    createdAt: row.created_at,
    prevHash: row.prev_hash,
    hash: row.hash
  };
}

export function getAuditHead(db, applicationId) {
  const row = db.prepare('SELECT seq, hash FROM audit_log WHERE application_id = ? ORDER BY seq DESC LIMIT 1').get(applicationId);
  return row ? { seq: row.seq, hash: row.hash } : { seq: 0, hash: genesisHash(applicationId) };
}

// Re-walks the chain from genesis. Returns the first broken sequence number, if any.
export function verifyChain(db, applicationId) {
  const rows = db.prepare('SELECT * FROM audit_log WHERE application_id = ? ORDER BY seq ASC').all(applicationId);
  let expectedPrev = genesisHash(applicationId);
  let expectedSeq = 1;

  for (const row of rows) {
    if (row.seq !== expectedSeq) {
      return { valid: false, length: rows.length, brokenAtSeq: expectedSeq, reason: 'Sequence gap: an event was removed or re-ordered.' };
    }
    if (row.prev_hash !== expectedPrev) {
      return { valid: false, length: rows.length, brokenAtSeq: row.seq, reason: 'Hash link does not match the previous event.' };
    }
    const payload = row.payload ? JSON.parse(row.payload) : null;
    const recomputed = computeAuditHash(row.prev_hash, toRecord(row, payload));
    if (recomputed !== row.hash) {
      return { valid: false, length: rows.length, brokenAtSeq: row.seq, reason: 'Event contents were modified after being recorded.' };
    }
    expectedPrev = row.hash;
    expectedSeq += 1;
  }

  return { valid: true, length: rows.length, headHash: expectedPrev, headSeq: rows.length };
}
