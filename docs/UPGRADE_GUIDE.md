# Loan Approval System v2: Upgrade Guide and Interview Playbook

Every file named below is a complete replacement or a new file in this repository. Nothing here is a snippet you have to merge by hand. Each phase starts with the concept, then points to the finished code.

Run it: `npm install && cp .env.example .env && npm run dev`. Demo logins are in the README. Verify it: `npm test --workspace backend` (63 tests) and `node frontend/scripts/checkParity.mjs`.

---

## 0. What your original project was, and what was wrong with it

| Original | Problem an interviewer will probe | v2 answer |
|---|---|---|
| `store.js` in-memory or Mongo-or-memory fallback | Data lost on restart; no transactions; audit trail was a mutable array | SQLite with migrations, transactions, append-only hash-chained audit |
| `scores.js` weighted-sum "risk score" | Arbitrary weights, no explanation, no probability | Hybrid engine: rules + logistic-regression PD + exact SHAP + counterfactuals |
| `upload.js` trusted file extension and name | Spoofable, no content inspection | Magic-byte sniffing, PDF/EXIF metadata forensics, OCR, cross-validation |
| Signup accepted `role` from the client | Anyone could register as admin (privilege escalation) | Staff signup requires invite code; server-side role checks everywhere |
| Plain 7-day JWT, no logout | A stolen token is valid for a week | HS256 pinned, 1h expiry, `tokenVersion` revocation, lockout, rate limits |
| Filename-hint rule bug | A correctly named file (`<id>.pdf`) was flagged because the label slug differed | Accepts the doc id or the label slug |

---

## Phase 1: Architecture and database

### Concept
Keep the **API contract** and swap what is underneath. `store.js` keeps its async method names (`createApplication`, `listApplications`, `updateApplication` ...), so routes and the frontend did not need to know the storage engine changed. That is the repository pattern, and it is how you migrate without a big-bang rewrite.

### Schema (`backend/src/db/schema.js`, migration 1)
Tables: `users`, `applications`, `application_documents`, `notes`, `audit_log`, `offers`, `sanction_letters`.

- Versioned migrations via `PRAGMA user_version`, so upgrades are ordered and idempotent.
- Foreign keys on, WAL journal on.
- `idx_one_pending_offer` is a **partial unique index** (`WHERE status='PENDING'`). The database itself guarantees one live offer per application, even under concurrent requests.
- Child rows (documents, notes, audit) are normalized and batch-loaded, then reassembled into the same application object shape the frontend already consumed. This avoids the N+1 query trap.
- Portability: TEXT ids become UUID, REAL becomes NUMERIC (or integer paise), JSON becomes JSONB. Only `json_extract` and `strftime` in `analyticsService.js` need Postgres equivalents (`->>`, `to_char`).

### Tamper-evident audit log (`services/auditService.js`)
```
hash_n = sha256( hash_(n-1) | canonical_json(event_n) )      genesis = "GENESIS:<applicationId>"
```
- SQLite **triggers** reject `UPDATE` and `DELETE` on `audit_log`, so history is append-only at the database level.
- `verifyChain` replays the chain and reports the first broken `seq` and why: a gap, a broken link, or modified content.
- Why hash-chain instead of just "don't delete rows"? An attacker with raw DB access can drop the triggers. Editing any past row then breaks every later hash, so tampering is detectable. The tests do exactly this: drop the trigger, edit a row, and assert detection.

### Other architecture changes
- `middleware/validate.js` + `validation/schemas.js`: zod on every route; failures return `422` with per-field details.
- `middleware/security.js`: helmet, rate limiters (login, OTP, upload, public verify).
- `middleware/error handler`: a central handler, so stack traces never leak.
- `services/applicationService.js`: all business logic lives in services; routes only do HTTP.

---

## Phase 2: AI scoring, explainability, fraud

### 2.1 Hybrid decision engine (`backend/src/ml/decisionEngine.js`)
Three layers, deliberately in this order:

1. **Hard policy rules** (FOIR cap, credit floor, LTV, income multiple, tenure, age 21–70 at maturity). Any breach means DECLINE. Regulators, not models, own these limits.
2. **ML probability of default** (logistic regression, 10 features, protected attributes excluded).
3. **Combiner**: approve when PD ≤ 10%, decline when PD > 22%, otherwise REFER. Soft-rule breaches or a fraud score ≥ 60 downgrade to REFER.

The output is a **recommendation**. A human financier signs, and every override requires a written reason of at least 15 characters. That keeps a human accountable and also yields model-governance data: the dashboard reports the engine-vs-human override rate.

