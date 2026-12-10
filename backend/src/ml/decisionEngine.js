import { DECISION_THRESHOLDS, MAX_AGE_AT_MATURITY_YEARS, MIN_AGE_YEARS, POLICY_VERSION, getPolicy, suggestRate } from '../data/policy.js';
import { buildFeatures } from './features.js';
import { MODEL_VERSION, predict } from './scoringModel.js';

// The hybrid decision engine. Pure and synchronous (no I/O) so it can be called thousands of times by the
// counterfactual search in pathToApproval.js and by the what-if simulator on every slider move.
//
//   Layer 1  deterministic bank rules  -> hard breaches always DECLINE, soft breaches downgrade APPROVE to REFER
//   Layer 2  ML probability of default -> calibrated PD, with exact SHAP contributions
//   Layer 3  combiner                  -> APPROVE / REFER / DECLINE *recommendation*; a human still signs the sanction

const inr = (value) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(value))}`;
const pct = (fraction, digits = 0) => `${(fraction * 100).toFixed(digits)}%`;

function ageOn(dateOfBirth, atDate = new Date()) {
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return null;
  let age = atDate.getUTCFullYear() - dob.getUTCFullYear();
  const beforeBirthday = atDate.getUTCMonth() < dob.getUTCMonth() || (atDate.getUTCMonth() === dob.getUTCMonth() && atDate.getUTCDate() < dob.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age;
}

function evaluateRules(input, policy, features) {
  const rules = [];
  const add = (rule) => rules.push(rule);
  const income = Number(input.monthlyIncome) || 0;
  const amount = Number(input.requestedAmount) || 0;
  const months = Number(input.tenureMonths) || 0;
  const credit = Number(input.creditScore) || 0;
  const foirPct = features.foir * 100;

  add({
    id: 'foir-cap',
    severity: 'hard',
    label: 'Fixed obligations to income (FOIR)',
    value: Number(foirPct.toFixed(1)),
    limit: policy.maxFoir,
    unit: '%',
    passed: foirPct <= policy.maxFoir,
    detail: `Existing obligations plus the new EMI (${inr(features.emi)}) take ${foirPct.toFixed(1)}% of income; policy allows up to ${policy.maxFoir}%.`
  });

  if (policy.hardMinCredit > 0) {
    add({
      id: 'credit-floor',
      severity: 'hard',
      label: 'Minimum credit score',
      value: credit,
      limit: policy.hardMinCredit,
      passed: credit >= policy.hardMinCredit,
      detail: `Credit score ${credit}; the product floor is ${policy.hardMinCredit}.`
    });
  }

  if (policy.softMinCredit > 0) {
    add({
      id: 'credit-comfort',
      severity: 'soft',
      label: 'Credit score comfort level',
      value: credit,
      limit: policy.softMinCredit,
      passed: credit >= policy.softMinCredit,
      detail: `Scores below ${policy.softMinCredit} need an underwriter's review even when everything else is clean.`
    });
  }

  if (policy.minMonthlyIncome > 0) {
    add({
      id: 'min-income',
      severity: 'hard',
      label: 'Minimum monthly income',
      value: income,
      limit: policy.minMonthlyIncome,
      passed: income >= policy.minMonthlyIncome,
      detail: `Declared income ${inr(income)}; this product requires at least ${inr(policy.minMonthlyIncome)} per month.`
    });
  }

  if (policy.maxLoanToMonthlyIncome) {
    const cap = income * policy.maxLoanToMonthlyIncome;
    add({
      id: 'income-multiple',
      severity: 'hard',
      label: 'Loan size vs income',
      value: amount,
      limit: cap,
      passed: amount <= cap,
      detail: `Requested ${inr(amount)}; ${policy.maxLoanToMonthlyIncome}x monthly income allows ${inr(cap)}.`
    });
  }

  if (policy.secured) {
    const collateral = Number(input.propertyValue) || 0;
    add({
      id: 'collateral-value',
      severity: 'soft',
      label: 'Collateral value declared',
      value: collateral,
      limit: 1,
      passed: collateral > 0,
      detail: collateral > 0 ? 'Collateral value provided.' : 'Secured loans need the collateral value; the model assumes the worst case until it is provided.'
    });

    if (policy.maxLtv && collateral > 0) {
      add({
        id: 'ltv-cap',
        severity: 'hard',
        label: 'Loan-to-value',
        value: Number((features.values.ltv * 100).toFixed(1)),
        limit: policy.maxLtv * 100,
        unit: '%',
        passed: features.values.ltv <= policy.maxLtv,
        detail: `The loan funds ${pct(features.values.ltv, 1)} of the collateral; policy allows ${pct(policy.maxLtv)}.`
      });
    }
  }

  add({
    id: 'tenure-cap',
    severity: 'hard',
    label: 'Maximum tenure',
    value: months,
    limit: policy.maxTenureMonths,
    unit: 'months',
    passed: months >= policy.minTenureMonths && months <= policy.maxTenureMonths,
    detail: `Tenure ${months} months; allowed range is ${policy.minTenureMonths}-${policy.maxTenureMonths}.`
  });

  if (input.dateOfBirth) {
    const age = ageOn(input.dateOfBirth);
    if (age !== null) {
      const ageAtMaturity = age + months / 12;
      add({
        id: 'age-window',
        severity: 'hard',
        label: 'Age at application and maturity',
        value: Number(ageAtMaturity.toFixed(1)),
        limit: MAX_AGE_AT_MATURITY_YEARS,
        passed: age >= MIN_AGE_YEARS && ageAtMaturity <= MAX_AGE_AT_MATURITY_YEARS,
        detail: `Applicant is ${age}; the loan would mature at about ${ageAtMaturity.toFixed(0)}. Allowed: ${MIN_AGE_YEARS}-${MAX_AGE_AT_MATURITY_YEARS}.`
      });
    }
  }

  add({
    id: 'documents-verified',
    severity: 'soft',
    label: 'Documents complete and verified',
    value: Number(((input.docCompleteness ?? 1) * 100).toFixed(0)),
    limit: 100,
    unit: '%',
    passed: (input.docCompleteness ?? 1) >= 0.999,
    detail: 'Every required document must be uploaded and free of flags before an automated approval is recommended.'
  });

  add({
    id: 'fraud-screen',
    severity: 'soft',
    label: 'Document fraud screen',
    value: Number(input.fraudScore) || 0,
    limit: DECISION_THRESHOLDS.fraudHoldScore,
    passed: (Number(input.fraudScore) || 0) < DECISION_THRESHOLDS.fraudHoldScore,
    detail: 'A high document-risk score places the file on hold for manual fraud review.'
  });

  return rules;
}

