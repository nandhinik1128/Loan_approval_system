import { useEffect, useState } from 'react';
import client from '../../api/client.js';
import AnalyticsCharts from '../../components/AnalyticsCharts.jsx';
import ApplicationQueue from '../../components/ApplicationQueue.jsx';
import AuditTimeline from '../../components/AuditTimeline.jsx';
import DocumentChecklist from '../../components/DocumentChecklist.jsx';
import ExplanationPanel from '../../components/ExplanationPanel.jsx';
import StatusPill from '../../components/StatusPill.jsx';
import useStaffApplications, { openDocument } from '../../components/useStaffApplications.js';
import { apiError, Card, ghostButton, inputClass, Notice, primaryButton } from '../../components/ui.jsx';
import { inr } from '../../utils/finance.js';

const blankReview = { adminRecommendation: 'CONDITIONAL APPROVE', note: '', flaggedDocuments: [], mismatchedDocuments: [] };

export default function AdminDashboard() {
  const { applications, selectedId, setSelectedId, selected, refresh } = useStaffApplications();
  const [review, setReview] = useState(blankReview);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [tab, setTab] = useState('review');

  useEffect(() => { setReview(blankReview); setMessage(''); setError(''); }, [selectedId]);

  const toggle = (key, id, checked) => setReview((current) => ({ ...current, [key]: checked ? [...new Set([...current[key], id])] : current[key].filter((item) => item !== id) }));
  const run = async (action, success) => {
    setError(''); setMessage('');
    try { await action(); setMessage(success); await refresh(); } catch (exception) { setError(apiError(exception)); }
  };
  const saveReview = () => run(() => client.patch(`/applications/${selectedId}/admin-review`, { adminRecommendation: review.adminRecommendation, flaggedDocuments: review.flaggedDocuments, mismatchedDocuments: review.mismatchedDocuments, note: review.note || undefined }), 'Review saved.');
  const addNote = () => review.note.trim() && run(async () => { await client.post(`/applications/${selectedId}/notes`, { note: review.note }); setReview((current) => ({ ...current, note: '' })); }, 'Note added to the audit trail.');

  const fraud = selected?.underwriting?.fraud;
  const engine = selected?.underwriting?.recommendation;
  return (
    <div className="space-y-6">
      <div className="flex gap-2">
        {[['review', 'Review queue'], ['analytics', 'Portfolio analytics']].map(([id, label]) => <button key={id} onClick={() => setTab(id)} className={`rounded-full px-4 py-2 text-sm ${tab === id ? 'bg-gold font-semibold text-ink' : 'border border-white/10 text-slate-300 hover:bg-white/5'}`}>{label}</button>)}
      </div>

      {tab === 'analytics' ? <AnalyticsCharts /> : (
        <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
          <ApplicationQueue applications={applications} selectedId={selectedId} onSelect={setSelectedId} />
          <section className="space-y-6">
            {selected ? (
              <>
                <Card title="Application review" subtitle={`${selected.applicantName} · ${selected.applicantEmail}`} action={<StatusPill value={selected.status} />}>
                  <div className="grid gap-3 text-sm text-slate-300 md:grid-cols-3">
                    {[['Amount', inr(selected.requestedAmount)], ['Credit score', selected.creditScore], ['Existing DTI', `${selected.debtToIncome}%`], ['Engine', engine], ['Document fraud', fraud ? `${fraud.score}/100 · ${fraud.level}` : '—'], ['Flags', selected.flags?.length ? selected.flags.join(' · ') : 'None']].map(([label, value]) => <div key={label} className="rounded-2xl border border-white/10 bg-white/5 p-3"><div className="text-xs uppercase tracking-[0.2em] text-slate-400">{label}</div><div className="mt-1 text-white">{value}</div></div>)}
                  </div>
                  {fraud?.formSignals?.length ? <div className="mt-3 space-y-2">{fraud.formSignals.map((signal, index) => <Notice key={index} tone="warn">{signal.message}</Notice>)}</div> : null}

                  <div className="mt-5 grid gap-3 md:grid-cols-2">
                    <select value={review.adminRecommendation} onChange={(event) => setReview((current) => ({ ...current, adminRecommendation: event.target.value }))} className={inputClass}><option>APPROVE</option><option>CONDITIONAL APPROVE</option><option>REJECT</option></select>
                    <button onClick={saveReview} className={primaryButton}>Save recommendation</button>
                    <textarea value={review.note} onChange={(event) => setReview((current) => ({ ...current, note: event.target.value }))} placeholder="Internal note" maxLength={1000} className={`${inputClass} min-h-24 md:col-span-2`} />
                    <button onClick={addNote} className={ghostButton}>Add note only</button>
                    <p className="self-center text-xs text-slate-400">Notes and reviews are appended to the tamper-evident audit trail.</p>
                  </div>
                  <div className="mt-4 space-y-2"><Notice tone="success">{message}</Notice><Notice tone="error">{error}</Notice></div>
                </Card>

                <Card title="Mark documents" subtitle="Tick Flag for a bad document, or Mismatch when identity details disagree.">
                  <ul className="space-y-2">
                    {(selected.checklist || []).map((document) => (
                      <li key={document.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/5 p-3 text-sm">
                        <span className="text-white">{document.label}</span>
                        <span className="flex items-center gap-4 text-xs text-slate-300">
                          <label className="flex items-center gap-1"><input type="checkbox" checked={review.flaggedDocuments.includes(document.id)} onChange={(event) => toggle('flaggedDocuments', document.id, event.target.checked)} /> Flag</label>
                          <label className="flex items-center gap-1"><input type="checkbox" checked={review.mismatchedDocuments.includes(document.id)} onChange={(event) => toggle('mismatchedDocuments', document.id, event.target.checked)} /> Mismatch</label>
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>

                <Card title="AI assessment"><ExplanationPanel underwriting={selected.underwriting} showModel /></Card>
                <DocumentChecklist documents={selected.checklist} showInstructions={false} staff onOpenFile={(document) => openDocument(selected.id, document)} />
                <AuditTimeline applicationId={selected.id} refreshKey={selected.updatedAt || selected.auditTrail?.length} />
              </>
            ) : <Card><p className="text-slate-300">No application selected.</p></Card>}
          </section>
        </div>
      )}
    </div>
  );
}