### 2.2 Exact SHAP for a linear model (`ml/scoringModel.js`)
For logistic regression the SHAP value in log-odds space is closed-form:

```
phi_j = beta_j * (x_j - E[x_j])        and        logit(x) = baseline_logit + sum_j phi_j
```
So the contributions add up exactly (a test asserts this). Percentage-point impact on PD is allocated in proportion to each |phi_j|. Each one becomes a sentence like *"Your loan covering 71% of the collateral raised the estimated default risk by 1.8 percentage points."*

Training lives in `ml/train_model.py` (30k synthetic rows, 10.8% default rate, AUC ≈ 0.83 against a gradient-boosting benchmark). It exports `model.json`, which Node scores in pure JS. There is no Python at runtime.

### 2.3 Path to Approval (`ml/pathToApproval.js`)
A **counterfactual explanation** (Wachter et al., 2017): the smallest realistic change that flips the outcome. It searches these levers:

- Loan amount, found by bisection.
- Tenure.
- Obligations paid down.
- Credit score improvement.
- Credit-aware combinations of the above.

Options are ranked by effort, and each one is verified by calling the same `evaluate()`. Verification is why the advice cannot contradict the decision. Document and fraud issues are reported as *prerequisites*, not levers.

### 2.4 Document verification (`services/documentVerificationService.js`, `ocrService.js`)
Pipeline per upload:

1. **Magic bytes** (PDF/JPEG/PNG) vs the claimed MIME type, which catches renamed files.
2. **Metadata forensics**: PDF producer and creator (editing tools such as Photoshop or online editors), modified-after-created, future dates, stripped metadata (`pdfjs-dist`); EXIF via `exifr`.
3. **Text**: PDF text layer first, Tesseract OCR only for images (lazy worker, timeout, graceful degrade).
4. **Content checks**: Aadhaar Verhoeff checksum, PAN format and holder type (stored masked), DOB match, payslip income vs declared income.
5. **Cross-validation**: Jaro-Winkler fuzzy name match against the Aadhaar and PAN names you declared.
6. **Duplicates**: SHA-256 across applicants (high severity), your own earlier applications (low), the same file reused for two document types (medium).

Signals carry a severity and a category (`integrity`, `consistency`, `content`). **Applicants never see tamper evidence or the fraud score**, only consistency and content messages. Revealing detection logic teaches fraudsters how to evade it. This is enforced in the API (`redactForApplicant`) and tested.

---

## Phase 3: Frontend and workflows

| File | What it does |
|---|---|
| `utils/finance.js` | Byte-for-byte mirror of the server's EMI and amortization maths. `scripts/checkParity.mjs` proves 100 scenarios match. |
| `components/LoanSimulator.jsx` | Sliders recompute EMI, FOIR gauge and schedule **instantly in the browser**. A debounced (350 ms) call to `POST /applications/simulate` fetches PD, SHAP and Path to Approval, with a sequence ticket so stale responses are ignored. |
| `components/ExplanationPanel.jsx` | SHAP bars (direction is also written as ▲/▼ and text, never colour alone), rule list, Path to Approval with "try this in the simulator". |
| `components/OfferNegotiation.jsx` | Counter-offer timeline. The financier can prefill AI-suggested terms. |
| `components/AuditTimeline.jsx` | Event timeline with short hashes and a "Verify integrity" button. |
| `components/AnalyticsCharts.jsx` | Funnel, PD histogram, risk bands, fraud levels, monthly volume, product mix, engine-vs-human agreement. Each chart has a Table toggle for accessibility. Colours were checked with a colour-blind-safety validator against the panel surface. |
| `components/DocumentChecklist.jsx` | Per-document verification status, signals and extracted fields (staff only). |
| `pages/VerifyPage.jsx` | Public page opened by the QR code. |
| `pages/dashboards/*` | Applicant, Financier and Admin rewritten. |

Bundle: dashboards are lazy-loaded, so the entry chunk is about 95 kB gzipped.

### Counter-offer state machine (`services/offerService.js`)
`PENDING → ACCEPTED | REJECTED | COUNTERED | EXPIRED | WITHDRAWN`

- Only the party that did *not* propose may respond.
- Maximum 5 versions and a 7-day TTL.
- Every version is re-scored by the same engine. Hard-policy breaches and below-floor rates are rejected with `422`.
- An applicant cannot counter above the requested amount.
- Accept, reject and counter each run in one DB transaction together with their audit event.

