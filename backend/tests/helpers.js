import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Every test file runs in its own process (node --test), so each gets a private in-memory database and upload folder.
// Environment must be set BEFORE the app modules are imported, hence the dynamic imports below.
export async function bootstrap() {
  process.env.NODE_ENV = 'test';
  process.env.DB_PATH = ':memory:';
  process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'loan-tests-'));
  process.env.STAFF_INVITE_CODE = 'TEST-INVITE';

  const store = await import('../src/services/store.js');
  await store.connectStore();
  const { default: app } = await import('../src/app.js');
  return { app, store };
}

export const strongPassword = 'Str0ng!Passw0rd';

export async function register(request, app, overrides = {}) {
  const email = overrides.email || `user${Math.random().toString(16).slice(2)}@example.com`;
  const response = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Test User', email, phone: '9876543210', password: strongPassword, role: 'applicant', ...overrides });
  return { response, email, token: response.body.token, user: response.body.user };
}

export const profile = { name: 'Ananya Sharma', dateOfBirth: '1992-08-17', monthlyIncome: 120000 };

export const goodLoan = {
  loanType: 'personal-loan',
  employmentType: 'salaried',
  requestedAmount: 300000,
  monthlyIncome: 120000,
  monthlyObligations: 10000,
  creditScore: 760,
  tenureMonths: 36,
  interestRate: 12,
  propertyValue: 0
};

// Letters only, so the reference line can never be mistaken for an Aadhaar/PAN number by the extractors.
export const randomNonce = () => Math.random().toString(36).slice(2, 10).replace(/\d/g, (digit) => 'abcdefghij'[digit]);
