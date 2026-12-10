import { inr } from '../utils/finance.js';
import StatusPill from './StatusPill.jsx';

export default function ApplicationQueue({ applications, selectedId, onSelect, statusKey = 'status' }) {
  return (
    <div className="rounded-[2rem] border border-white/10 bg-panel/80 p-5">
      <h2 className="text-lg font-semibold text-white">Application Queue</h2>
      <div className="mt-4 max-h-[36rem] space-y-3 overflow-y-auto pr-1">
        {applications.map((application) => (
          <button key={application.id} onClick={() => onSelect(application.id)} className={`w-full rounded-2xl border p-4 text-left transition ${selectedId === application.id ? 'border-gold bg-gold/10' : 'border-white/10 bg-white/5 hover:bg-white/10'}`}>
            <div className="flex items-center justify-between gap-3">
              <div><div className="font-semibold text-white">{application.applicantName}</div><div className="text-sm text-slate-300">{application.loanType}</div></div>
              <StatusPill value={application[statusKey] === 'PENDING' ? application.status : application[statusKey]} />
            </div>
            <div className="mt-3 grid gap-2 text-xs text-slate-400 sm:grid-cols-2">
              <div>Request: {inr(application.requestedAmount)}</div>
              <div>Credit score: {application.creditScore}</div>
              <div>Risk: {application.riskScore ?? '—'}/100 {application.riskBand ? `· ${application.riskBand}` : ''}</div>
              <div className={application.fraudScore >= 60 ? 'font-semibold text-rose-300' : application.fraudScore >= 20 ? 'text-amber-200' : ''}>Doc fraud: {application.fraudScore ?? 0}/100</div>
            </div>
          </button>
        ))}
        {!applications.length ? <div className="text-sm text-slate-400">No applications yet.</div> : null}
      </div>
    </div>
  );
}
