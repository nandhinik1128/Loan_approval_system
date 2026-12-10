import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import axios from 'axios';
import { inr } from '../utils/finance.js';

const BANNER = {
  VALID: ['border-emerald-500/30 bg-emerald-500/10 text-emerald-100', '✓ Authentic sanction letter'],
  SUPERSEDED: ['border-amber-500/30 bg-amber-500/10 text-amber-100', '! Authentic, but the terms were later revised'],
  TAMPERED: ['border-rose-500/30 bg-rose-500/10 text-rose-100', '✕ Stored terms do not match their seal'],
  AUDIT_BROKEN: ['border-rose-500/30 bg-rose-500/10 text-rose-100', '✕ Audit history failed its integrity check'],
  NOT_FOUND: ['border-rose-500/30 bg-rose-500/10 text-rose-100', '✕ No such letter'],
  MALFORMED: ['border-rose-500/30 bg-rose-500/10 text-rose-100', '✕ Malformed verification link']
};

// Public page behind the QR code on the PDF. Uses a bare axios call: no token, no auth header.
export default function VerifyPage() {
  const { applicationId, seal } = useParams();
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    axios.get(`/api/verify/${encodeURIComponent(applicationId)}/${encodeURIComponent(seal)}`, { validateStatus: (status) => status < 500 })
      .then((response) => setResult(response.data))
      .catch(() => setError('The verification service is unreachable. Try again shortly.'));
  }, [applicationId, seal]);

  const [style, label] = BANNER[result?.status] || ['border-white/10 bg-white/5 text-slate-200', 'Checking…'];
  return (
    <div className="mx-auto max-w-xl rounded-[2rem] border border-white/10 bg-panel/80 p-8 shadow-glow">
      <p className="text-xs uppercase tracking-[0.35em] text-gold">Sanction letter verification</p>
      {error ? <p className="mt-4 text-rose-200">{error}</p> : (
        <>
          <div className={`mt-4 rounded-2xl border p-4 font-semibold ${style}`}>{label}</div>
          {result?.message ? <p className="mt-3 text-sm text-slate-300">{result.message}</p> : null}
          {result?.holder ? (
            <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
              {[['Holder', result.holder], ['Loan type', result.loanType], ['Sanctioned amount', result.sanctionedAmount != null ? inr(result.sanctionedAmount) : null], ['Rate', result.interestRate != null ? `${result.interestRate}%` : null], ['Tenure', result.tenureMonths != null ? `${result.tenureMonths} months` : null], ['Issued', result.issuedAt ? new Date(result.issuedAt).toLocaleDateString('en-IN') : null]]
                .filter(([, value]) => value).map(([key, value]) => <div key={key} className="rounded-2xl border border-white/10 bg-white/5 p-3"><dt className="text-xs uppercase tracking-[0.2em] text-slate-400">{key}</dt><dd className="mt-1 text-white">{value}</dd></div>)}
            </dl>
          ) : null}
        </>
      )}
      <Link to="/" className="mt-6 inline-block text-sm text-gold">← Back to home</Link>
    </div>
  );
}
