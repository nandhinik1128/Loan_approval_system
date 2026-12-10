# Intelligent Loan Origination & Risk Underwriting Platform (v2)

A full-stack FinTech loan approval and risk underwriting system featuring **hybrid ML credit scoring with exact SHAP explainability**, **automated document forensics & OCR**, **counterfactual "Path to Approval" recommendations**, **interactive EMI/FOIR simulation**, **counter-offer negotiation**, and a **SHA-256 hash-chained tamper-evident audit log**.

Organized as a monorepo with separate `backend` and `frontend` workspaces.

---

## Key Features

- **Hybrid AI Underwriting & Exact SHAP Explainability:** Combines deterministic banking policy rules (FOIR caps, credit score floors, LTV, age-at-maturity windows) with a calibrated logistic-regression Probability of Default (PD) model. Every decision includes exact closed-form SHAP feature attributions in human-readable language.
- **Counterfactual "Path to Approval" Engine:** Computes realistic, effort-ranked adjustments (loan amount reduction, tenure extension, debt paydown, or credit score improvement) and verifies each suggestion against the live decision engine.
- **Automated Document Forensics & Verification:** Performs magic-byte MIME inspection, PDF/EXIF editing-software metadata detection, text/OCR extraction, Verhoeff checksum & PAN validation, Jaro-Winkler fuzzy name cross-matching, and cross-applicant duplicate hashing—with API-level redaction so applicants never see internal fraud signals.
- **Interactive Loan & FOIR Simulator:** Real-time browser-side EMI, FOIR gauge, and amortization schedule sliders paired with debounced `/applications/simulate` ML risk previews.
- **Counter-Offer Negotiation State Machine:** Supports multi-round term negotiations (`PENDING -> COUNTERED -> ACCEPTED / REJECTED`) enforced by database-level partial unique indexes to prevent race conditions.
- **Tamper-Evident Audit Log & QR-Sealed Sanction Letters:** Append-only audit events linked via SHA-256 hash chains and protected by SQLite triggers, plus PDFKit sanction letters embedded with an HMAC-SHA256 verification QR code (`/verify/:appId/:seal`).
- **Hardened Role-Based Security:** HS256-pinned JWTs with `tokenVersion` revocation, account lockout after failed attempts, invite-code gated staff registration, Zod schema validation, and 63 automated integration/unit tests.

---

## Tech Stack

- **Frontend:** React, React Router, Tailwind CSS, Vite
- **Backend:** Node.js, Express, Zod, Multer, PDFKit
- **Database:** SQLite (`better-sqlite3`) with versioned migrations, WAL mode, partial unique indexes, and triggers (portable DDL for PostgreSQL)
- **ML & Forensics:** Python (`scikit-learn` training pipeline exporting `model.json` for pure-JS inference), `pdfjs-dist`, `exifr`, Tesseract OCR
- **Testing:** Node native test runner (`node --test`, 63 tests across 12 suites) + frontend/backend math parity verification

---

## Project Structure

    .
    ├── package.json
    ├── package-lock.json
    ├── .env.example
    ├── .gitignore
    ├── docs/
    │   └── UPGRADE_GUIDE.md          # Architecture deep dive & interview playbook
    ├── backend/
    │   ├── package.json
    │   ├── tests/                    # 63 automated security, ML, audit & API tests
    │   └── src/
    │       ├── config/               # Environment configuration
    │       ├── data/                 # Loan rules, policy limits, seed data
    │       ├── db/                   # SQLite connection & versioned schema migrations
    │       ├── middleware/           # JWT auth, rate limiting, Multer upload, Zod validation
    │       ├── ml/                   # Hybrid decision engine, SHAP scoring, counterfactuals, train_model.py
    │       ├── routes/               # Auth, applications, analytics, lookup, public QR verify
    │       ├── services/             # Underwriting, document forensics, OCR, offers, PDF, hash-chain audit
    │       ├── utils/                # EMI amortization, Verhoeff checksum, Jaro-Winkler name matching
    │       └── validation/           # Zod request schemas
    └── frontend/
        ├── package.json
        ├── scripts/
        │   └── checkParity.mjs       # Verifies 100 EMI/amortization scenarios match backend math
        └── src/
            ├── api/                  # API client
            ├── components/           # LoanSimulator, ExplanationPanel, OfferNegotiation, AuditTimeline, AnalyticsCharts
            ├── context/              # AuthContext
            ├── pages/                # Landing, Auth, Public QR Verify, Applicant/Financier/Admin Dashboards
            └── utils/                # Client-side financial & amortization calculations

---

## Quick Start

1. **Install dependencies** (from the repository root):

       npm install

2. **Configure environment variables:**

       cp .env.example .env

   *(All defaults work out of the box; the SQLite database and demo data are created automatically on first start.)*

3. **Run the development servers:**

       npm run dev

   - Frontend: `http://localhost:5173`
   - Backend API: `http://localhost:5000`

---

## Demo Accounts

The backend seeds three role-based demo accounts on startup:

| Role | Email | Password |
| :--- | :--- | :--- |
| **Applicant** | `applicant@example.com` | `Password@123` |
| **Financier** | `financier@example.com` | `Password@123` |
| **Admin** | `admin@example.com` | `Password@123` |

*(Note: New Applicant signups require a 10+ character password with uppercase, lowercase, digit, and symbol. New Financier/Admin signups require `STAFF_INVITE_CODE` from `.env`.)*

---

## Available Scripts

- `npm run dev` — Starts both backend API and frontend Vite dev server
- `npm run build` — Builds the frontend production bundle
- `npm run start` — Runs the backend server in production mode
- `npm test --workspace backend` — Runs the 63-test backend suite
- `node frontend/scripts/checkParity.mjs` — Verifies browser vs. server EMI and amortization parity
- `python3 backend/src/ml/train_model.py` — Retrains the credit PD model (supports `--csv path/to/data.csv`)

---

## Architecture & Limitations

- **Architecture & Interview Playbook:** See [`docs/UPGRADE_GUIDE.md`](docs/UPGRADE_GUIDE.md) for detailed explanations of the repository pattern, SHAP math, counterfactual search, hash-chain verification, and security design.
- **Model Training Data:** The default `model.json` is trained on synthetic credit data generated in `train_model.py` to demonstrate calibrated PD scoring and exact SHAP explainability; real-world deployment requires retraining on historical portfolio data (`--csv`).
