import { useEffect, useMemo, useRef, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import client from '../api/client.js';
import { buildAmortizationSchedule, calculateEmi, CHART_COLORS, compactInr, inr, summarizeByYear } from '../utils/finance.js';
import ExplanationPanel from './ExplanationPanel.jsx';
import { Card } from './ui.jsx';

const FOIR_CAP = { 'home-loan': 55, 'mortgage-loan': 55, 'personal-loan': 50, 'vehicle-loan': 55, 'business-loan': 60, 'education-loan': 55, 'gold-loan': 65, 'agricultural-loan': 60 };

function Slider({ label, name, value, min, max, step, onChange, format }) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <label htmlFor={`sim-${name}`} className="text-slate-300">{label}</label>
        <span className="font-semibold tabular-nums text-white">{format ? format(value) : value}</span>
      </div>
      <input id={`sim-${name}`} type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(name, Number(event.target.value))} className="mt-2 w-full accent-[#d6a74c]" />
    </div>
  );
}

function FoirGauge({ foir, cap }) {
  const clamped = Math.min(100, foir);
  const over = foir > cap;
  return (
    <div>
      <div className="flex justify-between text-xs text-slate-400"><span>FOIR (obligations + new EMI) / income</span><span className={over ? 'font-semibold text-rose-300' : 'text-emerald-300'}>{foir.toFixed(1)}% · cap {cap}%</span></div>
      <div className="relative mt-2 h-3 rounded-full bg-white/10" role="meter" aria-valuenow={Math.round(foir)} aria-valuemin={0} aria-valuemax={100} aria-label="FOIR">
        <div className="h-3 rounded-full transition-all" style={{ width: `${clamped}%`, background: over ? '#ef6f6c' : '#7fd1b9' }} />
        <div className="absolute -top-1 h-5 w-0.5 bg-gold" style={{ left: `${cap}%` }} title={`Policy cap ${cap}%`} />
      </div>
      <div className="mt-1 text-xs text-slate-500">{over ? '✕ Over the policy cap: this will be declined.' : '✓ Within the policy cap.'}</div>
    </div>
  );
}

