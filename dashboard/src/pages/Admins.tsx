import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, formatDate } from '../api';

interface AdminRow {
  id: string;
  email: string;
  role: string;
  created_at: string;
}

const ROLES = ['owner', 'admin', 'viewer'] as const;

export function Admins() {
  const [admins, setAdmins] = useState<AdminRow[] | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<(typeof ROLES)[number]>('admin');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ admins: AdminRow[] }>('/api/admin/admins')
      .then((d) => setAdmins(d.admins ?? []))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/api/admin/admins', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          role,
          ...(password ? { password } : {}),
        }),
      });
      setNotice(`Added ${email.trim()} as ${role}.`);
      setEmail('');
      setPassword('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add admin');
    } finally {
      setBusy(false);
    }
  }

  function remove(a: AdminRow) {
    if (!window.confirm(`Remove admin access for ${a.email}?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    api(`/api/admin/admins/${a.id}`, { method: 'DELETE' })
      .then(() => {
        setNotice(`Removed ${a.email}.`);
        load();
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  }

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">
          <span className="title-icon">
            <i className="bi bi-person-gear" />
          </span>
          Admins
        </h1>
      </div>
      <p className="page-sub">
        Accounts that can sign in to this dashboard (Supabase Auth user + admins row)
      </p>
      {error && (
        <p className="error-text">
          <i className="bi bi-exclamation-triangle-fill" />
          {error}
        </p>
      )}
      {notice && (
        <p className="ok-text">
          <i className="bi bi-check-circle-fill" style={{ marginRight: 6 }} />
          {notice}
        </p>
      )}

      <form className="card form-row" onSubmit={add}>
        <div className="field">
          <label>
            <i className="bi bi-envelope" style={{ marginRight: 6 }} />
            Email
          </label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="admin@example.com"
            required
          />
        </div>
        <div className="field">
          <label>
            <i className="bi bi-lock" style={{ marginRight: 6 }} />
            Password (only to create a new account)
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="min 8 chars"
            autoComplete="new-password"
          />
        </div>
        <div className="field">
          <label>
            <i className="bi bi-shield-check" style={{ marginRight: 6 }} />
            Role
          </label>
          <select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
            {ROLES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </div>
        <button className="btn primary" disabled={busy}>
          <i className={`bi ${busy ? 'bi-hourglass-split' : 'bi-person-plus'}`} />
          {busy ? 'Adding…' : 'Add admin'}
        </button>
      </form>

      <div className="table-wrap" style={{ marginTop: 16 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Email</th>
              <th>Role</th>
              <th>Added</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(admins ?? []).map((a) => (
              <tr key={a.id}>
                <td>
                  <i className="bi bi-person-circle muted" style={{ marginRight: 7 }} />
                  {a.email}
                </td>
                <td>
                  <span
                    className={`badge ${a.role === 'owner' ? 'ok' : a.role === 'admin' ? 'info' : 'neutral'}`}
                  >
                    {a.role}
                  </span>
                </td>
                <td className="muted">{formatDate(a.created_at)}</td>
                <td>
                  <button className="btn danger" disabled={busy} onClick={() => remove(a)}>
                    <i className="bi bi-person-dash" />
                    Remove
                  </button>
                </td>
              </tr>
            ))}
            {admins !== null && admins.length === 0 && (
              <tr>
                <td colSpan={4}>
                  <div className="empty-state">
                    <i className="bi bi-person-gear" />
                    No admins yet.
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
