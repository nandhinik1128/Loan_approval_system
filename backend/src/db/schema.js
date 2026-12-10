// Relational schema, versioned with SQLite's PRAGMA user_version.
// The DDL deliberately sticks to portable SQL so moving to PostgreSQL is mechanical:
//   TEXT ids -> UUID, REAL money -> NUMERIC(14,2), TEXT json -> JSONB, TEXT timestamps -> TIMESTAMPTZ.

const MIGRATION_1 = `
CREATE TABLE users (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone          TEXT,
  password_hash  TEXT NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('applicant', 'admin', 'financier')),
  token_version  INTEGER NOT NULL DEFAULT 0,      -- bump to revoke every JWT issued earlier (real logout)
  failed_logins  INTEGER NOT NULL DEFAULT 0,
  locked_until   TEXT,
  otp_hash       TEXT,                            -- OTPs are stored hashed, never in plain text
  otp_expires_at TEXT,
  otp_attempts   INTEGER NOT NULL DEFAULT 0,
  password_reset_at TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE applications (
  id                   TEXT PRIMARY KEY,
  applicant_id         TEXT NOT NULL REFERENCES users(id),
  applicant_email      TEXT NOT NULL,
  applicant_name       TEXT NOT NULL,
  loan_type            TEXT NOT NULL,
  employment_type      TEXT NOT NULL,
  requested_amount     REAL NOT NULL CHECK (requested_amount > 0),
  monthly_income       REAL NOT NULL CHECK (monthly_income >= 0),
  monthly_obligations  REAL NOT NULL DEFAULT 0 CHECK (monthly_obligations >= 0),
  credit_score         INTEGER NOT NULL,
  tenure_months        INTEGER NOT NULL CHECK (tenure_months > 0),
  interest_rate        REAL NOT NULL,
  property_value       REAL NOT NULL DEFAULT 0,
  identity_details     TEXT NOT NULL DEFAULT '{}',
  status               TEXT NOT NULL,
  admin_recommendation TEXT NOT NULL DEFAULT 'PENDING',
  financier_decision   TEXT NOT NULL DEFAULT 'PENDING',
  -- denormalised, indexed copies of the hottest underwriting outputs (analytics reads these without parsing JSON)
  risk_score           REAL,
  risk_band            TEXT,
  pd                   REAL,
  fraud_score          REAL,
  model_version        TEXT,
  debt_to_income       REAL,
  flags                TEXT NOT NULL DEFAULT '[]',
  decision_summary     TEXT NOT NULL DEFAULT '{}',
  underwriting         TEXT,                       -- full explainability snapshot (rules, SHAP contributions, path to approval)
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE INDEX idx_applications_applicant ON applications(applicant_id);
CREATE INDEX idx_applications_status    ON applications(status);
CREATE INDEX idx_applications_created   ON applications(created_at);

CREATE TABLE application_documents (
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  doc_id         TEXT NOT NULL,
  position       INTEGER NOT NULL,
  group_title    TEXT,
  label          TEXT NOT NULL,
  required       INTEGER NOT NULL DEFAULT 1,
  optional       INTEGER NOT NULL DEFAULT 0,
  instructions   TEXT,
  filename_hint  TEXT,
  allowed_formats TEXT NOT NULL DEFAULT '[]',
  max_size_mb    REAL,
  status         TEXT NOT NULL DEFAULT 'missing',
  flag_reasons   TEXT NOT NULL DEFAULT '[]',
  uploaded_at    TEXT,
  original_name  TEXT,
  mime_type      TEXT,
  file_size      INTEGER,
  file_sha256    TEXT,
  file_path      TEXT,                            -- relative to UPLOAD_DIR, server-generated, never user-controlled
  verification   TEXT,                            -- OCR extraction + fraud signals (JSON)
  PRIMARY KEY (application_id, doc_id)
);
CREATE INDEX idx_documents_sha ON application_documents(file_sha256);

CREATE TABLE notes (
  id             TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  actor_role     TEXT NOT NULL,
  message        TEXT NOT NULL,
  created_at     TEXT NOT NULL
);
CREATE INDEX idx_notes_application ON notes(application_id);

CREATE TABLE audit_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id TEXT NOT NULL,
  seq            INTEGER NOT NULL,
  actor_id       TEXT,
  actor_role     TEXT NOT NULL,
  action         TEXT NOT NULL,
  message        TEXT NOT NULL DEFAULT '',
  payload        TEXT,
  created_at     TEXT NOT NULL,
  prev_hash      TEXT NOT NULL,
  hash           TEXT NOT NULL,
  UNIQUE (application_id, seq)
);

CREATE TABLE offers (
  id              TEXT PRIMARY KEY,
  application_id  TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  version         INTEGER NOT NULL,
  parent_offer_id TEXT REFERENCES offers(id),
  proposed_by_role TEXT NOT NULL CHECK (proposed_by_role IN ('financier', 'applicant')),
  proposed_by_id  TEXT NOT NULL,
  amount          REAL NOT NULL CHECK (amount > 0),
  interest_rate   REAL NOT NULL,
  tenure_months   INTEGER NOT NULL CHECK (tenure_months > 0),
  emi             REAL NOT NULL,
  foir            REAL NOT NULL,
  pd              REAL,
  message         TEXT,
  conditions      TEXT NOT NULL DEFAULT '[]',
  status          TEXT NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'COUNTERED', 'EXPIRED', 'WITHDRAWN')),
  expires_at      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  responded_at    TEXT,
  responded_by_id TEXT
);
-- Database-level invariant: at most one open offer per application, no matter how many API workers race.
CREATE UNIQUE INDEX idx_one_pending_offer ON offers(application_id) WHERE status = 'PENDING';

CREATE TABLE sanction_letters (
  id             TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  terms          TEXT NOT NULL,
  hash           TEXT NOT NULL,
  audit_seq      INTEGER NOT NULL,
  audit_head     TEXT NOT NULL,
  issued_at      TEXT NOT NULL,
  UNIQUE (application_id, hash)
);
`;

// Append-only enforcement lives in the database, so a bug (or a malicious query) in the API layer cannot rewrite history.
export const AUDIT_TRIGGERS_SQL = `
CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
`;

export const migrations = [
  { version: 1, sql: `${MIGRATION_1}\n${AUDIT_TRIGGERS_SQL}` }
];
