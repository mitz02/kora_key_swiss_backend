import { useCallback, useEffect, useState } from 'react';
import { api, formatDate, naira } from '../api';

interface Txn {
  id: string;
  type: string;
  status: string;
  transaction_reference: string;
  amount_kobo: number;
  settled_kobo: number | null;
  fee_kobo: number;
  currency: string;
  direction: string;
  virtual_account_number: string | null;
  counterparty_name: string | null;
  counterparty_account: string | null;
  remark: string | null;
  created_at: string;
  vendors: { kora_id: string; business_name: string | null; full_name: string } | null;
}

interface Wallet {
  vendor_id: string;
  balance_kobo: number;
  currency: string;
  updated_at: string;
  vendors: { kora_id: string; business_name: string | null; full_name: string } | null;
}

interface VirtualAccount {
  id: string;
  virtual_account_number: string;
  bank_code: string;
  status: string;
  created_at: string;
  vendors: { kora_id: string; business_name: string | null; full_name: string } | null;
}

type Tab = 'transactions' | 'wallets' | 'accounts';

function kobo(n: number | null | undefined): number {
  return Math.round((n ?? 0) / 100);
}

function statusBadge(status: string) {
  const cls =
    status === 'success' ? 'ok' : status === 'pending' ? 'warn' : status === 'failed' ? 'bad' : 'neutral';
  const icon =
    status === 'success'
      ? 'bi-check-circle-fill'
      : status === 'pending'
        ? 'bi-hourglass-split'
        : status === 'failed'
          ? 'bi-x-circle-fill'
          : 'bi-arrow-repeat';
  return (
    <span className={`badge ${cls}`}>
      <i className={`bi ${icon}`} style={{ fontSize: 10 }} />
      {status}
    </span>
  );
}

function vendorCell(v: Txn['vendors'] | Wallet['vendors'] | VirtualAccount['vendors']) {
  if (!v) return <span className="muted">—</span>;
  return (
    <span>
      <span className="mono">{v.kora_id}</span>
      <span className="muted"> · {v.business_name ?? v.full_name}</span>
    </span>
  );
}

