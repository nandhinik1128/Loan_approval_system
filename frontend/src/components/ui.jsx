export const inputClass = 'w-full rounded-2xl border border-white/10 bg-ink px-4 py-3 text-white outline-none placeholder:text-slate-500 focus:border-gold/60';
export const primaryButton = 'rounded-2xl bg-gold px-5 py-3 font-semibold text-ink transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50';
export const ghostButton = 'rounded-2xl border border-white/10 px-4 py-3 text-sm text-white transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50';

export function Card({ title, subtitle, action, children, className = '' }) {
  return (
    <section className={`rounded-[2rem] border border-white/10 bg-panel/80 p-6 shadow-glow ${className}`}>
      {title || action ? (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title ? <h2 className="text-xl font-semibold text-white">{title}</h2> : null}
            {subtitle ? <p className="mt-1 text-sm text-slate-300">{subtitle}</p> : null}
          </div>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Notice({ tone = 'info', children }) {
  const tones = {
    info: 'border-cyan-500/20 bg-cyan-500/10 text-cyan-100',
    success: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-100',
    error: 'border-rose-500/20 bg-rose-500/10 text-rose-100',
    warn: 'border-amber-500/20 bg-amber-500/10 text-amber-100'
  };
  if (!children) return null;
  return <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-2xl border p-3 text-sm ${tones[tone]}`}>{children}</div>;
}

export function Field({ label, hint, children }) {
  return (
    <label className="block text-sm text-slate-300">
      <span className="mb-1 block text-xs uppercase tracking-[0.2em] text-slate-400">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-slate-500">{hint}</span> : null}
    </label>
  );
}

export const apiError = (exception) => {
  const data = exception.response?.data;
  if (data?.details?.length) return `${data.message} ${data.details.map((item) => item.message).join(' · ')}`.trim();
  return data?.message || exception.message;
};
