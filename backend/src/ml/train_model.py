#!/usr/bin/env python3
"""
Trains the probability-of-default (PD) model used by the Node underwriting engine and exports it as JSON.

    python3 src/ml/train_model.py                      # synthetic data (default, reproducible)
    python3 src/ml/train_model.py --csv loans.csv      # your own labelled data (see FEATURES + a 0/1 `default` column)

Why logistic regression: it is monotonic, calibrated, auditable, and its SHAP values have a closed form
(phi_j = beta_j * (x_j - E[x_j]) in log-odds space), so the Node service can explain every score without a Python runtime.

HONESTY NOTE: the bundled model is trained on SYNTHETIC applicants whose default labels come from a hand-written
domain-knowledge data-generating process. The AUC below therefore measures how well the pipeline recovers that
process - not real-world predictive power. Plug in a real dataset with --csv before making any real-world claim.
"""
import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, roc_auc_score, roc_curve
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler

SEED = 42

FEATURES = [
    # name, human label, unit
    ("credit_score", "Credit score", "points"),
    ("existing_dti", "Existing debt-to-income", "ratio"),
    ("emi_to_income", "New EMI as share of income", "ratio"),
    ("lti", "Loan-to-annual-income", "x"),
    ("ltv", "Loan-to-value (collateral)", "ratio"),
    ("is_secured", "Secured by collateral", "flag"),
    ("tenure_years", "Loan tenure", "years"),
    ("self_employed", "Self-employed income", "flag"),
    ("doc_completeness", "Document completeness", "ratio"),
    ("fraud_risk", "Document fraud risk", "ratio"),
]
NAMES = [f[0] for f in FEATURES]


def emi(principal, annual_rate, months):
    r = annual_rate / 12 / 100
    f = (1 + r) ** months
    return principal * r * f / (f - 1)


def synthesize(n, rng):
    """Synthetic Indian retail-lending applicants. Labels come from a domain-knowledge logit plus noise."""
    credit = np.clip(rng.normal(705, 75, n), 300, 900)
    income = np.exp(rng.normal(np.log(65000), 0.55, n))  # monthly income, INR
    existing = np.clip(rng.beta(2, 5, n) * 0.95, 0, 0.9)
    secured = rng.random(n) < 0.55
    self_emp = (rng.random(n) < 0.30).astype(float)

    lti = np.where(secured, rng.uniform(0.8, 3.8, n), rng.uniform(0.1, 1.1, n))
    amount = lti * income * 12
    tenure_years = np.where(secured, rng.choice([5, 10, 15, 20, 25, 30], n), rng.choice([1, 2, 3, 4, 5], n))
    rate = rng.uniform(8.0, 16.0, n)
    emi_to_income = np.array([emi(a, r_, t * 12) for a, r_, t in zip(amount, rate, tenure_years)]) / income
    ltv = np.where(secured, rng.uniform(0.40, 0.95, n), 0.0)

    doc_completeness = np.where(rng.random(n) < 0.88, 1.0, rng.uniform(0.6, 0.98, n))
    fraud_risk = np.where(rng.random(n) < 0.93, rng.uniform(0.0, 0.12, n), rng.uniform(0.25, 1.0, n))

    X = np.column_stack([credit, existing, emi_to_income, lti, ltv, secured.astype(float), tenure_years, self_emp, doc_completeness, fraud_risk])

    z = (
        -3.35
        - 0.0120 * (credit - 700)
        + 4.0 * (existing - 0.25)
        + 3.2 * (emi_to_income - 0.25)
        + 0.25 * (lti - 1.5)
        + 1.6 * (ltv - 0.70) * secured
        + 0.04 * (tenure_years - 10)
        + 0.35 * self_emp
        - 1.5 * (doc_completeness - 0.95)
        + 3.0 * fraud_risk
        - 0.40 * secured
        + rng.normal(0, 0.35, n)
    )
    p = 1 / (1 + np.exp(-z))
    y = (rng.random(n) < p).astype(int)
    return X, y


