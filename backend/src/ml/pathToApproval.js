import { getPolicy } from '../data/policy.js';
import { evaluate } from './decisionEngine.js';

// "Path to Approval" = counterfactual explanation (Wachter et al., 2017): the *smallest realistic change*
// to the applicant's inputs that flips the decision to APPROVE. Each lever is searched independently with
// the same engine that produced the original decision, so the advice can never disagree with the rules.

const inr = (value) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(value))}`;
const floorTo = (value, step) => Math.floor(value / step) * step;

// Financial levers are judged assuming documents get fixed; document problems are reported separately as prerequisites.
const financiallyApproved = (candidate) =>
  evaluate({ ...candidate, docCompleteness: 1, fraudScore: Math.min(Number(candidate.fraudScore) || 0, 10) });

const snapshot = (candidate) => {
  const result = financiallyApproved(candidate);
  return { pd: result.ml.pd, foir: result.metrics.foir, emi: result.metrics.emi, recommendation: result.recommendation };
};

// Largest loan amount (for the given tenure) that still gets APPROVE. Monotone in amount, so bisection is exact.
export function maxApprovableAmount(input, tenureMonths = input.tenureMonths) {
  const policy = getPolicy(input.loanType);
  const low = policy.minAmount;
  const candidate = (amount) => ({ ...input, requestedAmount: amount, tenureMonths });

  if (financiallyApproved(candidate(Number(input.requestedAmount))).recommendation === 'APPROVE') {
    return Number(input.requestedAmount);
  }
  if (financiallyApproved(candidate(low)).recommendation !== 'APPROVE') return null;

  let lo = low;
  let hi = Number(input.requestedAmount);
  for (let step = 0; step < 40; step += 1) {
    const mid = (lo + hi) / 2;
    if (financiallyApproved(candidate(mid)).recommendation === 'APPROVE') lo = mid;
    else hi = mid;
  }
  const rounded = Math.max(low, floorTo(lo, 1000));
  return financiallyApproved(candidate(rounded)).recommendation === 'APPROVE' ? rounded : lo;
}

function amountOption(input, policy) {
  const amount = maxApprovableAmount(input);
  if (!amount || amount >= input.requestedAmount) return null;
  const cut = input.requestedAmount - amount;
  const next = { ...input, requestedAmount: amount };
  return {
    lever: 'reduce-amount',
    title: policy.secured ? 'Increase your own contribution' : 'Request a smaller loan',
    description: policy.secured
      ? `Borrow ${inr(amount)} instead of ${inr(input.requestedAmount)} by arranging ${inr(cut)} more from your own funds.`
      : `Reduce the requested amount from ${inr(input.requestedAmount)} to ${inr(amount)}.`,
    change: { field: 'requestedAmount', from: input.requestedAmount, to: amount },
    effort: cut / input.requestedAmount,
    timeframe: 'immediate',
    resulting: snapshot(next)
  };
}

function tenureOption(input, policy) {
  for (let months = Math.ceil((input.tenureMonths + 1) / 12) * 12; months <= policy.maxTenureMonths; months += 12) {
    const next = { ...input, tenureMonths: months };
    if (financiallyApproved(next).recommendation === 'APPROVE') {
      return {
        lever: 'extend-tenure',
        title: 'Choose a longer tenure',
        description: `Stretch the repayment from ${input.tenureMonths} to ${months} months to lower the EMI.`,
        change: { field: 'tenureMonths', from: input.tenureMonths, to: months },
        effort: (months - input.tenureMonths) / policy.maxTenureMonths,
        timeframe: 'immediate',
        resulting: snapshot(next)
      };
    }
  }
  return null;
}

function obligationsOption(input) {
  const current = Number(input.monthlyObligations) || 0;
  if (current <= 0 || financiallyApproved({ ...input, monthlyObligations: 0 }).recommendation !== 'APPROVE') return null;

  let lo = 0;
  let hi = current;
  for (let step = 0; step < 40; step += 1) {
    const mid = (lo + hi) / 2;
    if (financiallyApproved({ ...input, monthlyObligations: mid }).recommendation === 'APPROVE') lo = mid;
    else hi = mid;
  }
  const target = Math.max(0, Math.min(current, floorTo(lo, 500)));
  const next = { ...input, monthlyObligations: target };
  if (financiallyApproved(next).recommendation !== 'APPROVE') return null;

  return {
    lever: 'reduce-obligations',
    title: 'Clear existing EMIs first',
    description: `Prepay or close loans worth about ${inr(current - target)} of monthly EMI (obligations ${inr(current)} to ${inr(target)}).`,
    change: { field: 'monthlyObligations', from: current, to: target },
    effort: (current - target) / current,
    timeframe: '1-3 months',
    resulting: snapshot(next)
  };
}

function creditScoreOption(input) {
  for (let score = Number(input.creditScore) + 5; score <= 900; score += 5) {
    const next = { ...input, creditScore: score };
    if (financiallyApproved(next).recommendation === 'APPROVE') {
      return {
        lever: 'improve-credit-score',
        title: 'Improve your credit score',
        description: `Reach a score of ${score} (+${score - input.creditScore}). Pay every EMI and card bill on time and keep card utilisation under 30%.`,
        change: { field: 'creditScore', from: input.creditScore, to: score },
        effort: Math.min(1, (score - input.creditScore) / 150) + 0.15,
        timeframe: '3-6 months',
        resulting: snapshot(next)
      };
    }
  }
  return null;
}

// Multi-lever plans for files that fail on several fronts at once (e.g. credit comfort level AND FOIR).
// If the score is under the policy comfort line it is lifted to that line first, because no amount of
// resizing can fix a soft credit breach on its own.
function comboOptions(input, policy) {
  const options = [];
  const needsScore = policy.softMinCredit > 0 && Number(input.creditScore) < policy.softMinCredit;
  const base = needsScore ? { ...input, creditScore: policy.softMinCredit } : input;
  const scoreStep = needsScore ? [{ field: 'creditScore', from: input.creditScore, to: policy.softMinCredit }] : [];
  const scoreText = needsScore ? `Lift your credit score to ${policy.softMinCredit}, then ` : '';
  const timeframe = needsScore ? '3-6 months' : 'immediate';
  const scorePenalty = needsScore ? 0.3 : 0;

  const longest = { ...base, tenureMonths: policy.maxTenureMonths };
  const amountAtLongest = maxApprovableAmount(longest, policy.maxTenureMonths);
  if (amountAtLongest && policy.maxTenureMonths > input.tenureMonths) {
    const amount = Math.min(amountAtLongest, input.requestedAmount);
    options.push({
      lever: 'combo-tenure-amount',
      title: needsScore ? 'Better score, longer tenure, smaller loan' : 'Longer tenure and a smaller loan',
      description: `${scoreText}${needsScore ? 't' : 'T'}ake ${inr(amount)} over ${policy.maxTenureMonths} months (instead of ${inr(input.requestedAmount)} over ${input.tenureMonths}).`,
      change: [...scoreStep, { field: 'requestedAmount', from: input.requestedAmount, to: amount }, { field: 'tenureMonths', from: input.tenureMonths, to: policy.maxTenureMonths }],
      effort: 0.9 * ((input.requestedAmount - amount) / input.requestedAmount) + 0.1 + scorePenalty,
      timeframe,
      resulting: snapshot({ ...longest, requestedAmount: amount })
    });
  }

  const amountAtCurrentTenure = maxApprovableAmount(base);
  if (needsScore && amountAtCurrentTenure) {
    const amount = Math.min(amountAtCurrentTenure, input.requestedAmount);
    options.push({
      lever: 'combo-score-amount',
      title: 'Better score and a smaller loan',
      description: `${scoreText}request ${inr(amount)} instead of ${inr(input.requestedAmount)}.`,
      change: [...scoreStep, { field: 'requestedAmount', from: input.requestedAmount, to: amount }],
      effort: (input.requestedAmount - amount) / input.requestedAmount + scorePenalty,
      timeframe,
      resulting: snapshot({ ...base, requestedAmount: amount })
    });
  }

  const current = Number(input.monthlyObligations) || 0;
  if (current > 0) {
    const halved = { ...base, monthlyObligations: current / 2 };
    const amountAfterHalving = maxApprovableAmount(halved);
    if (amountAfterHalving) {
      const amount = Math.min(amountAfterHalving, input.requestedAmount);
      options.push({
        lever: 'combo-obligations-amount',
        title: 'Halve existing EMIs and adjust the loan',
        description: `${scoreText}${needsScore ? 'c' : 'C'}ut existing EMIs from ${inr(current)} to ${inr(current / 2)} and request ${inr(amount)}.`,
        change: [...scoreStep, { field: 'monthlyObligations', from: current, to: current / 2 }, { field: 'requestedAmount', from: input.requestedAmount, to: amount }],
        effort: 0.5 + (input.requestedAmount - amount) / input.requestedAmount + scorePenalty,
        timeframe: '1-3 months',
        resulting: snapshot({ ...halved, requestedAmount: amount })
      });
    }
  }
  return options;
}

export function buildPathToApproval(input) {
  const current = evaluate(input);
  if (current.recommendation === 'APPROVE') {
    return { needed: false, currentRecommendation: 'APPROVE', options: [], prerequisites: [] };
  }

  const policy = getPolicy(input.loanType);
  const prerequisites = [];
  if ((input.docCompleteness ?? 1) < 0.999) prerequisites.push('Upload and get every required document verified.');
  if ((Number(input.fraudScore) || 0) >= 60) prerequisites.push('Resolve the flagged document discrepancies with the reviewing officer.');

  const singles = [amountOption(input, policy), tenureOption(input, policy), obligationsOption(input), creditScoreOption(input)].filter(Boolean);
  const options = (singles.length < 2 ? singles.concat(comboOptions(input, policy)) : singles)
    .sort((left, right) => left.effort - right.effort)
    .slice(0, 5)
    .map((option, index) => ({ ...option, rank: index + 1, effort: Number(option.effort.toFixed(3)) }));

  return {
    needed: true,
    currentRecommendation: current.recommendation,
    options,
    prerequisites,
    note: options.length ? null : 'No realistic change to amount, tenure, obligations or score reaches approval; a co-applicant or collateral would be required.'
  };
}