export function Payments() {
  const [tab, setTab] = useState<Tab>('transactions');
  const [txns, setTxns] = useState<Txn[] | null>(null);
  const [wallets, setWallets] = useState<Wallet[] | null>(null);
  const [accounts, setAccounts] = useState<VirtualAccount[] | null>(null);
  const [stats, setStats] = useState<Record<string, number | null> | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadTxns = useCallback(() => {
    const params = new URLSearchParams();
    if (statusFilter) params.set('status', statusFilter);
    if (typeFilter) params.set('type', typeFilter);
    params.set('limit', '200');
    api<{ transactions: Txn[] }>(`/api/admin/payments/transactions?${params}`)
      .then((d) => setTxns(d.transactions ?? []))
      .catch((e: Error) => setError(e.message));
  }, [statusFilter, typeFilter]);

  useEffect(() => {
    api<{ stats: Record<string, number | null> }>('/api/admin/payments/stats')
      .then((d) => setStats(d.stats))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    if (tab === 'transactions') loadTxns();
    if (tab === 'wallets' && wallets === null) {
      api<{ wallets: Wallet[] }>('/api/admin/payments/wallets')
        .then((d) => setWallets(d.wallets ?? []))
        .catch((e: Error) => setError(e.message));
    }
    if (tab === 'accounts' && accounts === null) {
      api<{ virtualAccounts: VirtualAccount[] }>('/api/admin/payments/virtual-accounts')
        .then((d) => setAccounts(d.virtualAccounts ?? []))
        .catch((e: Error) => setError(e.message));
    }
  }, [tab, loadTxns, wallets, accounts]);

  function refresh() {
    setBusy(true);
    setError('');
    setWallets(null);
    setAccounts(null);
    loadTxns();
    api<{ stats: Record<string, number | null> }>('/api/admin/payments/stats')
      .then((d) => setStats(d.stats))
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  }

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">
          <span className="title-icon">
            <i className="bi bi-credit-card" />
          </span>
          Payments
        </h1>
        <div className="head-actions">
          <button className="btn" onClick={refresh} disabled={busy}>
            <i className={`bi bi-arrow-clockwise${busy ? ' spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>
      <p className="page-sub">Platform-wide transactions, balances, and virtual accounts</p>
      {error && (
        <p className="error-text">
          <i className="bi bi-exclamation-triangle-fill" />
          {error}
        </p>
      )}

      <div className="stat-grid compact">
        <div className="card stat-card">
          <span className="stat-icon ok">
            <i className="bi bi-arrow-down-left" />
          </span>
          <div className="stat-body">
            <div className="stat-label">Volume in (30d)</div>
            <div className="stat-value">
              {stats ? naira.format(stats.volume30dNaira ?? 0) : '—'}
            </div>
          </div>
        </div>
        <div className="card stat-card">
          <span className="stat-icon">
            <i className="bi bi-send-arrow-up" />
          </span>
          <div className="stat-body">
            <div className="stat-label">Volume out (30d)</div>
            <div className="stat-value">
              {stats ? naira.format(stats.volumeOut30dNaira ?? 0) : '—'}
            </div>
          </div>
        </div>
        <div className="card stat-card">
          <span className="stat-icon warn">
            <i className="bi bi-wallet2" />
          </span>
          <div className="stat-body">
            <div className="stat-label">Wallet balances</div>
            <div className="stat-value">
              {stats ? naira.format(stats.walletTotalNaira ?? 0) : '—'}
            </div>
          </div>
        </div>
        <div className="card stat-card">
          <span className="stat-icon">
            <i className="bi bi-receipt" />
          </span>
          <div className="stat-body">
            <div className="stat-label">Fees (30d)</div>
            <div className="stat-value">{stats ? naira.format(stats.fees30dNaira ?? 0) : '—'}</div>
          </div>
        </div>
        <div className="card stat-card">
          <span className="stat-icon ok">
            <i className="bi bi-check2-circle" />
          </span>
          <div className="stat-body">
            <div className="stat-label">Success / Total</div>
            <div className="stat-value">
              {stats ? `${stats.transactionsSuccess ?? 0} / ${stats.transactions ?? 0}` : '—'}
            </div>
            <div className="stat-hint">
              {stats ? `${stats.transactionsPending ?? 0} pending · ${stats.transactionsFailed ?? 0} failed` : ''}
            </div>
          </div>
        </div>
      </div>

      <div className="seg" role="tablist">
        <button
          className={tab === 'transactions' ? 'active' : ''}
          onClick={() => setTab('transactions')}
        >
          <i className="bi bi-list-ul" />
          Transactions
        </button>
        <button className={tab === 'wallets' ? 'active' : ''} onClick={() => setTab('wallets')}>
          <i className="bi bi-wallet2" />
          Wallets
        </button>
        <button
          className={tab === 'accounts' ? 'active' : ''}
          onClick={() => setTab('accounts')}
        >
          <i className="bi bi-bank" />
          Virtual Accounts
        </button>
      </div>

      {tab === 'transactions' && (
        <>
          <div className="toolbar">
            <div className="filters">
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                <option value="success">Success</option>
                <option value="pending">Pending</option>
                <option value="failed">Failed</option>
                <option value="reversed">Reversed</option>
              </select>
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="">All types</option>
                <option value="credit">Credit (in)</option>
                <option value="debit">Debit (out)</option>
              </select>
            </div>
            <span className="muted">{txns ? `${txns.length} shown` : 'Loading…'}</span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Vendor</th>
                  <th>Direction</th>
                  <th>Status</th>
                  <th>Amount</th>
                  <th>Settled / Fee</th>
                  <th>Reference</th>
                  <th>Counterparty</th>
                </tr>
              </thead>
              <tbody>
                {(txns ?? []).map((t) => (
                  <tr key={t.id}>
                    <td className="muted" style={{ whiteSpace: 'nowrap' }}>
                      {formatDate(t.created_at)}
                    </td>
                    <td>{vendorCell(t.vendors)}</td>
                    <td>
                      <span className={`badge ${t.direction === 'inbound' ? 'ok' : 'info'} plain`}>
                        <i
                          className={`bi ${
                            t.direction === 'inbound' ? 'bi-arrow-down-left' : 'bi-arrow-up-right'
                          }`}
                        />
                        {t.direction}
                      </span>
                    </td>
                    <td>{statusBadge(t.status)}</td>
                    <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {naira.format(kobo(t.amount_kobo))}
                    </td>
                    <td className="muted" style={{ whiteSpace: 'nowrap' }}>
                      {t.settled_kobo != null ? naira.format(kobo(t.settled_kobo)) : '—'} ·{' '}
                      {naira.format(kobo(t.fee_kobo))}
                    </td>
                    <td className="mono muted" title={t.transaction_reference}>
                      <span className="truncate" style={{ maxWidth: 150 }}>
                        {t.transaction_reference}
                      </span>
                    </td>
                    <td className="muted">
                      {t.counterparty_name ?? '—'}
                      {t.counterparty_account ? (
                        <div className="mono muted" style={{ fontSize: 11 }}>
                          {t.counterparty_account}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
                {txns !== null && txns.length === 0 && (
                  <tr>
                    <td colSpan={8}>
                      <div className="empty-state">
                        <i className="bi bi-inbox" />
                        No transactions match these filters.
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'wallets' && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Vendor</th>
                <th>Balance</th>
                <th>Currency</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {(wallets ?? []).map((w) => (
                <tr key={w.vendor_id}>
                  <td>{vendorCell(w.vendors)}</td>
                  <td style={{ fontWeight: 700 }}>{naira.format(kobo(w.balance_kobo))}</td>
                  <td className="muted">{w.currency}</td>
                  <td className="muted">{formatDate(w.updated_at)}</td>
                </tr>
              ))}
              {wallets !== null && wallets.length === 0 && (
                <tr>
                  <td colSpan={4}>
                    <div className="empty-state">
                      <i className="bi bi-wallet2" />
                      No wallets yet — one is created when a vendor first receives money.
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'accounts' && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Vendor</th>
                <th>Account number</th>
                <th>Bank</th>
                <th>Status</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {(accounts ?? []).map((a) => (
                <tr key={a.id}>
                  <td>{vendorCell(a.vendors)}</td>
                  <td className="mono" style={{ fontWeight: 600 }}>
                    {a.virtual_account_number}
                  </td>
                  <td className="mono muted">{a.bank_code}</td>
                  <td>
                    <span className={`badge ${a.status === 'active' ? 'ok' : 'neutral'}`}>
                      {a.status}
                    </span>
                  </td>
                  <td className="muted">{formatDate(a.created_at)}</td>
                </tr>
              ))}
              {accounts !== null && accounts.length === 0 && (
                <tr>
                  <td colSpan={5}>
                    <div className="empty-state">
                      <i className="bi bi-bank" />
                      No virtual accounts created yet.
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
