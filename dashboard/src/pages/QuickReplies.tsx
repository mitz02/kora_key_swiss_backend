import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';

interface QuickReply {
  id: string;
  title: string;
  message: string;
  category: string;
  sort_order: number;
  vendors: { kora_id: string; business_name: string | null } | null;
}

export function QuickReplies() {
  const [replies, setReplies] = useState<QuickReply[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ quickReplies: QuickReply[] }>('/api/admin/quick-replies')
      .then((d) => setReplies(d.quickReplies ?? []))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function editMessage(r: QuickReply) {
    const input = window.prompt(`Edit message for "${r.title}":`, r.message);
    if (input === null || !input.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    api(`/api/admin/quick-replies/${r.id}`, {
      method: 'PUT',
      body: JSON.stringify({ message: input.trim() }),
    })
      .then(() => {
        setNotice(`Updated "${r.title}".`);
        load();
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  }

  function remove(r: QuickReply) {
    if (!window.confirm(`Delete quick reply "${r.title}"?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    api(`/api/admin/quick-replies/${r.id}`, { method: 'DELETE' })
      .then(() => {
        setNotice(`Deleted "${r.title}".`);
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
            <i className="bi bi-chat-dots" />
          </span>
          Quick Replies
        </h1>
      </div>
      <p className="page-sub">Canned responses across every vendor</p>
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
              <th>Title</th>
              <th>Message</th>
              <th>Category</th>
              <th>Vendor</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(replies ?? []).map((r) => (
              <tr key={r.id}>
                <td>{r.title}</td>
                <td>
                  <span className="truncate" title={r.message}>
                    {r.message}
                  </span>
                </td>
                <td>
                  <span className="badge neutral">{r.category}</span>
                </td>
                <td className="mono muted">
                  {r.vendors ? (r.vendors.business_name ?? r.vendors.kora_id) : '—'}
                </td>
                <td>
                  <div className="actions">
                    <button className="btn" disabled={busy} onClick={() => editMessage(r)}>
                      <i className="bi bi-pencil" />
                      Edit
                    </button>
                    <button className="btn danger" disabled={busy} onClick={() => remove(r)}>
                      <i className="bi bi-trash3" />
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {replies !== null && replies.length === 0 && (
              <tr>
                <td colSpan={5}>
                  <div className="empty-state">
                    <i className="bi bi-chat-dots" />
                    No quick replies yet.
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