// Instant client-side maths (EMI, FOIR, schedule) + debounced server call for the model's PD, SHAP explanation and path to approval.
export default function LoanSimulator({ initial, onApply, title = 'What-if loan simulator', applyLabel = 'Use these numbers in my application' }) {
  const [values, setValues] = useState(initial);
  const [remote, setRemote] = useState(null);
  const [remoteError, setRemoteError] = useState('');
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [page, setPage] = useState(0);
  const sequence = useRef(0);

  useEffect(() => setValues(initial), [initial]);

  const set = (name, value) => setValues((current) => ({ ...current, [name]: value }));
  const schedule = useMemo(() => buildAmortizationSchedule(values.requestedAmount, values.interestRate, values.tenureMonths), [values.requestedAmount, values.interestRate, values.tenureMonths]);
  const yearly = useMemo(() => summarizeByYear(schedule.rows), [schedule]);
  const emi = calculateEmi(values.requestedAmount, values.interestRate, values.tenureMonths);
  const foir = values.monthlyIncome > 0 ? ((Number(values.monthlyObligations) + emi) / values.monthlyIncome) * 100 : 999;
  const cap = FOIR_CAP[values.loanType] ?? 50;

  useEffect(() => {
    const ticket = ++sequence.current;
    setLoadingRemote(true);
    const timer = setTimeout(async () => {
      try {
        const payload = { loanType: values.loanType, employmentType: values.employmentType, requestedAmount: values.requestedAmount, monthlyIncome: values.monthlyIncome, monthlyObligations: values.monthlyObligations, creditScore: values.creditScore, tenureMonths: values.tenureMonths, interestRate: values.interestRate, propertyValue: values.propertyValue || 0 };
        if (values.dateOfBirth) payload.dateOfBirth = values.dateOfBirth;
        const response = await client.post('/applications/simulate', payload);
        if (ticket === sequence.current) { setRemote(response.data.simulation); setRemoteError(''); }
      } catch (exception) {
        if (ticket === sequence.current) setRemoteError(exception.response?.data?.message || exception.message);
      } finally {
        if (ticket === sequence.current) setLoadingRemote(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [values]);

  // A path-to-approval option carries one {field,to} change or a list of them (combo options).
  const applyChange = (change) => {
    const allowed = new Set(['requestedAmount', 'tenureMonths', 'monthlyObligations', 'creditScore', 'interestRate']);
    const changes = Array.isArray(change) ? change : [change];
    setValues((current) => {
      const next = { ...current };
      changes.forEach((item) => { if (item && allowed.has(item.field) && Number.isFinite(Number(item.to))) next[item.field] = Math.round(Number(item.to)); });
      return next;
    });
  };

  const pageSize = 12;
  const rows = schedule.rows.slice(page * pageSize, page * pageSize + pageSize);
  const pages = Math.max(1, Math.ceil(schedule.rows.length / pageSize));
  const chartData = yearly.map((year) => ({ year: `Y${year.year}`, Principal: Math.round(year.principal), Interest: Math.round(year.interest) }));
  const secured = ['home-loan', 'mortgage-loan', 'vehicle-loan', 'gold-loan'].includes(values.loanType);

  return (
    <Card title={title} subtitle="Move a slider and the EMI, FOIR and schedule update instantly; the credit model re-scores a moment later." action={onApply ? <button type="button" onClick={() => onApply(values)} className="rounded-2xl bg-gold px-4 py-2 text-sm font-semibold text-ink">{applyLabel}</button> : null}>
      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <div className="space-y-4">
          <Slider label="Loan amount" name="requestedAmount" value={values.requestedAmount} min={50000} max={values.loanType === 'home-loan' || values.loanType === 'mortgage-loan' ? 30000000 : 5000000} step={50000} onChange={set} format={inr} />
          <Slider label="Tenure (months)" name="tenureMonths" value={values.tenureMonths} min={6} max={360} step={6} onChange={set} format={(v) => `${v} (${(v / 12).toFixed(1)} yr)`} />
          <Slider label="Interest rate (% p.a.)" name="interestRate" value={values.interestRate} min={6} max={24} step={0.1} onChange={set} format={(v) => `${Number(v).toFixed(1)}%`} />
          <Slider label="Monthly income" name="monthlyIncome" value={values.monthlyIncome} min={10000} max={1000000} step={5000} onChange={set} format={inr} />
          <Slider label="Existing monthly obligations" name="monthlyObligations" value={values.monthlyObligations} min={0} max={400000} step={1000} onChange={set} format={inr} />
          <Slider label="Credit score" name="creditScore" value={values.creditScore} min={300} max={900} step={5} onChange={set} />
          {secured ? <Slider label="Collateral value" name="propertyValue" value={values.propertyValue || 0} min={0} max={60000000} step={100000} onChange={set} format={inr} /> : null}
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-2xl border border-white/10 bg-white/5 p-3"><div className="text-[10px] uppercase tracking-[0.25em] text-slate-400">EMI</div><div className="mt-1 text-lg font-bold text-white tabular-nums">{inr(emi)}</div></div>
            <div className="rounded-2xl border border-white/10 bg-white/5 p-3"><div className="text-[10px] uppercase tracking-[0.25em] text-slate-400">Total interest</div><div className="mt-1 text-lg font-bold text-white tabular-nums">{compactInr(schedule.totals.totalInterest)}</div></div>
            <div className="rounded-2xl border border-white/10 bg-white/5 p-3"><div className="text-[10px] uppercase tracking-[0.25em] text-slate-400">Total payable</div><div className="mt-1 text-lg font-bold text-white tabular-nums">{compactInr(schedule.totals.totalPayable)}</div></div>
          </div>
          <FoirGauge foir={foir} cap={cap} />
          <div role="img" aria-label="Yearly principal and interest paid" className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.08)" vertical={false} />
                <XAxis dataKey="year" stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 11 }} interval="preserveStartEnd" />
                <YAxis stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 11 }} tickFormatter={compactInr} width={64} />
                <Tooltip contentStyle={{ background: '#08111f', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 12 }} formatter={(value) => inr(value)} />
                <Area type="monotone" dataKey="Principal" stackId="1" stroke={CHART_COLORS[0]} fill={CHART_COLORS[0]} fillOpacity={0.55} strokeWidth={2} />
                <Area type="monotone" dataKey="Interest" stackId="1" stroke={CHART_COLORS[1]} fill={CHART_COLORS[1]} fillOpacity={0.55} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="flex gap-4 text-xs text-slate-300"><span><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: CHART_COLORS[0] }} />Principal per year</span><span><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: CHART_COLORS[1] }} />Interest per year</span></div>
        </div>
      </div>

      <div className="mt-6 rounded-2xl border border-white/10 bg-white/5 p-4">
        <div className="mb-3 flex items-center justify-between text-xs text-slate-400"><span>Amortization schedule · {schedule.rows.length} instalments</span>
          <span className="flex items-center gap-2"><button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} className="rounded-full border border-white/10 px-3 py-1 disabled:opacity-40">Prev</button> {page + 1}/{pages} <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} className="rounded-full border border-white/10 px-3 py-1 disabled:opacity-40">Next</button></span></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[28rem] text-right text-xs tabular-nums text-slate-200">
          <thead className="text-slate-400"><tr><th className="py-1 text-left">#</th><th>Instalment</th><th>Principal</th><th>Interest</th><th>Balance</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.month} className="border-t border-white/5"><td className="py-1 text-left">{row.month}</td><td>{inr(row.payment)}</td><td>{inr(row.principal)}</td><td>{inr(row.interest)}</td><td>{inr(row.balance)}</td></tr>)}</tbody>
        </table></div>
      </div>

      <div className="mt-6 border-t border-white/10 pt-6">
        <div className="mb-4 flex items-center gap-2 text-xs uppercase tracking-[0.25em] text-slate-400">AI credit assessment {loadingRemote ? <span className="animate-pulse text-gold">re-scoring…</span> : null}</div>
        {remoteError ? <p className="text-sm text-rose-200">{remoteError}</p> : null}
        {remote ? <ExplanationPanel underwriting={remote} onApplyChange={applyChange} compact /> : !remoteError ? <p className="text-sm text-slate-400">Scoring…</p> : null}
      </div>
    </Card>
  );
}
