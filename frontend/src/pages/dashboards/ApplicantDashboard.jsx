import { useCallback, useEffect, useMemo, useState } from 'react';
import client from '../../api/client.js';
import AuditTimeline from '../../components/AuditTimeline.jsx';
import DocumentChecklist from '../../components/DocumentChecklist.jsx';
import ExplanationPanel from '../../components/ExplanationPanel.jsx';
import LoanSimulator from '../../components/LoanSimulator.jsx';
import MetricCard from '../../components/MetricCard.jsx';
import OfferNegotiation from '../../components/OfferNegotiation.jsx';
import StatusPill from '../../components/StatusPill.jsx';
import { apiError, Card, Field, ghostButton, inputClass, Notice, primaryButton } from '../../components/ui.jsx';
import { inr } from '../../utils/finance.js';

const loanTypes = [
  ['home-loan', 'Home Loan'], ['personal-loan', 'Personal Loan'], ['vehicle-loan', 'Vehicle Loan'], ['business-loan', 'Business Loan'],
  ['education-loan', 'Education Loan'], ['gold-loan', 'Gold Loan'], ['mortgage-loan', 'Mortgage / Loan Against Property'], ['agricultural-loan', 'Agricultural Loan']
];
const labelFor = (value) => loanTypes.find(([id]) => id === value)?.[1] || value;
const NUMERIC = ['requestedAmount', 'monthlyIncome', 'monthlyObligations', 'creditScore', 'tenureMonths', 'interestRate', 'propertyValue'];

const initialForm = {
  loanType: 'home-loan', employmentType: 'salaried', requestedAmount: 2500000, monthlyIncome: 100000, monthlyObligations: 20000,
  creditScore: 710, tenureMonths: 240, interestRate: 9.2, propertyValue: 3500000,
  identityAadhaarName: '', identityPanName: '', identityDob: ''
};

