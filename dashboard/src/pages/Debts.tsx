import { useCallback, useEffect, useState } from 'react';
import { api, formatDate, naira } from '../api';

interface Debt {
  id: string;
  customer_name: string;
  phone: string | null;
  total_naira: number;
  paid_naira: number;
  due_date: string | null;
  created_at: string;
  vendors: { kora_id: string; business_name: string | null } | null;
}

export function Debts() {
  const [debts, setDebts] = useState<Debt[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ debts: Debt[] }>('/api/admin/debts')
      .then((d) => setDebts(d.debts ?? []))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function remove(d: Debt) {
    if (!window.confirm(`Delete the debt record for "${d.customer_name}"? This cannot be undone.`))
      return;
    setBusy(true);
    setError('');
    setNotice('');
    api(`/api/admin/debts/${d.id}`, { method: 'DELETE' })
      .then(() => {
        setNotice(`Deleted debt for ${d.customer_name}.`);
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
            <i className="bi bi-clipboard2-data" />
          </span>
          Debts
        </h1>
      </div>
      <p className="page-sub">Customer debts across every vendor</p>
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
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Customer</th>
              <th>Phone</th>
              <th>Vendor</th>
              <th>Total</th>
              <th>Paid</th>
              <th>Outstanding</th>
              <th>Due</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(debts ?? []).map((d) => {
              const outstanding = d.total_naira - d.paid_naira;
              return (
                <tr key={d.id}>
                  <td>{d.customer_name}</td>
                  <td>{d.phone ?? <span className="muted">—</span>}</td>
                  <td className="mono muted">
                    {d.vendors ? (d.vendors.business_name ?? d.vendors.kora_id) : '—'}
                  </td>
                  <td>{naira.format(d.total_naira)}</td>
                  <td>{naira.format(d.paid_naira)}</td>
                  <td>
                    {outstanding > 0 ? (
                      <strong style={{ color: '#b42318' }}>
                        {naira.format(outstanding)}
                      </strong>
                    ) : (
                      <span className="badge ok">Settled</span>
                    )}
                  </td>
                  <td className="muted">{d.due_date ?? '—'}</td>
                  <td className="muted">{formatDate(d.created_at)}</td>
                  <td>
                    <button className="btn danger" disabled={busy} onClick={() => remove(d)}>
                      <i className="bi bi-trash3" />
                      Delete
                    </button>
                  </td>
                </tr>
              );
            })}
            {debts !== null && debts.length === 0 && (
              <tr>
                <td colSpan={9}>
                  <div className="empty-state">
                    <i className="bi bi-clipboard2-data" />
                    No debts recorded.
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
