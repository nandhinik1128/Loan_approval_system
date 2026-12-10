// Credit policy, kept separate from the document catalogue in loanRules.js (documents = *what to collect*, policy = *what to accept*).
// These are the deterministic "bank rules" of the hybrid pipeline: they are hard limits the ML score can never override.
// Values are illustrative defaults - in production they would live in a versioned, approval-controlled config table.

export const DECISION_THRESHOLDS = {
  approveBelowPd: 0.10, // PD <= 10%  -> auto-approve recommendation
  declineAbovePd: 0.22, // PD  > 22%  -> decline recommendation; in between -> refer to a human underwriter
  fraudHoldScore: 60 // document fraud score at or above this forces manual review
};

export const POLICY_VERSION = 'policy-2026.12';

const defaults = {
  secured: false,
  maxFoir: 50, // % of monthly income that fixed obligations (existing EMIs + new EMI) may consume
  maxLtv: null, // loan / collateral value
  maxTenureMonths: 120,
  minTenureMonths: 6,
  maxLoanToMonthlyIncome: null, // loan amount cap as a multiple of monthly income
  hardMinCredit: 600,
  softMinCredit: 650,
  minMonthlyIncome: 10000,
  minAmount: 10000,
  maxAmount: 100000000,
  minRate: 9
};

const overrides = {
  'home-loan': { secured: true, maxFoir: 55, maxLtv: 0.9, maxTenureMonths: 360, maxLoanToMonthlyIncome: 60, minRate: 8.35 },
  'mortgage-loan': { secured: true, maxFoir: 55, maxLtv: 0.65, maxTenureMonths: 180, maxLoanToMonthlyIncome: 48, minRate: 9.0 },
  'vehicle-loan': { secured: true, maxFoir: 50, maxLtv: 0.9, maxTenureMonths: 84, maxLoanToMonthlyIncome: 30, minRate: 8.7 },
  'personal-loan': { maxFoir: 50, maxTenureMonths: 60, maxLoanToMonthlyIncome: 20, hardMinCredit: 620, minMonthlyIncome: 15000, minRate: 10.5 },
  'business-loan': { maxFoir: 55, maxTenureMonths: 120, maxLoanToMonthlyIncome: 40, minRate: 10.0 },
  'education-loan': { maxFoir: 50, maxTenureMonths: 180, maxLoanToMonthlyIncome: 50, hardMinCredit: 550, minRate: 8.5 },
  'gold-loan': { secured: true, maxFoir: 60, maxLtv: 0.75, maxTenureMonths: 36, hardMinCredit: 0, softMinCredit: 0, minMonthlyIncome: 0, minRate: 8.8 },
  'agricultural-loan': { maxFoir: 55, maxTenureMonths: 84, maxLoanToMonthlyIncome: 40, hardMinCredit: 0, softMinCredit: 0, minRate: 7.0 }
};

export function getPolicy(loanType) {
  return { ...defaults, ...(overrides[loanType] || {}), loanType };
}

export const MIN_AGE_YEARS = 21;
export const MAX_AGE_AT_MATURITY_YEARS = 70;

// Risk-based pricing: the rate a financier should quote grows with the predicted default probability.
export function suggestRate(policy, pd) {
  const spread = pd <= 0.03 ? 0 : pd <= 0.08 ? 0.75 : pd <= 0.15 ? 1.75 : 3.0;
  return Number((policy.minRate + spread).toFixed(2));
}
