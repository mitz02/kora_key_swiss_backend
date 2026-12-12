import { useEffect, useState } from 'react';
import { api, formatDate, naira } from '../api';

interface Stats {
  vendors: number;
  vendorsDisabled: number;
  vendorsNew7d: number;
  products: number;
  debts: number;
  debtsOutstandingNaira: number;
  receipts: number;
  quickReplies: number;
  admins: number;
  volume30dNaira?: number;
  walletTotalNaira?: number;
}

interface AuditEntry {
  id: string;
  admin_email: string | null;
  action: string;
  entity: string;
  created_at: string;
}

function Stat({
  label,
  value,
  danger,
  icon,
  hint,
}: {
  label: string;
  value: string;
  danger?: boolean;
  icon: string;
  hint?: string;
}) {
  return (
    <div className="card stat-card">
      <span className={`stat-icon${danger ? ' danger' : ''}`}>
        <i className={`bi ${icon}`} />
      </span>
      <div className="stat-body">
        <div className="stat-label">{label}</div>
        <div className={`stat-value${danger ? ' danger' : ''}`}>{value}</div>
        {hint ? <div className="stat-hint">{hint}</div> : null}
      </div>
    </div>
  );
}

export function Overview() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [recent, setRecent] = useState<AuditEntry[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ stats: Stats }>('/api/admin/stats')
      .then((d) => setStats(d.stats))
      .catch((e: Error) => setError(e.message));
    api<{ entries: AuditEntry[] }>('/api/admin/audit-log?limit=8')
      .then((d) => setRecent(d.entries ?? []))
      .catch(() => {});
  }, []);

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">
          <span className="title-icon">
            <i className="bi bi-speedometer2" />
          </span>
          Overview
        </h1>
      </div>
      <p className="page-sub">Platform-wide snapshot</p>
      {error && (
        <p className="error-text">
          <i className="bi bi-exclamation-triangle-fill" />
          {error}
        </p>
      )}
      <div className="stat-grid">
        <Stat
          label="Volume in (30d)"
          value={stats ? naira.format(stats.volume30dNaira ?? 0) : '—'}
          icon="bi-arrow-down-left"
        />
        <Stat
          label="Wallet balances"
          value={stats ? naira.format(stats.walletTotalNaira ?? 0) : '—'}
          icon="bi-wallet2"
        />
        <Stat label="Vendors" value={stats ? String(stats.vendors) : '—'} icon="bi-people" />
        <Stat
          label="Disabled vendors"
          value={stats ? String(stats.vendorsDisabled) : '—'}
          danger={(stats?.vendorsDisabled ?? 0) > 0}
          icon="bi-person-slash"
        />
        <Stat
          label="New vendors (7d)"
          value={stats ? String(stats.vendorsNew7d) : '—'}
          icon="bi-person-plus"
        />
        <Stat label="Products" value={stats ? String(stats.products) : '—'} icon="bi-box-seam" />
        <Stat label="Debts" value={stats ? String(stats.debts) : '—'} icon="bi-clipboard2-data" />
        <Stat
          label="Outstanding"
          value={stats ? naira.format(stats.debtsOutstandingNaira) : '—'}
          danger={(stats?.debtsOutstandingNaira ?? 0) > 0}
          icon="bi-cash-stack"
        />
        <Stat label="Receipts" value={stats ? String(stats.receipts) : '—'} icon="bi-receipt" />
        <Stat
          label="Quick replies"
          value={stats ? String(stats.quickReplies) : '—'}
          icon="bi-chat-dots"
        />
        <Stat label="Admins" value={stats ? String(stats.admins) : '—'} icon="bi-person-gear" />
      </div>

      <div className="card">
        <div className="stat-label" style={{ marginBottom: 10, display: 'flex', gap: 7, alignItems: 'center' }}>
          <i className="bi bi-journal-text" />
          Recent admin activity
        </div>
        {(recent?.length ?? 0) === 0 ? (
          <div className="empty-state">
            <i className="bi bi-journal-text" />
            No admin activity yet.
          </div>
        ) : (
          <table className="table">
            <tbody>
              {recent.map((row) => (
                <tr key={row.id}>
                  <td className="mono">{formatDate(row.created_at)}</td>
                  <td>{row.admin_email ?? '—'}</td>
                  <td className="mono">{row.action}</td>
                  <td className="muted">{row.entity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
