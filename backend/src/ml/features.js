import { calculateEmi } from '../utils/emi.js';

// Turns a raw application (or a what-if scenario) into the numeric feature vector the PD model was trained on.
// Deliberately excludes gender, religion, caste, pincode and other protected / proxy attributes.

export function documentCompleteness(checklist = []) {
  const required = checklist.filter((document) => document.required);
  if (!required.length) return 1;

  const score = required.reduce((sum, document) => {
    if (document.status === 'uploaded') return sum + 1;
    if (document.status === 'flagged' || document.status === 'mismatch') return sum + 0.4;
    return sum;
  }, 0);
  return Number((score / required.length).toFixed(4));
}

export function buildFeatures(input, policy) {
  const income = Number(input.monthlyIncome) || 0;
  const amount = Number(input.requestedAmount) || 0;
  const obligations = Number(input.monthlyObligations) || 0;
  const months = Number(input.tenureMonths) || 0;
  const emi = calculateEmi(amount, input.interestRate ?? 10, months);

  // Zero income cannot be divided by; map it to the model's worst-case bound instead of NaN/Infinity.
  const existingDti = income ? obligations / income : 1.5;
  const emiToIncome = income ? emi / income : 1.5;
  const lti = income ? amount / (income * 12) : 15;

  const propertyValue = Number(input.propertyValue) || 0;
  const ltv = policy.secured ? (propertyValue > 0 ? amount / propertyValue : 1) : 0;

  return {
    emi,
    foir: existingDti + emiToIncome,
    values: {
      credit_score: Number(input.creditScore) || 0,
      existing_dti: existingDti,
      emi_to_income: emiToIncome,
      lti,
      ltv,
      is_secured: policy.secured ? 1 : 0,
      tenure_years: months / 12,
      self_employed: input.employmentType === 'self-employed' ? 1 : 0,
      doc_completeness: input.docCompleteness ?? 1,
      fraud_risk: Math.min(1, Math.max(0, (Number(input.fraudScore) || 0) / 100))
    }
  };
}
