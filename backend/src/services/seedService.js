import { getDb } from '../db/connection.js';
import { getDocumentCatalog, flattenDocuments } from '../data/loanRules.js';
import { buildDemoFiles, makeAadhaarNumber } from '../data/demoDocuments.js';
import { demoApplications, demoUsers } from '../data/seed.js';
import { createLoanApplication, finalizeDecision, reviewApplicationByAdmin } from './applicationService.js';
import { findUserByEmail, listUsers, seedUser } from './store.js';

// Idempotent demo seeding: only runs against an empty database.
export async function seedDemoData() {
  if ((await listUsers()).length > 0) return false;

  for (const user of demoUsers) await seedUser(user);
  const admin = await findUserByEmail('admin@example.com');
  const financier = await findUserByEmail('financier@example.com');

  for (const [index, demo] of demoApplications.entries()) {
    const owner = await findUserByEmail(demo.applicantEmail);
    const { scenario, monthsAgo, tamper, workflow, ...fields } = demo;

    const definitions = flattenDocuments(getDocumentCatalog(fields.loanType, fields.employmentType));
    const files = await buildDemoFiles(
      definitions,
      { name: fields.applicantName, dateOfBirth: fields.identityDetails.dateOfBirth, monthlyIncome: fields.monthlyIncome, nonce: `demo ${'abcdefghij'[index]}`, aadhaar: makeAadhaarNumber(7341 + index * 131), pan: 'ABCPS1234F' },
      tamper
    );

    const application = await createLoanApplication({ ...fields, applicantId: owner.id }, files);

    if (workflow === 'sanction') {
      await reviewApplicationByAdmin(application.id, { adminRecommendation: 'APPROVE', flaggedDocuments: [], mismatchedDocuments: [], note: 'Identity and income documents verified.' }, admin);
      await finalizeDecision(application.id, { financierDecision: 'SANCTION', interestRate: fields.interestRate, tenureMonths: fields.tenureMonths }, financier);
    } else if (workflow === 'review') {
      await reviewApplicationByAdmin(application.id, { adminRecommendation: 'CONDITIONAL APPROVE', flaggedDocuments: [], mismatchedDocuments: [] }, admin);
    } else if (workflow === 'admin-approve') {
      await reviewApplicationByAdmin(application.id, { adminRecommendation: 'APPROVE', flaggedDocuments: [], mismatchedDocuments: [] }, admin);
    }

    // Spread demo applications over the last months so the analytics charts have a time axis.
    const created = new Date();
    created.setUTCMonth(created.getUTCMonth() - monthsAgo);
    getDb().prepare('UPDATE applications SET created_at = ? WHERE id = ?').run(created.toISOString(), application.id);
  }
  return true;
}
