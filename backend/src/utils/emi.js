// EMI maths shared by underwriting, the sanction letter and (mirrored in frontend/src/utils/finance.js) the what-if simulator.
// Convention: the EMI is a whole-rupee instalment, exactly like a bank's repayment schedule; interest is computed on the
// reducing balance and the final instalment absorbs the rounding residue so the balance always lands on zero.

export function calculateEmi(principal, annualRate, tenureMonths) {
  const amount = Number(principal) || 0;
  const rate = Number(annualRate) || 0;
  const months = Number(tenureMonths) || 0;

  if (!amount || !months) {
    return 0;
  }

  const monthlyRate = rate / 12 / 100;
  if (monthlyRate === 0) {
    return Math.round(amount / months);
  }

  const factor = Math.pow(1 + monthlyRate, months);
  return Math.round((amount * monthlyRate * factor) / (factor - 1));
}

const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

export function buildAmortizationSchedule(principal, annualRate, tenureMonths) {
  const amount = Number(principal) || 0;
  const months = Math.round(Number(tenureMonths) || 0);
  const monthlyRate = (Number(annualRate) || 0) / 12 / 100;
  const emi = calculateEmi(amount, annualRate, months);

  if (!amount || !months || !emi) {
    return { emi: 0, rows: [], totals: { totalInterest: 0, totalPayable: 0 } };
  }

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
