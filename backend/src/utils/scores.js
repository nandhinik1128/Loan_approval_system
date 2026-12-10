import { documentCompleteness } from '../ml/features.js';
import { evaluate } from '../ml/decisionEngine.js';

// Backward-compatible facade. The original static rule functions kept their names and signatures so existing
// callers keep working, but they now delegate to the hybrid engine (deterministic rules + ML PD) in ml/decisionEngine.js.

export function calculateDebtToIncome(monthlyIncome, monthlyObligations) {
  const income = Number(monthlyIncome) || 0;
  const obligations = Number(monthlyObligations) || 0;

  if (!income) {
    return 0;
  }

  return Number(((obligations / income) * 100).toFixed(2));
}

const toEngineInput = (application, documentSummary) => ({
  ...application,
  requestedAmount: Number(application.requestedAmount) || 0,
  monthlyIncome: Number(application.monthlyIncome) || 0,
  monthlyObligations: Number(application.monthlyObligations) || 0,
  creditScore: Number(application.creditScore) || 0,
  tenureMonths: Number(application.tenureMonths) || 0,
  interestRate: Number(application.interestRate) || 10,
  docCompleteness: documentCompleteness(documentSummary),
  fraudScore: Number(application.fraudScore) || 0
});

// 0-100, higher is safer (same direction as the original function), now derived from the ML default probability.
export function calculateRiskScore(application, documentSummary = []) {
  return evaluate(toEngineInput(application, documentSummary)).riskScore;
}

export function getEligibilityFlags(application, documentSummary = []) {
  const result = evaluate(toEngineInput(application, documentSummary));
  const flags = result.rules
    .filter((rule) => !rule.passed && rule.id !== 'documents-verified' && rule.id !== 'fraud-screen')
    .map((rule) => rule.label);
  if (documentSummary.some((document) => document.status === 'mismatch')) {
    flags.push('Identity document mismatch detected');
  }
  return flags;
}
