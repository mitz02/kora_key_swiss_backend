import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from './auth';
import { supabase } from './supabase';

const NAV = [
  { to: '/', label: 'Overview', icon: 'bi-speedometer2', end: true },
  { to: '/vendors', label: 'Vendors', icon: 'bi-people' },
  { to: '/products', label: 'Products', icon: 'bi-box-seam' },
  { to: '/debts', label: 'Debts', icon: 'bi-clipboard2-data' },
  { to: '/quick-replies', label: 'Quick Replies', icon: 'bi-chat-dots' },
  { section: 'Money' },
  { to: '/payments', label: 'Payments', icon: 'bi-credit-card' },
  { to: '/webhooks', label: 'Webhook Events', icon: 'bi-activity' },
  { section: 'Platform' },
  { to: '/config', label: 'App Config', icon: 'bi-sliders' },
  { to: '/admins', label: 'Admins', icon: 'bi-person-gear' },
  { to: '/audit', label: 'Audit Log', icon: 'bi-journal-text' },
];

type NavItem =
  | { section: string }
  | { to: string; label: string; icon: string; end?: boolean };

export function Layout() {
  const { session } = useAuth();
  const navigate = useNavigate();

  async function signOut() {
    await supabase.auth.signOut();
    navigate('/login', { replace: true });
  }

  const email = session?.user.email ?? '';
  const initial = email.charAt(0) || '?';

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">
            <i className="bi bi-key-fill" />
          </span>
          KoraKey Admin
        </div>
        <nav>
          {(NAV as NavItem[]).map((item, i) =>
            'section' in item ? (
              <div key={`s-${i}`} className="nav-section">
                {item.section}
              </div>
            ) : (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
              >
                <i className={`bi ${item.icon}`} />
                {item.label}
              </NavLink>
            ),
          )}
        </nav>
        <div className="sidebar-footer">
          <div className="user-row">
            <span className="user-avatar">{initial}</span>
            <span className="user-email" title={email}>
              {email}
            </span>
          </div>
          <button className="btn ghost" onClick={signOut}>
            <i className="bi bi-box-arrow-right" />
            Sign out
          </button>
        </div>
      </aside>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
