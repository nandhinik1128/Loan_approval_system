import { documentCompleteness } from '../ml/features.js';
import { evaluate } from '../ml/decisionEngine.js';
import { buildPathToApproval } from '../ml/pathToApproval.js';
import { MODEL_METADATA } from '../ml/scoringModel.js';
import { calculateDebtToIncome } from '../utils/scores.js';
import { aggregateFraud, formLevelSignals } from './documentVerificationService.js';

// Glue between stored applications and the pure decision engine: it assembles the engine input from an
// application + its document verifications, and turns the engine output into the fields the store persists.

export function engineInputFromApplication(application, checklist = application.checklist || [], fraudScore = 0) {
  return {
    loanType: application.loanType,
    employmentType: application.employmentType,
    requestedAmount: Number(application.requestedAmount),
    monthlyIncome: Number(application.monthlyIncome),
    monthlyObligations: Number(application.monthlyObligations),
    creditScore: Number(application.creditScore),
    tenureMonths: Number(application.tenureMonths),
    interestRate: Number(application.interestRate ?? 10),
    propertyValue: Number(application.propertyValue || 0),
    dateOfBirth: application.identityDetails?.dateOfBirth,
    docCompleteness: documentCompleteness(checklist),
    fraudScore
  };
}

function ruleFlags(rules) {
  return rules
    .filter((rule) => !rule.passed && rule.id !== 'documents-verified' && rule.id !== 'fraud-screen')
    .map((rule) => `${rule.label}: ${rule.value}${rule.unit || ''} vs limit ${Number(rule.limit).toLocaleString('en-IN')}${rule.unit || ''}`);
}

// Recomputes every derived underwriting field for an application. Returns a patch for store.updateApplication.
export function underwrite(application, checklist = application.checklist || []) {
  const verifications = checklist.map((document) => document.verification).filter(Boolean);
  const fraud = aggregateFraud(verifications, formLevelSignals(application.identityDetails));
  const input = engineInputFromApplication(application, checklist, fraud.score);

  const result = evaluate(input);
  const path = buildPathToApproval(input);

  const flags = ruleFlags(result.rules);
  if (checklist.some((document) => document.status === 'mismatch')) flags.push('Identity document mismatch detected');
  if (fraud.level !== 'low') flags.push(`Document fraud risk: ${fraud.level} (${fraud.score}/100)`);

  return {
    riskScore: result.riskScore,
    riskBand: result.riskBand,
    pd: result.ml.pd,
    fraudScore: fraud.score,
    modelVersion: result.modelVersion,
    debtToIncome: calculateDebtToIncome(application.monthlyIncome, application.monthlyObligations),
    flags,
    underwriting: {
      ...result,
      inputs: input,
      fraud,
      pathToApproval: path,
      model: MODEL_METADATA
    }
  };
}

// Stateless what-if used by the simulator: same engine, nothing is stored. Documents are assumed complete and genuine.
export function simulate(input) {
  const engineInput = { ...input, docCompleteness: 1, fraudScore: 0 };
  const result = evaluate(engineInput);
  return { ...result, pathToApproval: buildPathToApproval(engineInput), assumptions: 'Assumes all required documents are uploaded and verified.' };
}
