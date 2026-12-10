// Demo data. Users are created by the seeder; each application below is pushed through the *real* pipeline
// (document upload -> OCR/fraud checks -> hybrid underwriting), so the dashboards show genuine engine output.

export const demoUsers = [
  { name: 'Ananya Sharma', email: 'applicant@example.com', phone: '9876543210', password: 'Password@123', role: 'applicant' },
  { name: 'Vikram Rao', email: 'vikram@example.com', phone: '9876543211', password: 'Password@123', role: 'applicant' },
  { name: 'Rahul Mehta', email: 'admin@example.com', phone: '9876500001', password: 'Password@123', role: 'admin' },
  { name: 'Priya Finance', email: 'financier@example.com', phone: '9876500002', password: 'Password@123', role: 'financier' }
];

// scenario: what the demo is meant to showcase. `tamper` injects fraud patterns into specific generated documents.
export const demoApplications = [
  {
    scenario: 'Clean home loan - engine recommends APPROVE',
    applicantEmail: 'applicant@example.com',
    applicantName: 'Ananya Sharma',
    monthsAgo: 4,
    loanType: 'home-loan',
    employmentType: 'salaried',
    requestedAmount: 3800000,
    monthlyIncome: 120000,
    monthlyObligations: 18000,
    creditScore: 742,
    tenureMonths: 240,
    interestRate: 8.6,
    propertyValue: 6200000,
    identityDetails: { aadhaarName: 'Ananya Sharma', panName: 'Ananya Sharma', dateOfBirth: '1992-08-17' },
    workflow: 'sanction'
  },
  {
    scenario: 'Borderline personal loan - REFER with Path to Approval',
    applicantEmail: 'applicant@example.com',
    applicantName: 'Ananya Sharma',
    monthsAgo: 3,
    loanType: 'personal-loan',
    employmentType: 'salaried',
    requestedAmount: 450000,
    monthlyIncome: 65000,
    monthlyObligations: 14000,
    creditScore: 668,
    tenureMonths: 36,
    interestRate: 13.5,
    identityDetails: { aadhaarName: 'Ananya Sharma', panName: 'Ananya Sharma', dateOfBirth: '1992-08-17' },
    workflow: 'review'
  },
  {
    scenario: 'FOIR breach - DECLINE with counterfactual advice',
    applicantEmail: 'vikram@example.com',
    applicantName: 'Vikram Rao',
    monthsAgo: 2,
    loanType: 'home-loan',
    employmentType: 'self-employed',
    requestedAmount: 5200000,
    monthlyIncome: 80000,
    monthlyObligations: 22000,
    creditScore: 688,
    tenureMonths: 180,
    interestRate: 9.1,
    propertyValue: 6800000,
    identityDetails: { aadhaarName: 'Vikram Rao', panName: 'Vikram Rao', dateOfBirth: '1988-03-02' },
    workflow: 'none'
  },
  {
    scenario: 'Suspicious documents - name mismatch, inflated income, edited PDF',
    applicantEmail: 'vikram@example.com',
    applicantName: 'Vikram Rao',
    monthsAgo: 1,
    loanType: 'personal-loan',
    employmentType: 'salaried',
    requestedAmount: 500000,
    monthlyIncome: 90000,
    monthlyObligations: 8000,
    creditScore: 735,
    tenureMonths: 36,
    interestRate: 12.5,
    identityDetails: { aadhaarName: 'Vikram Rao', panName: 'Vikram Rao', dateOfBirth: '1988-03-02' },
    tamper: {
      'pan-card': { panName: 'Rakesh Menon', producer: 'Adobe Photoshop 25.1' },
      'salary-slips-3-months': { payslipIncome: 42000 },
      'aadhaar-card': { badAadhaarChecksum: true }
    },
    workflow: 'none'
  },
  {
    scenario: 'Vehicle loan awaiting financier',
    applicantEmail: 'applicant@example.com',
    applicantName: 'Ananya Sharma',
    monthsAgo: 0,
    loanType: 'vehicle-loan',
    employmentType: 'salaried',
    requestedAmount: 850000,
    monthlyIncome: 95000,
    monthlyObligations: 12000,
    creditScore: 701,
    tenureMonths: 60,
    interestRate: 9.4,
    propertyValue: 1050000,
    identityDetails: { aadhaarName: 'Ananya Sharma', panName: 'Ananya Sharma', dateOfBirth: '1992-08-17' },
    workflow: 'admin-approve'
  }
];
