import { useEffect, useState } from 'react';
import client from '../api/client.js';
import { inr, pct, shortDate } from '../utils/finance.js';
import StatusPill from './StatusPill.jsx';
import { apiError, Card, Field, inputClass, Notice, primaryButton, ghostButton } from './ui.jsx';

// Counter-offer negotiation. The server enforces: one pending offer at a time, only the non-proposer may respond,
// policy guardrails on every version, max 5 versions, 7-day expiry. This component only renders and submits.
export default function OfferNegotiation({ application, role, onChanged }) {
  const applicationId = application.id;
  const [offers, setOffers] = useState([]);
  const [draft, setDraft] = useState({ amount: application.requestedAmount, interestRate: application.interestRate, tenureMonths: application.tenureMonths, message: '', conditions: '' });
  const [suggestion, setSuggestion] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const response = await client.get(`/applications/${applicationId}/offers`);
    setOffers(response.data.offers || []);
    if (role === 'financier') {
      try { setSuggestion((await client.get(`/applications/${applicationId}/offers/suggestion`)).data.suggestion); } catch { setSuggestion(null); }
    }
  };
  useEffect(() => { load().catch((exception) => setError(apiError(exception))); }, [applicationId, application.status]);

  const pending = offers.find((offer) => offer.status === 'PENDING');
  const myTurn = pending && pending.proposedByRole !== role;
  const canOpen = role === 'financier' && !pending && !['sanctioned', 'rejected'].includes(application.status);

  const set = (event) => setDraft((current) => ({ ...current, [event.target.name]: event.target.value }));
  const run = async (action) => {
    setBusy(true); setError('');
    try { await action(); await load(); onChanged?.(); } catch (exception) { setError(apiError(exception)); } finally { setBusy(false); }
  };
  const submit = (event) => {
    event.preventDefault();
    run(() => client.post(`/applications/${applicationId}/offers`, {
      amount: Number(draft.amount), interestRate: Number(draft.interestRate), tenureMonths: Number(draft.tenureMonths),
      message: draft.message || undefined,
      conditions: draft.conditions.split('\n').map((line) => line.trim()).filter(Boolean)
    }));
  };
  const respond = (offerId, action) => run(() => client.post(`/applications/${applicationId}/offers/${offerId}/respond`, { action }));
  const useSuggestion = () => suggestion && setDraft((current) => ({ ...current, amount: suggestion.amount, interestRate: suggestion.interestRate, tenureMonths: suggestion.tenureMonths, message: suggestion.rationale }));

  const showForm = canOpen || myTurn;
  return (
    <Card title="Offer negotiation" subtitle="Financier and applicant trade counter-offers; every version is re-scored against policy and written to the audit trail.">
      <Notice tone="error">{error}</Notice>
      <ol className="mt-3 space-y-3">
        {offers.map((offer) => (
          <li key={offer.id} className={`rounded-2xl border p-4 ${offer.status === 'PENDING' ? 'border-gold/40 bg-gold/5' : 'border-white/10 bg-white/5'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-white">v{offer.version} · from {offer.proposedByRole}</span>
              <StatusPill value={offer.status} />
            </div>
            <div className="mt-2 grid gap-2 text-xs text-slate-300 sm:grid-cols-5">
              <div>Amount <b className="block text-white">{inr(offer.amount)}</b></div>
              <div>Rate <b className="block text-white">{offer.interestRate}%</b></div>
              <div>Tenure <b className="block text-white">{offer.tenureMonths} mo</b></div>
              <div>EMI <b className="block text-white">{inr(offer.emi)}</b></div>
              <div>Default risk <b className="block text-white">{pct(offer.pd)}</b></div>
            </div>
            {offer.message ? <p className="mt-2 text-xs leading-5 text-slate-300">“{offer.message}”</p> : null}
            {offer.conditions?.length ? <ul className="mt-2 text-xs text-amber-100">{offer.conditions.map((condition) => <li key={condition}>• {condition}</li>)}</ul> : null}
            <div className="mt-2 text-[11px] text-slate-500">{shortDate(offer.createdAt)}{offer.status === 'PENDING' ? ` · expires ${shortDate(offer.expiresAt)}` : ''}</div>
            {offer.status === 'PENDING' && offer.proposedByRole !== role ? (
              <div className="mt-3 flex gap-2">
                <button type="button" disabled={busy} onClick={() => respond(offer.id, 'accept')} className={primaryButton}>Accept</button>
                <button type="button" disabled={busy} onClick={() => respond(offer.id, 'reject')} className={ghostButton}>Reject</button>
              </div>
            ) : offer.status === 'PENDING' ? <p className="mt-2 text-xs text-slate-400">Waiting for the other party to respond.</p> : null}
          </li>
        ))}
        {!offers.length ? <li className="text-sm text-slate-400">No offers yet.</li> : null}
      </ol>

      {showForm ? (
        <form onSubmit={submit} className="mt-5 grid gap-3 border-t border-white/10 pt-5 md:grid-cols-3">
          <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-white">{myTurn ? 'Counter this offer' : 'Propose terms'}
            {suggestion && role === 'financier' ? <button type="button" onClick={useSuggestion} className="rounded-full border border-gold/40 px-3 py-1 text-xs text-gold">Prefill AI-suggested terms</button> : null}</div>
          <Field label="Amount (₹)"><input name="amount" type="number" value={draft.amount} onChange={set} className={inputClass} /></Field>
          <Field label="Rate (% p.a.)"><input name="interestRate" type="number" step="0.05" value={draft.interestRate} onChange={set} className={inputClass} /></Field>
          <Field label="Tenure (months)"><input name="tenureMonths" type="number" value={draft.tenureMonths} onChange={set} className={inputClass} /></Field>
          <div className="md:col-span-3"><Field label="Message"><input name="message" value={draft.message} onChange={set} maxLength={500} className={inputClass} placeholder="Why these terms?" /></Field></div>
          {role === 'financier' ? <div className="md:col-span-3"><Field label="Conditions (one per line)"><textarea name="conditions" value={draft.conditions} onChange={set} rows={2} className={inputClass} /></Field></div> : null}
          <button disabled={busy} className={`${primaryButton} md:col-span-3`}>{myTurn ? 'Send counter-offer' : 'Send offer'}</button>
        </form>
      ) : null}
    </Card>
  );
}
