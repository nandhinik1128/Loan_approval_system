import fs from 'node:fs';

// Loads the JSON exported by train_model.py and scores applicants in pure JavaScript (no Python at runtime).
//
// Explainability: for a logistic model, SHAP values have a closed form in log-odds space,
//     phi_j = beta_j * (x_j - E[x_j])        and        logit(x) = baseLogit + sum_j phi_j
// so the explanation is exact (not sampled) and additive by construction - a property the unit tests assert.

const model = JSON.parse(fs.readFileSync(new URL('./model.json', import.meta.url), 'utf8'));

export const MODEL_VERSION = model.version;
export const MODEL_METADATA = {
  version: model.version,
  type: model.type,
  dataSource: model.dataSource,
  trainedAt: model.trainedAt,
  metrics: { auc: model.metrics.auc, ks: model.metrics.ks, brier: model.metrics.brier, defaultRate: model.metrics.defaultRateTest }
};

// Inputs are clipped to a sane domain so that a typo (e.g. income 1) cannot extrapolate the linear model to absurd scores.
const BOUNDS = {
  credit_score: [300, 900],
  existing_dti: [0, 1.5],
  emi_to_income: [0, 1.5],
  lti: [0, 15],
  ltv: [0, 1.5],
  is_secured: [0, 1],
  tenure_years: [0, 40],
  self_employed: [0, 1],
  doc_completeness: [0, 1],
  fraud_risk: [0, 1]
};

const sigmoid = (value) => 1 / (1 + Math.exp(-value));
const clip = (value, [low, high]) => Math.min(high, Math.max(low, value));

export const baselinePd = sigmoid(model.baselineLogit);

export function predict(features) {
  let logit = model.intercept;
  const contributions = [];

  for (const feature of model.features) {
    const raw = Number(features[feature.name]);
    const value = clip(Number.isFinite(raw) ? raw : feature.mean, BOUNDS[feature.name]);
    logit += feature.coef * value;
    contributions.push({
      feature: feature.name,
      label: feature.label,
      value,
      baseline: feature.mean,
      logOdds: feature.coef * (value - feature.mean)
    });
  }

  const pd = sigmoid(logit);
  const totalLogOdds = logit - model.baselineLogit;
  const totalPdShift = pd - baselinePd;

  // Convert log-odds contributions into percentage-point impact on PD by allocating the total PD shift
  // proportionally to each feature's share of the log-odds shift (additive: the parts sum to the whole).
  for (const contribution of contributions) {
    contribution.ppImpact = Math.abs(totalLogOdds) < 1e-9 ? 0 : (totalPdShift * contribution.logOdds) / totalLogOdds;
    contribution.direction = contribution.logOdds > 0 ? 'increases-risk' : contribution.logOdds < 0 ? 'reduces-risk' : 'neutral';
  }

  return { pd, logit, baselineLogit: model.baselineLogit, baselinePd, contributions };
}
