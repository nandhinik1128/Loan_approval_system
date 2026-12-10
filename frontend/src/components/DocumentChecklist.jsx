import { useMemo } from 'react';
import StatusPill from './StatusPill.jsx';

const SEVERITY_STYLE = {
  high: 'border-rose-500/30 bg-rose-500/10 text-rose-100',
  medium: 'border-amber-500/30 bg-amber-500/10 text-amber-100',
  low: 'border-white/10 bg-white/5 text-slate-300'
};
const CATEGORY_LABEL = { integrity: 'Tamper check', consistency: 'Cross-check', content: 'Content' };

function Extracted({ extracted }) {
  const entries = Object.entries(extracted || {}).filter(([, value]) => value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && !value.length));
  if (!entries.length) return null;
  return (
    <dl className="mt-3 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
      {entries.map(([key, value]) => (
        <div key={key} className="flex justify-between gap-2 border-b border-white/5 py-1"><dt className="text-slate-400">{key.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt><dd className="text-right text-slate-200">{Array.isArray(value) ? value.join(', ') : typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value)}</dd></div>
      ))}
    </dl>
  );
}

function Verification({ verification, staff }) {
  if (!verification) return null;
  return (
    <div className="mt-3 rounded-2xl border border-white/10 bg-ink/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold uppercase tracking-[0.2em] text-gold">Automated verification</span>
        <span className="flex items-center gap-2"><StatusPill value={verification.status} />{staff && verification.riskScore !== undefined ? <span className="text-slate-300">risk {verification.riskScore}/100</span> : null}</span>
      </div>
      {verification.signals?.length ? (
        <ul className="mt-3 space-y-2">
          {verification.signals.map((signal, index) => (
            <li key={`${signal.code}-${index}`} className={`rounded-xl border p-2 text-xs ${SEVERITY_STYLE[signal.severity] || SEVERITY_STYLE.low}`}>
              <div className="flex items-center justify-between gap-2"><span className="font-semibold">{signal.message}</span><span className="uppercase tracking-widest opacity-80">{CATEGORY_LABEL[signal.category] || signal.category} · {signal.severity}</span></div>
              {staff && signal.evidence ? <div className="mt-1 break-words opacity-80">{typeof signal.evidence === 'string' ? signal.evidence : JSON.stringify(signal.evidence)}</div> : null}
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-xs text-emerald-200">✓ No issues found.</p>}
      {staff ? <Extracted extracted={verification.extracted} /> : null}
    </div>
  );
}

// Accepts either generator output ({title, documents}[]) or a flat application.checklist (grouped by groupTitle).
// `staff` unlocks tamper evidence and extracted fields; the API already redacts these for applicants.
export default function DocumentChecklist({ documentGroups = [], documents, showInstructions = true, staff = false, onOpenFile }) {
  const groups = useMemo(() => {
    if (documents) {
      const map = new Map();
      documents.forEach((document) => { const title = document.groupTitle || 'Documents'; map.set(title, [...(map.get(title) || []), document]); });
      return [...map.entries()].map(([title, docs]) => ({ title, documents: docs }));
    }
    return documentGroups;
  }, [documents, documentGroups]);

  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.title} className="rounded-3xl border border-white/10 bg-panel/80 p-5">
          <h3 className="text-lg font-semibold text-white">{group.title}</h3>
          <div className="mt-4 space-y-3">
            {group.documents.map((document) => (
              <div key={document.id} className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-white">{document.label}</div>
                    <div className="mt-1 text-sm text-slate-300">{document.required ? 'Required' : 'Optional'}{document.originalName ? ` · ${document.originalName}` : ''}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    {onOpenFile && document.hasFile ? <button type="button" onClick={() => onOpenFile(document)} className="rounded-full border border-white/10 px-3 py-1 text-xs text-white hover:bg-white/5">View file</button> : null}
                    <StatusPill value={document.status || (document.required ? 'missing' : 'uploaded')} />
                  </div>
                </div>
                {showInstructions && document.instructions ? <p className="mt-3 text-sm leading-6 text-slate-300">{document.instructions}</p> : null}
                <div className="mt-3 grid gap-2 text-xs text-slate-400 sm:grid-cols-2">
                  <div>File name: {document.filenameHint}</div>
                  <div>Allowed: {document.allowedFormats?.join(', ')} · Max {document.maxSizeMb}MB</div>
                </div>
                {document.flagReasons?.length ? <div className="mt-3 rounded-2xl border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-100">{document.flagReasons.join(' · ')}</div> : null}
                <Verification verification={document.verification} staff={staff} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