export default function ApplicantDashboard() {
  const [form, setForm] = useState(initialForm);
  const [checklist, setChecklist] = useState([]);
  const [files, setFiles] = useState({});
  const [applications, setApplications] = useState([]);
  const [selected, setSelected] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadApplications = useCallback(async (keepId) => {
    const response = await client.get('/applications/my');
    const list = response.data.applications || [];
    setApplications(list);
    const id = keepId || selected?.id;
    const match = list.find((item) => item.id === id) || list[0] || null;
    if (match) setSelected((await client.get(`/applications/${match.id}`)).data.application);
    else setSelected(null);
  }, [selected?.id]);

  useEffect(() => { loadApplications().catch(() => {}); }, []);

  useEffect(() => {
    client.post('/applications/generate-documents', { loanType: form.loanType, employmentType: form.employmentType })
      .then((response) => setChecklist(response.data.documentGroups || []))
      .catch(() => setChecklist([]));
  }, [form.loanType, form.employmentType]);

  const documents = useMemo(() => checklist.flatMap((group) => group.documents), [checklist]);
  const requiredCount = documents.filter((document) => document.required).length;
  const simulatorValues = useMemo(() => ({ ...form, ...Object.fromEntries(NUMERIC.map((key) => [key, Number(form[key]) || 0])) }), [form]);

  const update = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  const updateFile = (event) => setFiles((current) => ({ ...current, [event.target.name]: event.target.files[0] }));
  const applyFromSimulator = (values) => setForm((current) => ({ ...current, ...Object.fromEntries(NUMERIC.map((key) => [key, values[key] ?? current[key]])) }));

  const submit = async (event) => {
    event.preventDefault();
    setError(''); setMessage(''); setBusy(true);
    const data = new FormData();
    NUMERIC.concat(['loanType', 'employmentType']).forEach((key) => data.append(key, form[key]));
    data.append('identityDetails', JSON.stringify({ aadhaarName: form.identityAadhaarName || undefined, panName: form.identityPanName || undefined, dateOfBirth: form.identityDob || undefined }));
    Object.entries(files).forEach(([key, file]) => file && data.append(key, file));
    try {
      const response = await client.post('/applications', data, { headers: { 'Content-Type': 'multipart/form-data' } });
      setFiles({});
      setMessage('Application submitted. Your instant AI assessment is shown below.');
      await loadApplications(response.data.application?.id);
    } catch (exception) {
      setError(apiError(exception));
    } finally { setBusy(false); }
  };

  const uploadMore = async (event) => {
    event.preventDefault();
    if (!selected) return;
    setError(''); setMessage(''); setBusy(true);
    const data = new FormData();
    Object.entries(files).forEach(([key, file]) => file && data.append(key, file));
    try {
      await client.post(`/applications/${selected.id}/documents`, data, { headers: { 'Content-Type': 'multipart/form-data' } });
      setFiles({}); setMessage('Documents added and re-verified.'); setRefreshKey((n) => n + 1);
      await loadApplications(selected.id);
    } catch (exception) { setError(apiError(exception)); } finally { setBusy(false); }
  };

  const downloadLetter = async () => {
    const response = await client.get(`/applications/${selected.id}/decision-letter`, { responseType: 'blob' });
    const url = window.URL.createObjectURL(new Blob([response.data], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url; link.download = `sanction-letter-${selected.id}.pdf`; link.click();
    window.URL.revokeObjectURL(url);
  };

  const missingDocs = (selected?.checklist || []).filter((doc) => doc.required && doc.status !== 'uploaded');
  const afterChange = async () => { setRefreshKey((n) => n + 1); await loadApplications(selected?.id); };

  return (
    <div className="space-y-8">
      <div className="grid gap-4 md:grid-cols-3">
        <MetricCard label="Loan Type" value={labelFor(form.loanType)} tone="gold" />
        <MetricCard label="Employment" value={form.employmentType === 'salaried' ? 'Salaried' : 'Self-employed'} tone="mint" />
        <MetricCard label="Required Documents" value={requiredCount} hint="Checklist is generated from loan and employment type." />
      </div>

      <LoanSimulator initial={simulatorValues} onApply={applyFromSimulator} />

      <Card title="Application Intake" subtitle="Your numbers come from the simulator above. Documents are checked automatically against what you type here.">
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
          <Field label="Loan type"><select name="loanType" value={form.loanType} onChange={update} className={inputClass}>{loanTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
          <Field label="Employment"><select name="employmentType" value={form.employmentType} onChange={update} className={inputClass}><option value="salaried">Salaried</option><option value="self-employed">Self-employed</option></select></Field>
          <Field label="Name on Aadhaar"><input name="identityAadhaarName" value={form.identityAadhaarName} onChange={update} className={inputClass} /></Field>
          <Field label="Name on PAN"><input name="identityPanName" value={form.identityPanName} onChange={update} className={inputClass} /></Field>
          <Field label="Date of birth" hint="Checked against your documents and the age-at-maturity policy."><input name="identityDob" type="date" value={form.identityDob} onChange={update} className={inputClass} /></Field>
          <Field label="Collateral value (₹)"><input name="propertyValue" type="number" min="0" value={form.propertyValue} onChange={update} className={inputClass} /></Field>
          <div className="md:col-span-2 rounded-3xl border border-white/10 bg-white/5 p-4">
            <div className="text-sm font-semibold text-white">Documents (PDF, JPG or PNG)</div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {documents.map((document) => (
                <label key={document.id} className="rounded-2xl border border-white/10 bg-ink/60 p-3 text-sm text-slate-300">
                  <span className="block font-semibold text-white">{document.label}{document.required ? '' : ' (optional)'}</span>
                  <span className="mt-1 block text-xs text-slate-400">{document.filenameHint}</span>
                  <input type="file" name={document.id} onChange={updateFile} accept=".pdf,.jpg,.jpeg,.png" className="mt-3 block w-full text-xs file:mr-3 file:rounded-full file:border-0 file:bg-gold file:px-3 file:py-2 file:font-semibold file:text-ink" />
                </label>
              ))}
            </div>
          </div>
          <div className="md:col-span-2 space-y-3"><Notice tone="success">{message}</Notice><Notice tone="error">{error}</Notice></div>
          <button disabled={busy} className={`${primaryButton} md:col-span-2`}>{busy ? 'Submitting…' : 'Submit application'}</button>
        </form>
      </Card>

      <Card title="My Applications">
        <div className="flex flex-wrap gap-3">
          {applications.map((application) => (
            <button key={application.id} onClick={() => loadApplications(application.id)} className={`rounded-2xl border p-4 text-left text-sm transition ${selected?.id === application.id ? 'border-gold bg-gold/10' : 'border-white/10 bg-white/5 hover:bg-white/10'}`}>
              <div className="font-semibold text-white">{labelFor(application.loanType)}</div>
              <div className="mt-1 text-slate-300">{inr(application.requestedAmount)}</div>
              <div className="mt-2"><StatusPill value={application.status} /></div>
            </button>
          ))}
          {!applications.length ? <div className="text-sm text-slate-400">No applications submitted yet.</div> : null}
        </div>
      </Card>

      {selected ? (
        <>
          <Card title={`Decision insight · ${labelFor(selected.loanType)}`} subtitle="Why the AI engine scored you this way, and what would change it." action={['sanctioned', 'conditional'].includes(selected.status) ? <button onClick={downloadLetter} className={primaryButton}>Download sanction letter</button> : null}>
            <ExplanationPanel underwriting={selected.underwriting} />
          </Card>
          {missingDocs.length ? (
            <Card title="Documents still needed" subtitle={missingDocs.map((doc) => doc.label).join(', ')}>
              <form onSubmit={uploadMore} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {missingDocs.map((document) => (
                  <label key={document.id} className="rounded-2xl border border-white/10 bg-ink/60 p-3 text-sm text-slate-300"><span className="block font-semibold text-white">{document.label}</span>
                    <input type="file" name={document.id} onChange={updateFile} accept=".pdf,.jpg,.jpeg,.png" className="mt-3 block w-full text-xs file:mr-3 file:rounded-full file:border-0 file:bg-gold file:px-3 file:py-2 file:font-semibold file:text-ink" /></label>
                ))}
                <button disabled={busy || !Object.values(files).some(Boolean)} className={`${ghostButton} sm:col-span-2 xl:col-span-3`}>Upload selected documents</button>
              </form>
            </Card>
          ) : null}
          <DocumentChecklist documents={selected.checklist} showInstructions={false} />
          <OfferNegotiation application={selected} role="applicant" onChanged={afterChange} />
          <AuditTimeline applicationId={selected.id} refreshKey={refreshKey} />
        </>
      ) : null}
    </div>
  );
}
