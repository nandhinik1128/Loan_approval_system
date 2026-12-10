import { CHART_COLORS } from '../utils/finance.js';
import StatusPill from './StatusPill.jsx';

const FEATURE_LABEL = {
  credit_score: 'Credit score',
  existing_dti: 'Existing obligations',
  emi_to_income: 'New EMI vs income',
  lti: 'Loan vs annual income',
  ltv: 'Loan vs collateral',
  is_secured: 'Secured loan',
  tenure_years: 'Tenure',
  self_employed: 'Income type',
  doc_completeness: 'Documents verified',
  fraud_risk: 'Document risk'
};

// SHAP-style horizontal bars: each bar is that feature's exact additive push on default probability (percentage points),
// centred on the portfolio-average borrower. Red pushes risk up, teal pulls it down; the sign is also written out.
function ContributionBars({ contributions = [] }) {
  const top = contributions.slice(0, 8);
  const max = Math.max(0.01, ...top.map((item) => Math.abs(item.ppImpact)));
  return (
    <ul className="space-y-2" aria-label="Feature contributions to default risk">
      {top.map((item) => {
        const width = (Math.abs(item.ppImpact) / max) * 50;
        const up = item.ppImpact > 0;
        return (
          <li key={item.feature} className="grid grid-cols-[7.5rem_1fr_4.5rem] items-center gap-3 text-xs sm:grid-cols-[10rem_1fr_5rem]" title={item.text}>
            <span className="truncate text-slate-300">{FEATURE_LABEL[item.feature] || item.label}</span>
            <span className="relative h-3 rounded-full bg-white/5">
              <span className="absolute inset-y-0 left-1/2 w-px bg-white/25" />
              <span className="absolute inset-y-0 rounded-full" style={{ width: `${width}%`, [up ? 'left' : 'right']: '50%', background: up ? '#ef6f6c' : '#7fd1b9' }} />
            </span>
            <span className={`text-right font-semibold tabular-nums ${up ? 'text-rose-300' : 'text-emerald-300'}`}>{up ? '▲ +' : '▼ −'}{Math.abs(item.ppImpact * 100).toFixed(1)} pp</span>
          </li>
        );
      })}
    </ul>
  );
}

function RuleList({ rules = [] }) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {rules.map((rule) => (
        <li key={rule.id} className={`rounded-2xl border p-3 text-xs ${rule.passed ? 'border-white/10 bg-white/5' : rule.severity === 'hard' ? 'border-rose-500/30 bg-rose-500/10' : 'border-amber-500/30 bg-amber-500/10'}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-white">{rule.passed ? '✓' : rule.severity === 'hard' ? '✕' : '!'} {rule.label}</span>
            <span className="uppercase tracking-widest text-slate-400">{rule.severity}</span>
          </div>
          <p className="mt-1 leading-5 text-slate-300">{rule.detail}</p>
        </li>
      ))}
    </ul>
  );
}

export function PathToApproval({ path, onApply }) {
  if (!path) return null;
  if (!path.needed) return <p className="text-sm text-emerald-200">No changes needed: the engine already recommends approval.</p>;
  return (
    <div className="space-y-3">
      {path.prerequisites?.length ? (
        <ul className="rounded-2xl border border-amber-500/20 bg-amber-500/10 p-3 text-xs leading-5 text-amber-100">
          {path.prerequisites.map((item) => <li key={item}>• {item}</li>)}
        </ul>
      ) : null}
      {path.options?.length ? (
        <ol className="grid gap-3 md:grid-cols-2">
          {path.options.map((option, index) => (
            <li key={`${option.lever}-${index}`} className="rounded-2xl border border-white/10 bg-white/5 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-white">{index + 1}. {option.title}</span>
                <StatusPill value={option.effort} />
              </div>
              <p className="mt-2 text-xs leading-5 text-slate-300">{option.description}</p>
              <p className="mt-2 text-xs text-mint">→ {option.resulting}</p>
              <p className="mt-1 text-xs text-slate-500">Typical timeframe: {option.timeframe}</p>
              {onApply && option.change ? <button type="button" onClick={() => onApply(option.change)} className="mt-3 rounded-full border border-gold/40 px-3 py-1 text-xs font-semibold text-gold hover:bg-gold/10">Try this in the simulator</button> : null}
            </li>
          ))}
        </ol>
      ) : <p className="text-sm text-slate-300">{path.note || 'No single change flips the outcome; see the prerequisites above.'}</p>}
    </div>
  );
}

export default function ExplanationPanel({ underwriting, onApplyChange, compact = false, showModel = false }) {
  if (!underwriting) return <p className="text-sm text-slate-400">No underwriting result yet.</p>;
  const { recommendation, rationale, riskScore, riskBand, ml, rules = [], reasons, pathToApproval, suggestedRate, model } = underwriting;

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4"><div className="text-xs uppercase tracking-[0.25em] text-slate-400">Engine says</div><div className="mt-2"><StatusPill value={recommendation} /></div></div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4"><div className="text-xs uppercase tracking-[0.25em] text-slate-400">Risk score</div><div className="mt-1 text-2xl font-bold text-white">{riskScore}<span className="text-sm text-slate-400">/100 · band {riskBand}</span></div></div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4"><div className="text-xs uppercase tracking-[0.25em] text-slate-400">Default risk (PD)</div><div className="mt-1 text-2xl font-bold text-white">{(ml.pd * 100).toFixed(1)}%</div><div className="text-xs text-slate-400">portfolio average {(ml.baselinePd * 100).toFixed(1)}%</div></div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4"><div className="text-xs uppercase tracking-[0.25em] text-slate-400">Risk-based rate</div><div className="mt-1 text-2xl font-bold text-white">{suggestedRate}%</div></div>
      </div>
      <p className="text-sm leading-6 text-slate-300">{rationale} <span className="text-slate-500">This is a recommendation; a human financier signs the final decision.</span></p>

      <div>
        <h3 className="text-sm font-semibold uppercase tracking-[0.2em] text-gold">Why this risk (SHAP contributions)</h3>
        <div className="mt-3"><ContributionBars contributions={ml.contributions} /></div>
        {reasons ? (
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <ul className="space-y-1 text-xs leading-5 text-rose-100">{reasons.adverse.map((text) => <li key={text}>▲ {text}</li>)}</ul>
            <ul className="space-y-1 text-xs leading-5 text-emerald-100">{reasons.positive.map((text) => <li key={text}>▼ {text}</li>)}</ul>
          </div>
        ) : null}
      </div>

      {!compact ? (
        <div>
          <h3 className="text-sm font-semibold uppercase tracking-[0.2em] text-gold">Policy rules</h3>
          <div className="mt-3"><RuleList rules={rules} /></div>
        </div>
      ) : null}

      <div>
        <h3 className="text-sm font-semibold uppercase tracking-[0.2em] text-gold">Path to approval</h3>
        <div className="mt-3"><PathToApproval path={pathToApproval} onApply={onApplyChange} /></div>
      </div>

      {showModel && model ? (
        <p className="text-xs leading-5 text-slate-500">
          Model {model.version} · {model.type} · trained on <span style={{ color: CHART_COLORS[3] }}>{model.dataSource}</span> data · AUC {model.metrics?.auc} · KS {model.metrics?.ks}.
          Synthetic data means AUC measures recovery of the generating process, not real-world power.
        </p>
      ) : null}
    </div>
  );
}