def ks_statistic(y, p):
    fpr, tpr, _ = roc_curve(y, p)
    return float(np.max(tpr - fpr))


def calibration_table(y, p, bins=10):
    order = np.argsort(p)
    chunks = np.array_split(order, bins)
    return [
        {"decile": i + 1, "meanPredicted": round(float(p[c].mean()), 4), "observedRate": round(float(y[c].mean()), 4), "n": int(len(c))}
        for i, c in enumerate(chunks)
    ]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--csv", help="CSV with the FEATURES columns plus a binary `default` column")
    parser.add_argument("--rows", type=int, default=30000)
    parser.add_argument("--out", default=str(Path(__file__).with_name("model.json")))
    args = parser.parse_args()

    rng = np.random.default_rng(SEED)
    if args.csv:
        import pandas as pd

        frame = pd.read_csv(args.csv)
        X, y = frame[NAMES].to_numpy(dtype=float), frame["default"].to_numpy(dtype=int)
        source = f"csv:{Path(args.csv).name}"
    else:
        X, y = synthesize(args.rows, rng)
        source = "synthetic"

    X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=SEED, stratify=y)

    scaler = StandardScaler().fit(X_train)
    model = LogisticRegression(C=1.0, max_iter=1000).fit(scaler.transform(X_train), y_train)
    p_test = model.predict_proba(scaler.transform(X_test))[:, 1]

    # Benchmark only: shows what a non-linear model would add on the same split.
    gbm = GradientBoostingClassifier(random_state=SEED).fit(X_train, y_train)
    gbm_auc = roc_auc_score(y_test, gbm.predict_proba(X_test)[:, 1])

    coef_std = model.coef_[0]
    coef_raw = coef_std / scaler.scale_
    intercept_raw = float(model.intercept_[0] - np.sum(coef_std * scaler.mean_ / scaler.scale_))
    means = X_train.mean(axis=0)
    baseline_logit = float(intercept_raw + np.sum(coef_raw * means))

    metrics = {
        "auc": round(float(roc_auc_score(y_test, p_test)), 4),
        "ks": round(ks_statistic(y_test, p_test), 4),
        "brier": round(float(brier_score_loss(y_test, p_test)), 4),
        "benchmarkGbmAuc": round(float(gbm_auc), 4),
        "defaultRateTrain": round(float(y_train.mean()), 4),
        "defaultRateTest": round(float(y_test.mean()), 4),
        "nTrain": int(len(y_train)),
        "nTest": int(len(y_test)),
        "calibration": calibration_table(y_test, p_test),
    }

    payload = {
        "type": "logistic-regression",
        "dataSource": source,
        "trainedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "intercept": intercept_raw,
        "baselineLogit": baseline_logit,
        "features": [
            {
                "name": name,
                "label": label,
                "unit": unit,
                "mean": round(float(means[i]), 6),
                "std": round(float(scaler.scale_[i]), 6),
                "coef": round(float(coef_raw[i]), 8),
            }
            for i, (name, label, unit) in enumerate(FEATURES)
        ],
        "metrics": metrics,
    }
    digest = hashlib.sha256(json.dumps({k: payload[k] for k in ("intercept", "features")}, sort_keys=True).encode()).hexdigest()[:8]
    payload["version"] = f"pd-logreg-{digest}"

    Path(args.out).write_text(json.dumps(payload, indent=2) + "\n")
    print(f"model {payload['version']} ({source}) -> {args.out}")
    print(f"AUC {metrics['auc']}  KS {metrics['ks']}  Brier {metrics['brier']}  (GBM benchmark AUC {metrics['benchmarkGbmAuc']})")
    print(f"default rate: train {metrics['defaultRateTrain']}  test {metrics['defaultRateTest']}")
    for f in payload["features"]:
        print(f"  {f['name']:<18} coef {f['coef']:>10.5f}   mean {f['mean']:>12.4f}")


if __name__ == "__main__":
    main()
