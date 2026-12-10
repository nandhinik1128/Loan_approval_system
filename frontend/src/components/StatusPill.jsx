const STYLES = {
  uploaded: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/20',
  verified: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/20',
  clean: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/20',
  sanctioned: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/20',
  accepted: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/20',
  approve: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/20',
  low: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/20',
  missing: 'bg-slate-500/15 text-slate-300 border-slate-500/20',
  pending: 'bg-slate-500/15 text-slate-300 border-slate-500/20',
  expired: 'bg-slate-500/15 text-slate-300 border-slate-500/20',
  withdrawn: 'bg-slate-500/15 text-slate-300 border-slate-500/20',
  flagged: 'bg-rose-500/15 text-rose-300 border-rose-500/20',
  rejected: 'bg-rose-500/15 text-rose-300 border-rose-500/20',
  decline: 'bg-rose-500/15 text-rose-300 border-rose-500/20',
  high: 'bg-rose-500/15 text-rose-300 border-rose-500/20',
  tampered: 'bg-rose-500/15 text-rose-300 border-rose-500/20',
  'admin-rejected': 'bg-rose-500/15 text-rose-300 border-rose-500/20',
  mismatch: 'bg-orange-500/15 text-orange-300 border-orange-500/20',
  review: 'bg-amber-500/15 text-amber-200 border-amber-500/20',
  refer: 'bg-amber-500/15 text-amber-200 border-amber-500/20',
  medium: 'bg-amber-500/15 text-amber-200 border-amber-500/20',
  'needs-documents': 'bg-amber-500/15 text-amber-200 border-amber-500/20',
  conditional: 'bg-amber-500/15 text-amber-200 border-amber-500/20',
  countered: 'bg-amber-500/15 text-amber-200 border-amber-500/20',
  approved: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/20',
  'admin-approved': 'bg-cyan-500/15 text-cyan-300 border-cyan-500/20',
  negotiating: 'bg-violet-500/15 text-violet-300 border-violet-500/20',
  submitted: 'bg-gold/15 text-gold border-gold/20',
  'admin-review': 'bg-gold/15 text-gold border-gold/20',
  draft: 'bg-slate-500/15 text-slate-300 border-slate-500/20'
};

export default function StatusPill({ value }) {
  const key = String(value || 'pending').toLowerCase().replace(/\s+/g, '-');
  return (
    <span className={`whitespace-nowrap rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] ${STYLES[key] || STYLES.missing}`}>
      {String(value || 'pending').replace(/-/g, ' ')}
    </span>
  );
}
