import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import LandingPage from './pages/LandingPage.jsx';
import { ForgotPasswordPage, LoginPage, SignupPage } from './pages/AuthPages.jsx';
const ApplicantDashboard = lazy(() => import('./pages/dashboards/ApplicantDashboard.jsx'));
const AdminDashboard = lazy(() => import('./pages/dashboards/AdminDashboard.jsx'));
const FinancierDashboard = lazy(() => import('./pages/dashboards/FinancierDashboard.jsx'));
import VerifyPage from './pages/VerifyPage.jsx';
import { useAuth } from './context/AuthContext.jsx';

function DashboardRedirect() {
  const { user } = useAuth();
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (user.role === 'admin') return <Navigate to="/admin" replace />;
  if (user.role === 'financier') return <Navigate to="/financier" replace />;
  return <Navigate to="/applicant" replace />;
}

export default function App() {
  return (
    <Suspense fallback={<div className="p-10 text-center text-slate-300">Loading…</div>}>
    <Routes>
      <Route path="/" element={<Layout title="Bank Loan Approval System" subtitle="Explainable AI underwriting, document fraud screening, and tamper-evident approvals."><LandingPage /></Layout>} />
      <Route path="/verify/:applicationId/:seal" element={<Layout title="Verify a sanction letter" subtitle="Scanned from the QR code on the PDF. No sign-in needed."><VerifyPage /></Layout>} />
      <Route path="/login" element={<Layout title="Login" subtitle="Enter with your role-specific account."><LoginPage /></Layout>} />
      <Route path="/signup" element={<Layout title="Signup" subtitle="Create a separate account for each role."><SignupPage /></Layout>} />
      <Route path="/forgot-password" element={<Layout title="Reset password" subtitle="Use the OTP simulation to recover access."><ForgotPasswordPage /></Layout>} />
      <Route path="/applicant" element={<ProtectedRoute allowedRoles={['applicant']}><Layout title="Applicant Dashboard" subtitle="Generate a strictly tailored checklist, upload documents, and submit your application."><ApplicantDashboard /></Layout></ProtectedRoute>} />
      <Route path="/admin" element={<ProtectedRoute allowedRoles={['admin']}><Layout title="Admin Panel" subtitle="Validate documents, flag mismatches, and issue an approval recommendation."><AdminDashboard /></Layout></ProtectedRoute>} />
      <Route path="/financier" element={<ProtectedRoute allowedRoles={['financier']}><Layout title="Financier Panel" subtitle="Review risk, structure the loan, and finalize the sanction decision."><FinancierDashboard /></Layout></ProtectedRoute>} />
      <Route path="*" element={<DashboardRedirect />} />
    </Routes>
    </Suspense>
  );
}