### Sanction letter (`services/pdfService.js`)
- PDFKit letter with the full amortization schedule. The EMI is a whole rupee and the final instalment absorbs rounding, so the balance lands on exactly zero.
- QR points to `PUBLIC_URL/verify/<appId>/<seal>`, where `seal = HMAC-SHA256(canonical terms)`.
- The public endpoint returns `VALID`, `SUPERSEDED`, `TAMPERED`, `AUDIT_BROKEN` or `NOT_FOUND`, and only a masked holder name.

---

## Security hardening checklist (all covered by tests)

- Role escalation at signup closed (invite code). Weak passwords rejected with `422`.
- JWT pinned to HS256 (alg-none rejected); `tokenVersion` makes logout and password reset real revocation.
- Account lockout after 5 failures for 15 minutes; login is timing-equalised; no account enumeration on login or forgot-password.
- OTP stored as an HMAC, attempt-limited, single-use.
- Uploads: Multer 2, size and count limits, MIME allowlist, magic-byte check, server-generated file names, path-traversal guard.
- IDOR: applicants can only read their own applications; staff routes are role-gated.
- Governance: sanctioning against a DECLINE recommendation needs an override reason.

---

## Interview talking points

**30-second pitch.** "It's a loan platform where every decision is explainable, every document is machine-checked, and every state change is cryptographically chained. A hybrid engine uses hard bank rules for compliance and a logistic-regression PD for risk. It gives exact SHAP reasons and a counterfactual 'path to approval', and a human signs the final call."

**Why logistic regression, not XGBoost?**
Credit is a regulated domain. Adverse-action rules require specific, truthful reasons, and a linear model gives *exact* SHAP, monotonic behaviour and a calibrated probability. I benchmarked a gradient-boosting model, and the AUC gap did not justify losing exactness. With real data I would keep the GBM as a challenger model and use TreeSHAP.

**Is the model accurate?** (Be upfront about this.)
It is trained on synthetic data, so the AUC shows the pipeline recovers the generating process, not real-world power. The architecture (feature builder, exact SHAP, thresholds, governance stats) is the real contribution, and `train_model.py --csv` accepts real data. I'd rather state that limit myself than have an interviewer find it.

**Why rules before ML?**
Policy limits are non-negotiable and auditable; a model can be wrong in a way that is expensive. Rules bound the model's authority. The ML layer ranks risk *inside* the policy envelope.

**Why exclude protected attributes?**
Fair-lending law. The features are financial only (credit score, DTI, EMI-to-income, LTI, LTV, tenure, doc completeness, fraud risk). A natural next step is a proxy-bias audit, such as approval-rate parity by region.

**Why does Path to Approval call the real engine?**
So advice can never contradict the decision. Every suggested change is re-evaluated and only listed if it actually flips the outcome.

**Why hash-chain the audit log when you have DB triggers?**
Triggers stop casual edits. A DBA or an attacker with file access can drop them. The chain makes any later edit *detectable* and the letter's QR is anchored to the audit head at issuance. For stronger guarantees I'd periodically publish the head hash to an external write-once store.

**Why SQLite, and how does it scale?**
It gave me real transactions, constraints and zero ops for a demo. Writes are single-writer, which is fine here. The repository facade and portable DDL mean the move to Postgres touches `connection.js`, the SQL dialect functions and async drivers, and nothing in routes or UI. At scale I'd also move OCR to a job queue.

**How do you stop two people responding to an offer at once?**
The partial unique index allows one PENDING row, and accept/reject run inside a transaction that re-reads the status first. The database enforces it, not application code.

**How do you hide fraud signals from applicants yet keep them for staff?**
Redaction happens at the API boundary, per role, in one function covered by tests. The UI never receives what it must not show. Hiding in React would be cosmetic.

**What would you do next?**
Real data with calibration plots and PSI drift monitoring; challenger model plus champion/challenger routing; amounts in integer paise; a job queue for OCR; refresh-token rotation; Postgres and row-level security; fairness audit; e-sign on the sanction letter.

---

## Known limitations

- Credit model is trained on synthetic data (see above).
- OCR on **image** files was not exercised live in the build sandbox, because Tesseract downloads language data from a CDN that was blocked. The code path degrades gracefully and the PDF text path is fully tested. Set `TESSDATA_PATH` to run it offline.
- Monetary maths uses floating point with explicit rounding. Production should use NUMERIC or integer paise.
- `GET /decision-letter` has an idempotent issuing side effect (first call seals and stores the letter).
- Contract changes vs your original API: bad credentials now return `401` (was `400`); forgot-password returns a generic `200`; staff signup needs `inviteCode`; logout truly revokes tokens; passwords must be 10+ characters with mixed classes.
- The frontend was verified by a production build and a headless-browser run (all three dashboards load with no JS errors), but has no automated UI tests.