const FEATURE_TEXT = {
  credit_score: (value) => `credit score of ${Math.round(value)}`,
  existing_dti: (value) => `existing obligations of ${pct(value)} of income`,
  emi_to_income: (value) => `new EMI equal to ${pct(value)} of income`,
  lti: (value) => `loan of ${value.toFixed(1)}x annual income`,
  ltv: (value) => `loan covering ${pct(value)} of the collateral`,
  is_secured: (value) => (value ? 'loan secured by collateral' : 'unsecured loan'),
  tenure_years: (value) => `${value.toFixed(1)}-year tenure`,
  self_employed: (value) => (value ? 'self-employed income (less predictable)' : 'salaried income'),
  doc_completeness: (value) => `${pct(value)} of required documents verified`,
  fraud_risk: (value) => `document risk score of ${Math.round(value * 100)}/100`
};

function narrate(contribution) {
  const subject = FEATURE_TEXT[contribution.feature]?.(contribution.value) ?? contribution.label;
  const points = Math.abs(contribution.ppImpact * 100);
  const verb = contribution.direction === 'increases-risk' ? 'raised' : 'lowered';
  return `Your ${subject} ${verb} the estimated default risk by ${points.toFixed(1)} percentage points.`;
}

const riskBandFor = (score) => (score >= 80 ? 'A' : score >= 65 ? 'B' : score >= 50 ? 'C' : 'D');
// Display transform: 100 = no default risk, 0 = near-certain default. Cubing keeps good borrowers separated from average ones.
const displayScore = (pd) => Math.max(0, Math.min(100, Math.round(100 * (1 - pd) ** 3)));

