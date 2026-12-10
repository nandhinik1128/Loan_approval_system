import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import client from '../api/client.js';
import { CHART_COLORS, compactInr, STATUS_COLORS } from '../utils/finance.js';
import MetricCard from './MetricCard.jsx';
import { Card, Notice } from './ui.jsx';

const axis = { stroke: '#64748b', tick: { fill: '#94a3b8', fontSize: 11 } };
const tooltip = { contentStyle: { background: '#08111f', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 12 }, cursor: { fill: 'rgba(255,255,255,0.05)' } };
const BAND_COLORS = { A: STATUS_COLORS.good, B: CHART_COLORS[0], C: STATUS_COLORS.warning, D: STATUS_COLORS.critical };

function ChartCard({ title, caption, children, table }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card title={title} subtitle={caption} action={<button type="button" onClick={() => setAsTable(!asTable)} className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-300 hover:bg-white/5">{asTable ? 'Chart' : 'Table'}</button>} className="p-5">
      <div className="h-56">{asTable ? <div className="h-full overflow-auto text-xs text-slate-200">{table}</div> : <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>}</div>
    </Card>
  );
}

const SimpleTable = ({ rows, columns }) => (
  <table className="w-full text-left"><thead className="text-slate-400"><tr>{columns.map(([, label]) => <th key={label} className="py-1 pr-3">{label}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index} className="border-t border-white/5">{columns.map(([key]) => <td key={key} className="py-1 pr-3 tabular-nums">{row[key]}</td>)}</tr>)}</tbody></table>
);

export default function AnalyticsCharts() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { client.get('/analytics/overview').then((response) => setData(response.data.overview)).catch((exception) => setError(exception.response?.data?.message || exception.message)); }, []);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <p className="text-sm text-slate-400">Loading analytics…</p>;

  const { totals, funnel, pdHistogram, riskBands, monthly, byLoanType, fraud, agreement } = data;
  const fraudRows = [{ level: 'Low', count: fraud.low, key: 'good' }, { level: 'Medium', count: fraud.medium, key: 'warning' }, { level: 'High', count: fraud.high, key: 'critical' }];
  const agreementRate = agreement.decided ? Math.round((agreement.agreed / agreement.decided) * 100) : null;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Applications" value={totals.applications} tone="gold" />
        <MetricCard label="Approval rate" value={`${totals.approvalRate}%`} hint={`${totals.sanctioned} sanctioned · ${totals.rejected} rejected`} tone="mint" />
        <MetricCard label="Sanctioned value" value={compactInr(totals.sanctionedValue)} hint={`of ${compactInr(totals.requestedValue)} requested`} />
        <MetricCard label="Engine vs human" value={agreementRate === null ? '—' : `${agreementRate}%`} hint={`${agreement.overridden} overrides in ${agreement.decided} decisions`} tone="danger" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard title="Application funnel" caption="Count of applications reaching each stage" table={<SimpleTable rows={funnel} columns={[['stage', 'Stage'], ['count', 'Count']]} />}>
          <BarChart data={funnel} layout="vertical" margin={{ left: 20, right: 24 }}><CartesianGrid stroke="rgba(255,255,255,0.08)" horizontal={false} /><XAxis type="number" allowDecimals={false} {...axis} /><YAxis type="category" dataKey="stage" width={130} {...axis} /><Tooltip {...tooltip} /><Bar dataKey="count" fill={CHART_COLORS[0]} radius={[0, 4, 4, 0]} barSize={18} /></BarChart>
        </ChartCard>

        <ChartCard title="Predicted default risk distribution" caption="Applications per PD bucket" table={<SimpleTable rows={pdHistogram} columns={[['bucket', 'PD bucket'], ['count', 'Applications']]} />}>
          <BarChart data={pdHistogram} margin={{ right: 12 }}><CartesianGrid stroke="rgba(255,255,255,0.08)" vertical={false} /><XAxis dataKey="bucket" {...axis} /><YAxis allowDecimals={false} {...axis} /><Tooltip {...tooltip} /><Bar dataKey="count" fill={CHART_COLORS[2]} radius={[4, 4, 0, 0]} barSize={26} /></BarChart>
        </ChartCard>

        <ChartCard title="Risk bands" caption="A is the lowest predicted risk" table={<SimpleTable rows={riskBands} columns={[['band', 'Band'], ['count', 'Applications']]} />}>
          <BarChart data={riskBands} margin={{ right: 12 }}><CartesianGrid stroke="rgba(255,255,255,0.08)" vertical={false} /><XAxis dataKey="band" {...axis} /><YAxis allowDecimals={false} {...axis} /><Tooltip {...tooltip} /><Bar dataKey="count" radius={[4, 4, 0, 0]} barSize={36}>{riskBands.map((item) => <Cell key={item.band} fill={BAND_COLORS[item.band] || CHART_COLORS[0]} />)}</Bar></BarChart>
        </ChartCard>

        <ChartCard title="Document fraud screen" caption="Low / medium / high document-risk applications" table={<SimpleTable rows={fraudRows} columns={[['level', 'Level'], ['count', 'Applications']]} />}>
          <BarChart data={fraudRows} margin={{ right: 12 }}><CartesianGrid stroke="rgba(255,255,255,0.08)" vertical={false} /><XAxis dataKey="level" {...axis} /><YAxis allowDecimals={false} {...axis} /><Tooltip {...tooltip} /><Bar dataKey="count" radius={[4, 4, 0, 0]} barSize={36}>{fraudRows.map((item) => <Cell key={item.level} fill={STATUS_COLORS[item.key]} />)}</Bar></BarChart>
        </ChartCard>

        <ChartCard title="Monthly volume" caption="Applications received vs sanctioned per month" table={<SimpleTable rows={monthly} columns={[['month', 'Month'], ['applications', 'Applications'], ['sanctioned', 'Sanctioned']]} />}>
          <LineChart data={monthly} margin={{ right: 12 }}><CartesianGrid stroke="rgba(255,255,255,0.08)" vertical={false} /><XAxis dataKey="month" {...axis} /><YAxis allowDecimals={false} {...axis} /><Tooltip {...tooltip} /><Legend wrapperStyle={{ color: '#cbd5e1', fontSize: 12 }} /><Line type="monotone" dataKey="applications" name="Applications" stroke={CHART_COLORS[0]} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: '#101b30' }} /><Line type="monotone" dataKey="sanctioned" name="Sanctioned" stroke={CHART_COLORS[3]} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: '#101b30' }} /></LineChart>
        </ChartCard>

        <ChartCard title="Loan type mix" caption="Applications by product" table={<SimpleTable rows={byLoanType} columns={[['loanType', 'Product'], ['count', 'Applications']]} />}>
          <BarChart data={byLoanType} layout="vertical" margin={{ left: 20, right: 24 }}><CartesianGrid stroke="rgba(255,255,255,0.08)" horizontal={false} /><XAxis type="number" allowDecimals={false} {...axis} /><YAxis type="category" dataKey="loanType" width={110} {...axis} /><Tooltip {...tooltip} /><Bar dataKey="count" fill={CHART_COLORS[4]} radius={[0, 4, 4, 0]} barSize={16} /></BarChart>
        </ChartCard>
      </div>
    </div>
  );
}
