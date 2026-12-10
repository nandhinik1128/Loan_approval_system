import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { evaluate } from '../src/ml/decisionEngine.js';
import { buildPathToApproval, maxApprovableAmount } from '../src/ml/pathToApproval.js';
import { baselinePd, predict } from '../src/ml/scoringModel.js';
import { buildAmortizationSchedule, calculateEmi } from '../src/utils/emi.js';
import { classifyNameMatch, nameSimilarity } from '../src/utils/nameMatch.js';
import { isValidAadhaar, verhoeffCheckDigit, verhoeffIsValid } from '../src/utils/verhoeff.js';

const base = {
  loanType: 'home-loan',
  employmentType: 'salaried',
  requestedAmount: 3000000,
  monthlyIncome: 150000,
  monthlyObligations: 10000,
  creditScore: 780,
  tenureMonths: 240,
  interestRate: 8.6,
  propertyValue: 5500000
};

describe('hybrid decision engine', () => {
  test('SHAP contributions are exactly additive in log-odds space', () => {
    const { ml } = evaluate(base);
    const baselineLogit = Math.log(baselinePd / (1 - baselinePd));
    const sum = ml.contributions.reduce((total, item) => total + item.logOdds, 0);
    assert.ok(Math.abs(baselineLogit + sum - ml.logit) < 5e-3, `base ${baselineLogit} + sum ${sum} should equal ${ml.logit}`);
  });

  test('percentage-point impacts sum to the total shift from the baseline PD', () => {
    const { ml } = evaluate({ ...base, creditScore: 640, monthlyObligations: 40000 });
    const total = ml.contributions.reduce((sum, item) => sum + item.ppImpact, 0);
    assert.ok(Math.abs(total - (ml.pd - ml.baselinePd)) < 2e-3);
  });

  test('PD is monotone: better credit score never raises default risk', () => {
    const scores = [500, 600, 700, 800, 900].map((creditScore) => predict({ credit_score: creditScore, existing_dti: 0.2, emi_to_income: 0.2, lti: 2, ltv: 0.6, is_secured: 1, tenure_years: 15, self_employed: 0, doc_completeness: 1, fraud_risk: 0 }).pd);
    for (let index = 1; index < scores.length; index += 1) assert.ok(scores[index] < scores[index - 1]);
  });

  test('a clean, affordable file is recommended for approval', () => {
    const result = evaluate(base);
    assert.equal(result.recommendation, 'APPROVE');
    assert.ok(result.riskScore >= 80 && result.riskBand === 'A');
  });

  test('a hard policy breach declines regardless of how good the ML score is', () => {
    const result = evaluate({ ...base, requestedAmount: 9000000, propertyValue: 12000000 });
    assert.equal(result.recommendation, 'DECLINE');
    assert.ok(result.hardBreaches.includes('foir-cap') || result.hardBreaches.includes('income-multiple'));
  });

  test('incomplete documents hold the file for referral even when the score is good', () => {
    assert.equal(evaluate({ ...base, docCompleteness: 0.8 }).recommendation, 'REFER');
  });

  test('high document fraud score forces manual review', () => {
    assert.equal(evaluate({ ...base, fraudScore: 80 }).recommendation, 'REFER');
  });

  test('age window rule rejects a loan that would mature past 70', () => {
    const result = evaluate({ ...base, dateOfBirth: '1960-01-01' });
    assert.ok(result.hardBreaches.includes('age-window'));
  });

  test('zero income does not crash or produce NaN', () => {
    const result = evaluate({ ...base, monthlyIncome: 0 });
    assert.equal(result.recommendation, 'DECLINE');
    assert.ok(Number.isFinite(result.ml.pd));
  });

  test('every reason is human readable and quantified', () => {
    const { reasons, ml } = evaluate({ ...base, creditScore: 640, monthlyObligations: 60000 });
    assert.ok(reasons.adverse.length > 0);
    assert.match(reasons.adverse[0], /percentage points/);
    assert.ok(ml.contributions.every((item) => typeof item.text === 'string'));
  });
});

describe('Path to Approval (counterfactuals)', () => {
  const declined = { ...base, requestedAmount: 6000000, monthlyIncome: 100000, monthlyObligations: 25000, propertyValue: 8000000 };

  test('applying the first suggested change really produces an approvable file', () => {
    assert.notEqual(evaluate(declined).recommendation, 'APPROVE');
    const path = buildPathToApproval(declined);
    assert.ok(path.needed && path.options.length > 0);

    for (const option of path.options) {
      const changes = Array.isArray(option.change) ? option.change : [option.change];
      const candidate = changes.reduce((input, change) => ({ ...input, [change.field]: change.to }), declined);
      assert.equal(evaluate(candidate).recommendation, 'APPROVE', `${option.lever} should lead to approval`);
    }
  });

  test('options are ranked from least to most effort', () => {
    const efforts = buildPathToApproval(declined).options.map((option) => option.effort);
    assert.deepEqual(efforts, [...efforts].sort((a, b) => a - b));
  });

  test('an already-approvable file needs no path', () => {
    assert.equal(buildPathToApproval(base).needed, false);
  });

  test('maxApprovableAmount is tight: slightly more is no longer approvable', () => {
    const amount = maxApprovableAmount(declined);
    assert.ok(amount && amount < declined.requestedAmount);
    assert.equal(evaluate({ ...declined, requestedAmount: amount }).recommendation, 'APPROVE');
    assert.notEqual(evaluate({ ...declined, requestedAmount: amount + 150000 }).recommendation, 'APPROVE');
  });
});

describe('amortization', () => {
  test('schedule pays the loan off exactly and matches the quoted EMI', () => {
    const schedule = buildAmortizationSchedule(2500000, 9.25, 180);
    assert.equal(schedule.rows.length, 180);
    assert.equal(schedule.rows.at(-1).balance, 0);
    assert.equal(schedule.emi, calculateEmi(2500000, 9.25, 180));
    const principalPaid = schedule.rows.reduce((sum, row) => sum + row.principal, 0);
    assert.ok(Math.abs(principalPaid - 2500000) < 0.5);
    assert.ok(schedule.rows.every((row, index, rows) => index === 0 || row.interest <= rows[index - 1].interest));
  });

  test('zero-interest loans split evenly', () => {
    assert.equal(calculateEmi(120000, 0, 12), 10000);
  });
});

describe('identity helpers', () => {
  test('Verhoeff known vector and round trip', () => {
    assert.equal(verhoeffCheckDigit('236'), '3');
    assert.ok(verhoeffIsValid('2363'));
    assert.ok(!verhoeffIsValid('2364'));
    const body = '49115678901';
    assert.ok(isValidAadhaar(`${body}${verhoeffCheckDigit(body)}`));
  });

  test('fuzzy names: order, initials and OCR noise match; strangers do not', () => {
    assert.equal(classifyNameMatch(nameSimilarity('Ananya Sharma', 'SHARMA ANANYA')), 'match');
    assert.equal(classifyNameMatch(nameSimilarity('Ananya Sharma', 'A SHARMA')), 'match');
    assert.equal(classifyNameMatch(nameSimilarity('Ananya Sharma', 'Ananya Sharrna')), 'match');
    assert.equal(classifyNameMatch(nameSimilarity('Ananya Sharma', 'Rakesh Menon')), 'mismatch');
  });
});
