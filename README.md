# Bank Loan Approval System

A full-stack loan approval workflow application with role-based access, tailored document validation, admin review controls, financier decisioning, JWT auth, OTP password reset simulation, and PDF decision letters.

This repository is organized as a monorepo with separate backend and frontend workspaces.

## Tech Stack

- Frontend: React, React Router, Tailwind CSS, Vite
- Backend: Node.js, Express
- Database: MongoDB via Mongoose, with in-memory fallback when `MONGO_URI` is not provided
- Auth: JWT + bcrypt

## Folder Structure
This is the folder structure

```text
.
├── package.json
├── package-lock.json
├── .gitignore
├── .env.example
├── backend
│   ├── package.json
│   ├── uploads
│   └── src
│       ├── config
│       ├── data
│       ├── middleware
│       ├── routes
│       ├── services
│       └── utils
├── frontend
│   ├── package.json
│   ├── src
│   │   ├── api
│   │   ├── components
│   │   ├── context
│   │   ├── pages
│   │   └── main.jsx
│   └── vite.config.js
```

## Setup

1. `npm install` at the repository root (installs both workspaces).
2. `cp .env.example .env` (all defaults work for a local demo; SQLite file is created automatically).
3. `npm run dev` starts the API on :5000 and the client on :5173. Demo data is seeded on first start.
4. Optional: `npm test --workspace backend` (63 tests) and `node frontend/scripts/checkParity.mjs` (browser vs server EMI parity).
5. Optional: retrain the credit model with `python3 backend/src/ml/train_model.py` (add `--csv your.csv` to use real data).

See `docs/UPGRADE_GUIDE.md` for architecture, design decisions and interview talking points.

### Environment Variables

See `.env.example` for the full annotated list (JWT, invite code, DB path, upload dir, OCR, QR base URL).

## Available Scripts

- `npm run dev` - starts server and client together
- `npm run build` - client production build
- `npm run start` - backend only
- `npm test --workspace backend` - automated test suite

## GitHub Push

The repository is now structured so you can initialize git at the root and push it as one project.

If you have not created the GitHub repo yet, do this from the root folder:

```bash
git init
git add .
git commit -m "Initial bank loan approval system"
git branch -M main
git remote add origin <your-github-repo-url>
git push -u origin main
```

Do not commit `node_modules`; they are intentionally ignored.

## Demo Accounts

The backend seeds these demo users on first start:

- Applicant: `applicant@example.com` / `Password@123`
- Admin: `admin@example.com` / `Password@123`
- Financier: `financier@example.com` / `Password@123`

## Workflow

- Applicants select a loan type and employment type.
- The API returns a strict, loan-specific checklist with exact instructions.
- Applicants upload documents using the generated field names.
- Admins review the application, flag documents, mark identity mismatches, add notes, and recommend approve / conditional approve / reject.
- Financiers review risk, structure the loan, finalize the decision, and generate PDF decision letters.

## Notes

- Allowed document formats are PDF, JPG and PNG, max 5 MB each; file type is verified by magic bytes, not the extension.
- Storage is SQLite (`better-sqlite3`) with versioned migrations; the schema is portable to PostgreSQL.
- Staff signup needs `STAFF_INVITE_CODE`. Passwords need 10+ characters with upper, lower, digit and symbol.
- The credit model is trained on synthetic data (documented in `train_model.py`); it demonstrates the pipeline, not real-world accuracy.
