import { getDb } from '../db/connection.js';

// Portfolio analytics computed in SQL (not in the browser), so dashboards stay fast as the table grows.
// SQLite-specific bits: json_extract() and strftime(). In PostgreSQL these become ->> operators and date_trunc().

const PD_BUCKETS = [
  { label: '< 2%', max: 0.02 },
  { label: '2-5%', max: 0.05 },
  { label: '5-10%', max: 0.1 },
  { label: '10-15%', max: 0.15 },
  { label: '15-22%', max: 0.22 },
  { label: '> 22%', max: Infinity }
];

const SANCTIONED = ['sanctioned', 'conditional'];

export function portfolioOverview() {
  const db = getDb();

  const totals = db
    .prepare(
      `SELECT COUNT(*) AS applications,
              SUM(CASE WHEN status IN ('sanctioned','conditional') THEN 1 ELSE 0 END) AS sanctioned,
              SUM(CASE WHEN status IN ('rejected','admin-rejected') THEN 1 ELSE 0 END) AS rejected,
              AVG(pd) AS avgPd,
              AVG(risk_score) AS avgRiskScore,
              AVG(fraud_score) AS avgFraudScore,
              SUM(CASE WHEN status IN ('sanctioned','conditional') THEN COALESCE(json_extract(decision_summary, '$.sanctionedAmount'), requested_amount) ELSE 0 END) AS sanctionedValue,
              SUM(requested_amount) AS requestedValue
         FROM applications`
    )
    .get();

  const byStatus = db.prepare('SELECT status, COUNT(*) AS count FROM applications GROUP BY status ORDER BY count DESC').all();
  const byLoanType = db
    .prepare('SELECT loan_type AS loanType, COUNT(*) AS count, ROUND(AVG(pd), 4) AS avgPd, SUM(requested_amount) AS requested FROM applications GROUP BY loan_type ORDER BY count DESC')
    .all();
  const riskBands = db.prepare("SELECT COALESCE(risk_band, 'n/a') AS band, COUNT(*) AS count FROM applications GROUP BY risk_band ORDER BY band").all();
  const monthly = db
    .prepare(
      `SELECT strftime('%Y-%m', created_at) AS month, COUNT(*) AS applications,
              SUM(CASE WHEN status IN ('sanctioned','conditional') THEN 1 ELSE 0 END) AS sanctioned
         FROM applications GROUP BY month ORDER BY month ASC LIMIT 12`
    )
    .all();

  const pdRows = db.prepare('SELECT pd FROM applications WHERE pd IS NOT NULL').all();
  const pdHistogram = PD_BUCKETS.map((bucket, index) => {
    const min = index === 0 ? -Infinity : PD_BUCKETS[index - 1].max;
    return { bucket: bucket.label, count: pdRows.filter((row) => row.pd >= min && row.pd < bucket.max).length };
  });

  const fraud = db
    .prepare(
      `SELECT SUM(CASE WHEN fraud_score >= 60 THEN 1 ELSE 0 END) AS high,
              SUM(CASE WHEN fraud_score >= 20 AND fraud_score < 60 THEN 1 ELSE 0 END) AS medium,
              SUM(CASE WHEN fraud_score < 20 OR fraud_score IS NULL THEN 1 ELSE 0 END) AS low
         FROM applications`
    )
    .get();

  // Model governance: how often does the human decision agree with the engine's recommendation?
  const decided = db
    .prepare("SELECT json_extract(underwriting, '$.recommendation') AS engine, financier_decision AS human FROM applications WHERE financier_decision NOT IN ('PENDING', 'COUNTER OFFER', 'REQUEST MORE DOCUMENTS')")
    .all();
  const agrees = (engine, human) => (engine === 'APPROVE' && human.startsWith('SANCTION')) || (engine === 'DECLINE' && human === 'REJECT') || engine === 'REFER';
  const agreement = {
    decided: decided.length,
    agreed: decided.filter((row) => agrees(row.engine, row.human)).length,
    overridden: decided.filter((row) => !agrees(row.engine, row.human)).length
  };

  const count = (statuses) => db.prepare(`SELECT COUNT(*) AS n FROM applications WHERE status IN (${statuses.map(() => '?').join(',')})`).get(...statuses).n;
  const funnel = [
    { stage: 'Submitted', count: count(['submitted', 'admin-review', 'admin-approved', 'admin-rejected', 'negotiating', 'conditional', 'needs-documents', 'sanctioned', 'rejected']) },
    { stage: 'Admin reviewed', count: count(['admin-review', 'admin-approved', 'admin-rejected', 'negotiating', 'conditional', 'sanctioned', 'rejected']) },
    { stage: 'Decided / negotiating', count: count(['negotiating', 'conditional', 'sanctioned', 'rejected']) },
    { stage: 'Sanctioned', count: count(SANCTIONED) }
  ];

  return {
    totals: {
      applications: totals.applications,
      sanctioned: totals.sanctioned || 0,
      rejected: totals.rejected || 0,
      approvalRate: totals.applications ? Number((((totals.sanctioned || 0) / totals.applications) * 100).toFixed(1)) : 0,
      avgPd: totals.avgPd === null ? null : Number(totals.avgPd.toFixed(4)),
      avgRiskScore: totals.avgRiskScore === null ? null : Number(totals.avgRiskScore.toFixed(1)),
      avgFraudScore: totals.avgFraudScore === null ? null : Number(totals.avgFraudScore.toFixed(1)),
      sanctionedValue: totals.sanctionedValue || 0,
      requestedValue: totals.requestedValue || 0
    },
    byStatus,
    byLoanType,
    riskBands,
    monthly,
    pdHistogram,
    fraud: { high: fraud.high || 0, medium: fraud.medium || 0, low: fraud.low || 0 },
    agreement,
    funnel
  };
}