export function evaluate(rawInput) {
  const input = { docCompleteness: 1, fraudScore: 0, ...rawInput };
  const policy = getPolicy(input.loanType);
  const features = buildFeatures(input, policy);
  const prediction = predict(features.values);
  const rules = evaluateRules(input, policy, features);

  const hardBreaches = rules.filter((rule) => !rule.passed && rule.severity === 'hard');
  const softBreaches = rules.filter((rule) => !rule.passed && rule.severity === 'soft');
  const fraudHold = (Number(input.fraudScore) || 0) >= DECISION_THRESHOLDS.fraudHoldScore;

  let recommendation;
  let rationale;
  if (hardBreaches.length) {
    recommendation = 'DECLINE';
    rationale = `Policy limit breached: ${hardBreaches.map((rule) => rule.label).join(', ')}.`;
  } else if (fraudHold || input.docCompleteness < 0.999) {
    recommendation = 'REFER';
    rationale = fraudHold ? 'Held for manual review because document risk signals are high.' : 'Held until all required documents are uploaded and verified.';
  } else if (prediction.pd > DECISION_THRESHOLDS.declineAbovePd) {
    recommendation = 'DECLINE';
    rationale = `Predicted default risk ${pct(prediction.pd, 1)} is above the ${pct(DECISION_THRESHOLDS.declineAbovePd)} decline line.`;
  } else if (prediction.pd > DECISION_THRESHOLDS.approveBelowPd || softBreaches.length) {
    recommendation = 'REFER';
    rationale = softBreaches.length
      ? `Borderline: ${softBreaches.map((rule) => rule.label).join(', ')} needs an underwriter's judgement.`
      : `Predicted default risk ${pct(prediction.pd, 1)} is between the approve (${pct(DECISION_THRESHOLDS.approveBelowPd)}) and decline (${pct(DECISION_THRESHOLDS.declineAbovePd)}) lines.`;
  } else {
    recommendation = 'APPROVE';
    rationale = `All policy rules pass and predicted default risk is ${pct(prediction.pd, 1)}.`;
  }

  const contributions = prediction.contributions
    .map((contribution) => ({ ...contribution, text: narrate(contribution) }))
    .sort((left, right) => Math.abs(right.ppImpact) - Math.abs(left.ppImpact));

  const riskScore = displayScore(prediction.pd);

  return {
    modelVersion: MODEL_VERSION,
    policyVersion: POLICY_VERSION,
    evaluatedAt: new Date().toISOString(),
    metrics: {
      emi: features.emi,
      foir: Number((features.foir * 100).toFixed(2)),
      existingDti: Number((features.values.existing_dti * 100).toFixed(2)),
      ltv: policy.secured ? Number((features.values.ltv * 100).toFixed(2)) : null,
      loanToAnnualIncome: Number(features.values.lti.toFixed(2))
    },
    rules,
    hardBreaches: hardBreaches.map((rule) => rule.id),
    ml: {
      pd: Number(prediction.pd.toFixed(4)),
      baselinePd: Number(prediction.baselinePd.toFixed(4)),
      logit: Number(prediction.logit.toFixed(4)),
      contributions: contributions.map((item) => ({ ...item, value: Number(item.value.toFixed(4)), baseline: Number(item.baseline.toFixed(4)), logOdds: Number(item.logOdds.toFixed(4)), ppImpact: Number(item.ppImpact.toFixed(5)) }))
    },
    riskScore,
    riskBand: riskBandFor(riskScore),
    recommendation,
    rationale,
    suggestedRate: suggestRate(policy, prediction.pd),
    reasons: {
      adverse: contributions.filter((item) => item.direction === 'increases-risk').slice(0, 3).map((item) => item.text),
      positive: contributions.filter((item) => item.direction === 'reduces-risk').slice(0, 2).map((item) => item.text)
    }
  };
}

export { getPolicy };
