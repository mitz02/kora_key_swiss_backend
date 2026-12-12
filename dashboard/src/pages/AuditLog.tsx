import { useEffect, useState } from 'react';
import { api, formatDate } from '../api';

interface AuditEntry {
  id: string;
  admin_id: string | null;
  admin_email: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  detail: Record<string, unknown> | null;
  created_at: string;
}

export function AuditLog() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ entries: AuditEntry[] }>('/api/admin/audit-log?limit=200')
      .then((d) => setEntries(d.entries ?? []))
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">
          <span className="title-icon">
            <i className="bi bi-journal-text" />
          </span>
          Audit Log
        </h1>
      </div>
      <p className="page-sub">Every admin mutation, newest first</p>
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
              <th>When</th>
              <th>Admin</th>
              <th>Action</th>
              <th>Entity</th>
              <th>Entity ID</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {(entries ?? []).map((row) => (
              <tr key={row.id}>
                <td className="muted">{formatDate(row.created_at)}</td>
                <td>{row.admin_email ?? <span className="muted">—</span>}</td>
                <td className="mono">{row.action}</td>
                <td>{row.entity}</td>
                <td className="mono muted">{row.entity_id ?? '—'}</td>
                <td>
                  {row.detail ? (
                    <span className="audit-detail" title={JSON.stringify(row.detail)}>
                      {JSON.stringify(row.detail)}
                    </span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              </tr>
            ))}
            {entries !== null && entries.length === 0 && (
              <tr>
                <td colSpan={6}>
                  <div className="empty-state">
                    <i className="bi bi-journal-text" />
                    No activity yet.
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
