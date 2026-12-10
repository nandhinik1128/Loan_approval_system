import { useEffect, useState } from 'react';
import client from '../api/client.js';
import { shortDate } from '../utils/finance.js';
import { Card, Notice } from './ui.jsx';

const ICONS = { 'submitted-application': '🆕', 'documents-uploaded': '📎', 'reviewed-application': '🛡️', 'finalized-decision': '⚖️', 'offer-proposed': '💬', 'offer-countered': '↔️', 'offer-accepted': '🤝', 'offer-rejected': '🚫', 'added-note': '📝' };

// Every event stores sha256(previousHash | event). Editing any past row breaks every hash after it, which the server detects.
export default function AuditTimeline({ applicationId, refreshKey = 0 }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  const load = async () => {
    setChecking(true);
    try {
      const response = await client.get(`/applications/${applicationId}/audit`);
      setData(response.data);
      setError('');
    } catch (exception) {
      setError(exception.response?.data?.message || exception.message);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => { if (applicationId) load(); }, [applicationId, refreshKey]);

  const integrity = data?.integrity;
  return (
    <Card title="Audit timeline" subtitle="Append-only and hash-chained: each entry commits to the one before it." action={<button type="button" onClick={load} disabled={checking} className="rounded-full border border-gold/40 px-4 py-2 text-xs font-semibold text-gold hover:bg-gold/10 disabled:opacity-50">{checking ? 'Verifying…' : 'Verify integrity'}</button>}>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {integrity ? <Notice tone={integrity.valid ? 'success' : 'error'}>{integrity.valid ? `✓ Chain intact · ${integrity.length ?? data.events.length} events verified` : `✕ Chain broken at event #${integrity.brokenAtSeq ?? '?'}: ${integrity.reason || 'history was altered'}`}</Notice> : null}
      <ol className="mt-4 space-y-4 border-l border-white/10 pl-5">
        {(data?.events || []).map((event) => (
          <li key={event.seq ?? event.hash} className="relative">
            <span className="absolute -left-[1.85rem] top-0 grid h-6 w-6 place-items-center rounded-full bg-ink text-xs ring-1 ring-white/15">{ICONS[event.action] || '•'}</span>
            <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="text-sm font-semibold text-white">{event.message || event.action}</span><span className="text-xs text-slate-400">{shortDate(event.createdAt)}</span></div>
            <div className="mt-1 text-xs text-slate-400">{event.actorRole || 'system'} · #{event.seq}{event.hash ? <> · <code className="rounded bg-white/5 px-1 text-[10px] text-slate-300">{event.hash.slice(0, 12)}…</code></> : null}</div>
          </li>
        ))}
        {data && !data.events.length ? <li className="text-sm text-slate-400">No events yet.</li> : null}
      </ol>
    </Card>
  );
}
