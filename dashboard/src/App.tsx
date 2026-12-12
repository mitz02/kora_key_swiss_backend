import { Navigate, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from './auth';
import { Layout } from './layout';
import { Login } from './pages/Login';
import { Overview } from './pages/Overview';
import { Vendors } from './pages/Vendors';
import { Products } from './pages/Products';
import { Debts } from './pages/Debts';
import { QuickReplies } from './pages/QuickReplies';
import { Payments } from './pages/Payments';
import { Webhooks } from './pages/Webhooks';
import { Config } from './pages/Config';
import { Admins } from './pages/Admins';
import { AuditLog } from './pages/AuditLog';

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth();
  if (loading) return <div className="center-page">Loading…</div>;
  if (!session) return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route path="/" element={<Overview />} />
        <Route path="/vendors" element={<Vendors />} />
        <Route path="/products" element={<Products />} />
        <Route path="/debts" element={<Debts />} />
        <Route path="/quick-replies" element={<QuickReplies />} />
        <Route path="/payments" element={<Payments />} />
        <Route path="/webhooks" element={<Webhooks />} />
        <Route path="/config" element={<Config />} />
        <Route path="/admins" element={<Admins />} />
        <Route path="/audit" element={<AuditLog />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
