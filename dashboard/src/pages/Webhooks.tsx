import { useCallback, useEffect, useState } from 'react';
import { api, formatDate } from '../api';

interface WebhookEvent {
  id: string;
  event: string;
  signature_valid: boolean;
  outcome: string;
  transaction_reference: string | null;
  payload: Record<string, unknown> | null;
  error_message: string | null;
  created_at: string;
}

const OUTCOMES: Record<string, { cls: string; icon: string; label: string }> = {
  credited: { cls: 'ok', icon: 'bi-check-circle-fill', label: 'Credited' },
  already_processed: { cls: 'info', icon: 'bi-check2-all', label: 'Already processed' },
  unmatched: { cls: 'warn', icon: 'bi-question-circle-fill', label: 'Unmatched' },
  invalid_signature: { cls: 'bad', icon: 'bi-shield-x-fill', label: 'Invalid signature' },
  missing_reference: { cls: 'bad', icon: 'bi-hash', label: 'Missing reference' },
  ignored_non_credit: { cls: 'neutral', icon: 'bi-dash-circle', label: 'Ignored' },
  invalid_amount: { cls: 'bad', icon: 'bi-cash-coin', label: 'Invalid amount' },
  error: { cls: 'bad', icon: 'bi-exclamation-octagon-fill', label: 'Error' },
};

function OutcomeBadge({ outcome }: { outcome: string }) {
  const meta = OUTCOMES[outcome] ?? { cls: 'neutral', icon: 'bi-question-diamond', label: outcome };
  return (
    <span className={`badge ${meta.cls}`}>
      <i className={`bi ${meta.icon}`} style={{ fontSize: 10 }} />
      {meta.label}
    </span>
  );
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(iso);
}

export function Webhooks() {
  const [events, setEvents] = useState<WebhookEvent[] | null>(null);
  const [outcomeFilter, setOutcomeFilter] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(() => {
    const params = new URLSearchParams();
    params.set('limit', '200');
    if (outcomeFilter) params.set('outcome', outcomeFilter);
    api<{ events: WebhookEvent[] }>(`/api/admin/payments/webhook-events?${params}`)
      .then((d) => setEvents(d.events ?? []))
      .catch((e: Error) => setError(e.message));
  }, [outcomeFilter]);

  useEffect(() => {
    load();
  }, [load]);

  function refresh() {
    setBusy(true);
    setError('');
    load();
    setTimeout(() => setBusy(false), 400);
  }

  const counts: Record<string, number> = {};
  for (const e of events ?? []) counts[e.outcome] = (counts[e.outcome] ?? 0) + 1;

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">
          <span className="title-icon">
            <i className="bi bi-activity" />
          </span>
          Webhook Events
        </h1>
        <div className="head-actions">
          <button className="btn" onClick={refresh} disabled={busy}>
            <i className="bi bi-arrow-clockwise" />
            Refresh
          </button>
        </div>
      </div>
      <p className="page-sub">
        Every Squad webhook received — signature checks, credits, and failures
      </p>
      {error && (
        <p className="error-text">
          <i className="bi bi-exclamation-triangle-fill" />
          {error}
        </p>
      )}

      <div className="stat-grid compact">
        <div className="card stat-card">
          <span className="stat-icon">
            <i className="bi bi-inboxes" />
          </span>
          <div className="stat-body">
            <div className="stat-label">Events loaded</div>
            <div className="stat-value">{events ? events.length : '—'}</div>
          </div>
        </div>
        <div className="card stat-card">
          <span className="stat-icon ok">
            <i className="bi bi-check-circle-fill" />
          </span>
          <div className="stat-body">
            <div className="stat-label">Credited</div>
            <div className="stat-value">{events ? (counts.credited ?? 0) : '—'}</div>
          </div>
        </div>
        <div className="card stat-card">
          <span className="stat-icon warn">
            <i className="bi bi-question-circle-fill" />
          </span>
          <div className="stat-body">
            <div className="stat-label">Unmatched</div>
            <div className="stat-value">{events ? (counts.unmatched ?? 0) : '—'}</div>
          </div>
        </div>
        <div className="card stat-card">
          <span className="stat-icon danger">
            <i className="bi bi-shield-x-fill" />
          </span>
          <div className="stat-body">
            <div className="stat-label">Bad signature</div>
            <div className="stat-value">{events ? (counts.invalid_signature ?? 0) : '—'}</div>
          </div>
        </div>
      </div>

      <div className="toolbar">
        <div className="filters">
          <select value={outcomeFilter} onChange={(e) => setOutcomeFilter(e.target.value)}>
            <option value="">All outcomes</option>
            {Object.entries(OUTCOMES).map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label}
              </option>
            ))}
          </select>
        </div>
        <span className="muted">{events ? `${events.length} shown` : 'Loading…'}</span>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>When</th>
              <th>Outcome</th>
              <th>Event</th>
              <th>Signature</th>
              <th>Reference</th>
              <th>Detail</th>
              <th>Payload</th>
            </tr>
          </thead>
          <tbody>
            {(events ?? []).map((e) => (
              <tr key={e.id}>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <div className="muted">{formatDate(e.created_at)}</div>
                  <div className="muted" style={{ fontSize: 11 }}>
                    {relativeTime(e.created_at)}
                  </div>
                </td>
                <td>
                  <OutcomeBadge outcome={e.outcome} />
                </td>
                <td className="mono">{e.event}</td>
                <td>
                  {e.signature_valid ? (
                    <span className="badge ok plain">
                      <i className="bi bi-patch-check-fill" style={{ fontSize: 12 }} />
                      valid
                    </span>
                  ) : (
                    <span className="badge bad plain">
                      <i className="bi bi-shield-x-fill" style={{ fontSize: 12 }} />
                      invalid
                    </span>
                  )}
                </td>
                <td className="mono muted">
                  <span className="truncate" style={{ maxWidth: 140 }} title={e.transaction_reference ?? ''}>
                    {e.transaction_reference ?? '—'}
                  </span>
                </td>
                <td className="muted">
                  {e.error_message ? (
                    <span className="truncate" style={{ maxWidth: 220 }} title={e.error_message}>
                      {e.error_message}
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  <button
                    className="link-btn"
                    onClick={() => setExpanded(expanded === e.id ? null : e.id)}
                  >
                    <i className={`bi ${expanded === e.id ? 'bi-chevron-up' : 'bi-chevron-down'}`} />
                    {expanded === e.id ? 'Hide' : 'View'}
                  </button>
                  {expanded === e.id && (
                    <div className="payload">{JSON.stringify(e.payload ?? {}, null, 2)}</div>
                  )}
                </td>
              </tr>
            ))}
            {events !== null && events.length === 0 && (
              <tr>
                <td colSpan={7}>
                  <div className="empty-state">
                    <i className="bi bi-activity" />
                    No webhook events yet. They appear here as Squad calls your endpoint.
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
