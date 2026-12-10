// Mirror of backend/src/utils/emi.js so the simulator updates instantly (no round-trip) and still matches the
// bank's schedule to the rupee. frontend/tests-free parity is checked by scripts/checkParity.mjs.

export function calculateEmi(principal, annualRate, tenureMonths) {
  const amount = Number(principal) || 0;
  const rate = Number(annualRate) || 0;
  const months = Number(tenureMonths) || 0;
  if (!amount || !months) return 0;
  const monthlyRate = rate / 12 / 100;
  if (monthlyRate === 0) return Math.round(amount / months);
  const factor = Math.pow(1 + monthlyRate, months);
  return Math.round((amount * monthlyRate * factor) / (factor - 1));
}

const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

export function buildAmortizationSchedule(principal, annualRate, tenureMonths) {
  const amount = Number(principal) || 0;
  const months = Math.round(Number(tenureMonths) || 0);
  const monthlyRate = (Number(annualRate) || 0) / 12 / 100;
  const emi = calculateEmi(amount, annualRate, months);
  if (!amount || !months || !emi) return { emi: 0, rows: [], totals: { totalInterest: 0, totalPayable: 0 } };

  const rows = [];
  let balance = amount;
  for (let month = 1; month <= months; month += 1) {
    const interest = round2(balance * monthlyRate);
    const isLast = month === months;
    const principalPart = isLast ? round2(balance) : round2(Math.min(emi - interest, balance));
    const payment = round2(principalPart + interest);
    balance = round2(balance - principalPart);
    rows.push({ month, payment, interest, principal: principalPart, balance: Math.max(balance, 0) });
  }
  const totalInterest = round2(rows.reduce((sum, row) => sum + row.interest, 0));
  return { emi, rows, totals: { totalInterest, totalPayable: round2(amount + totalInterest) } };
}

export function summarizeByYear(rows) {
  const years = [];
  rows.forEach((row) => {
    const index = Math.floor((row.month - 1) / 12);
    years[index] ||= { year: index + 1, interest: 0, principal: 0, closingBalance: 0 };
    years[index].interest = round2(years[index].interest + row.interest);
    years[index].principal = round2(years[index].principal + row.principal);
    years[index].closingBalance = row.balance;
  });
  return years;
}

export const inr = (value) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(Number(value) || 0))}`;
export const compactInr = (value) => {
  const number = Number(value) || 0;
  if (number >= 1e7) return `₹${(number / 1e7).toFixed(2)} Cr`;
  if (number >= 1e5) return `₹${(number / 1e5).toFixed(2)} L`;
  return inr(number);
};
export const pct = (fraction, digits = 1) => `${((Number(fraction) || 0) * 100).toFixed(digits)}%`;
export const shortDate = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

// Palette validated with the dataviz validator against the panel surface (#101b30): CVD dE >= 10, contrast >= 3:1.
export const CHART_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b'];
export const STATUS_COLORS = { good: '#7fd1b9', warning: '#f4b942', critical: '#ef6f6c' };
