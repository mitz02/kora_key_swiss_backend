import { useCallback, useEffect, useState } from 'react';
import { api, formatDate } from '../api';

interface Vendor {
  id: string;
  kora_id: string;
  full_name: string;
  business_name: string | null;
  phone: string | null;
  verified: boolean;
  disabled: boolean;
  disabled_reason: string | null;
  created_at: string;
}

export function Vendors() {
  const [vendors, setVendors] = useState<Vendor[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ vendors: Vendor[] }>('/api/admin/vendors')
      .then((d) => setVendors(d.vendors ?? []))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function patch(id: string, body: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      await api(`/api/admin/vendors/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  }

  function remove(v: Vendor) {
    const ok = window.confirm(
      `Delete vendor ${v.business_name ?? v.full_name} (${v.kora_id})?\n\nThis permanently removes their account and ALL their data (products, debts, receipts). This cannot be undone.`,
    );
    if (!ok) return;
    setBusy(true);
    setError('');
    api(`/api/admin/vendors/${v.id}`, { method: 'DELETE' })
      .then(load)
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  }

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">
          <span className="title-icon">
            <i className="bi bi-people" />
          </span>
          Vendors
        </h1>
      </div>
      <p className="page-sub">Every vendor account on the platform</p>
      {error && (
        <p className="error-text">
          <i className="bi bi-exclamation-triangle-fill" />
          {error}
        </p>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Kora ID</th>
              <th>Name</th>
              <th>Business</th>
              <th>Phone</th>
              <th>Status</th>
              <th>Joined</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(vendors ?? []).map((v) => (
              <tr key={v.id}>
                <td className="mono">{v.kora_id}</td>
                <td>{v.full_name}</td>
                <td>{v.business_name ?? <span className="muted">—</span>}</td>
                <td>{v.phone ?? <span className="muted">—</span>}</td>
                <td>
                  {v.disabled ? (
                    <span className="badge bad" title={v.disabled_reason ?? ''}>
                      Suspended
                    </span>
                  ) : v.verified ? (
                    <span className="badge ok">Verified</span>
                  ) : (
                    <span className="badge warn">Unverified</span>
                  )}
                </td>
                <td className="muted">{formatDate(v.created_at)}</td>
                <td>
                  <div className="actions">
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() => patch(v.id, { verified: !v.verified })}
                    >
                      <i className={`bi ${v.verified ? 'bi-person-x' : 'bi-person-check'}`} />
                      {v.verified ? 'Unverify' : 'Verify'}
                    </button>
                    <button
                      className={`btn ${v.disabled ? '' : 'danger'}`}
                      disabled={busy}
                      onClick={() =>
                        patch(v.id, v.disabled ? { disabled: false } : { disabled: true })
                      }
                    >
                      <i className={`bi ${v.disabled ? 'bi-arrow-counterclockwise' : 'bi-slash-circle'}`} />
                      {v.disabled ? 'Restore' : 'Suspend'}
                    </button>
                    <button className="btn danger" disabled={busy} onClick={() => remove(v)}>
                      <i className="bi bi-trash3" />
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {vendors !== null && vendors.length === 0 && (
              <tr>
                <td colSpan={7}>
                  <div className="empty-state">
                    <i className="bi bi-people" />
                    No vendors yet.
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
