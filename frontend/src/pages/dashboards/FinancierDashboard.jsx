import { useEffect, useState } from 'react';
import client from '../../api/client.js';
import AnalyticsCharts from '../../components/AnalyticsCharts.jsx';
import ApplicationQueue from '../../components/ApplicationQueue.jsx';
import AuditTimeline from '../../components/AuditTimeline.jsx';
import DocumentChecklist from '../../components/DocumentChecklist.jsx';
import ExplanationPanel from '../../components/ExplanationPanel.jsx';
import MetricCard from '../../components/MetricCard.jsx';
import OfferNegotiation from '../../components/OfferNegotiation.jsx';
import StatusPill from '../../components/StatusPill.jsx';
import useStaffApplications, { openDocument } from '../../components/useStaffApplications.js';
import { apiError, Card, Field, ghostButton, inputClass, Notice, primaryButton } from '../../components/ui.jsx';
import { inr } from '../../utils/finance.js';

const decisions = ['SANCTION', 'SANCTION WITH CONDITIONS', 'REJECT', 'REQUEST MORE DOCUMENTS'];
const engineToDecision = { APPROVE: 'SANCTION', DECLINE: 'REJECT', REFER: 'SANCTION WITH CONDITIONS' };

export default function FinancierDashboard() {
  const { applications, selectedId, setSelectedId, selected, refresh } = useStaffApplications();
  const [form, setForm] = useState({ decision: 'SANCTION', interestRate: '', tenureMonths: '', overrideReason: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [tab, setTab] = useState('desk');

  useEffect(() => {
    if (!selected) return;
    setForm({ decision: engineToDecision[selected.underwriting?.recommendation] || 'SANCTION', interestRate: selected.interestRate, tenureMonths: selected.tenureMonths, overrideReason: '' });
    setMessage(''); setError('');
  }, [selected?.id]);

  const engine = selected?.underwriting?.recommendation;
  const isOverride = selected && ((engine === 'DECLINE' && form.decision.startsWith('SANCTION')) || (engine === 'APPROVE' && form.decision === 'REJECT'));
  const set = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));

  const save = async () => {
    setError(''); setMessage('');
    try {
      await client.patch(`/applications/${selectedId}/financier-decision`, { financierDecision: form.decision, interestRate: Number(form.interestRate) || undefined, tenureMonths: Number(form.tenureMonths) || undefined, overrideReason: form.overrideReason || undefined });
      setMessage('Decision saved and recorded in the audit trail.');
      await refresh();
    } catch (exception) { setError(apiError(exception)); }
  };

  const downloadLetter = async () => {
    try {
      const response = await client.get(`/applications/${selectedId}/decision-letter`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([response.data], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url; link.download = `loan-decision-${selectedId}.pdf`; link.click();
      window.URL.revokeObjectURL(url);
    } catch (exception) { setError(apiError(exception)); }
  };

  const fraud = selected?.underwriting?.fraud;
  return (
    <div className="space-y-6">
      <div className="flex gap-2">
        {[['desk', 'Decision desk'], ['analytics', 'Portfolio analytics']].map(([id, label]) => <button key={id} onClick={() => setTab(id)} className={`rounded-full px-4 py-2 text-sm ${tab === id ? 'bg-gold font-semibold text-ink' : 'border border-white/10 text-slate-300 hover:bg-white/5'}`}>{label}</button>)}
      </div>

      {tab === 'analytics' ? <AnalyticsCharts /> : (
        <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
          <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1">
              <MetricCard label="Applications" value={applications.length} tone="mint" />
              <MetricCard label="Selected risk" value={selected ? `${selected.riskScore ?? 0}/100` : '—'} hint={selected?.riskBand ? `Band ${selected.riskBand}` : undefined} tone="danger" />
            </div>
            <ApplicationQueue applications={applications} selectedId={selectedId} onSelect={setSelectedId} statusKey="financierDecision" />
          </div>

          <section className="space-y-6">
            {selected ? (
              <>
                <Card title="Loan structuring" subtitle={`${selected.applicantName} · ${selected.loanType} · ${inr(selected.requestedAmount)}`} action={<StatusPill value={selected.status} />}>
                  <div className="grid gap-3 text-sm md:grid-cols-3">
                    <div className="rounded-2xl border border-white/10 bg-white/5 p-3"><div className="text-xs uppercase tracking-[0.2em] text-slate-400">Engine recommends</div><div className="mt-1"><StatusPill value={engine} /></div></div>
                    <div className="rounded-2xl border border-white/10 bg-white/5 p-3"><div className="text-xs uppercase tracking-[0.2em] text-slate-400">Document fraud</div><div className="mt-1 text-white">{fraud ? `${fraud.score}/100 · ${fraud.level}` : '—'}</div></div>
                    <div className="rounded-2xl border border-white/10 bg-white/5 p-3"><div className="text-xs uppercase tracking-[0.2em] text-slate-400">Admin said</div><div className="mt-1 text-white">{selected.adminRecommendation}</div></div>
                  </div>
                  <div className="mt-5 grid gap-3 md:grid-cols-3">
                    <Field label="Decision"><select name="decision" value={form.decision} onChange={set} className={inputClass}>{decisions.map((decision) => <option key={decision}>{decision}</option>)}</select></Field>
                    <Field label="Interest rate (%)"><input name="interestRate" type="number" step="0.05" value={form.interestRate} onChange={set} className={inputClass} /></Field>
                    <Field label="Tenure (months)"><input name="tenureMonths" type="number" value={form.tenureMonths} onChange={set} className={inputClass} /></Field>
                    {isOverride ? <div className="md:col-span-3"><Field label="Override reason (required, min 15 characters)" hint="You are going against the engine's recommendation; this is stored in the audit trail and counted in model-governance stats."><textarea name="overrideReason" value={form.overrideReason} onChange={set} rows={2} className={inputClass} /></Field></div> : null}
                  </div>
                  <div className="mt-5 flex flex-wrap gap-3">
                    <button onClick={save} className={primaryButton}>Save decision</button>
                    {['sanctioned', 'conditional'].includes(selected.status) ? <button onClick={downloadLetter} className={ghostButton}>Generate PDF sanction letter</button> : null}
                  </div>
                  <div className="mt-4 space-y-2"><Notice tone="success">{message}</Notice><Notice tone="error">{error}</Notice></div>
                </Card>

                <Card title="AI assessment"><ExplanationPanel underwriting={selected.underwriting} showModel /></Card>
                <OfferNegotiation application={selected} role="financier" onChanged={refresh} />
                <DocumentChecklist documents={selected.checklist} showInstructions={false} staff onOpenFile={(document) => openDocument(selected.id, document)} />
                <AuditTimeline applicationId={selected.id} refreshKey={selected.updatedAt || selected.status} />
              </>
            ) : <Card><p className="text-slate-300">No application selected.</p></Card>}
          </section>
        </div>
      )}
    </div>
  );
}
