import { useCallback, useEffect, useState } from 'react';
import { api, formatDate } from '../api';

interface ConfigEntry {
  key: string;
  value: unknown;
  updated_at: string;
}

export function Config() {
  const [entries, setEntries] = useState<ConfigEntry[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ config: Record<string, unknown> }>('/api/admin/config')
      .then((d) => {
        const list: ConfigEntry[] = Object.entries(d.config ?? {}).map(([key, value]) => ({
          key,
          value,
          updated_at: '',
        }));
        setEntries(list);
        setDrafts(Object.fromEntries(list.map((e) => [e.key, JSON.stringify(e.value, null, 2)])));
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function save(key: string) {
    const raw = drafts[key] ?? '';
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      setError(`${key}: invalid JSON`);
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/api/admin/config/${key}`, {
        method: 'PUT',
        body: JSON.stringify({ value: parsed }),
      });
      setNotice(`Saved "${key}".`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  }

  async function addKey() {
    const key = newKey.trim();
    if (!/^[a-z0-9_]{1,64}$/.test(key)) {
      setError('Key must be a-z, 0-9, _ (max 64 chars).');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(newValue || 'null');
    } catch {
      setError('Value must be valid JSON.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/api/admin/config/${key}`, {
        method: 'PUT',
        body: JSON.stringify({ value: parsed }),
      });
      setNotice(`Created "${key}".`);
      setNewKey('');
      setNewValue('');
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Create failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">
          <span className="title-icon">
            <i className="bi bi-sliders" />
          </span>
          App Config
        </h1>
      </div>
      <p className="page-sub">
        Feature flags, announcements and platform-wide settings (JSON values)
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

      <div className="config-grid">
        {(entries ?? []).map((entry) => (
          <div className="card" key={entry.key}>
            <h3>
              <i className="bi bi-braces" style={{ color: 'var(--accent)' }} />
              {entry.key}
            </h3>
            <div className="muted">
              {entry.updated_at ? `Updated ${formatDate(entry.updated_at)}` : '\u00A0'}
            </div>
            <textarea
              value={drafts[entry.key] ?? ''}
              onChange={(e) =>
                setDrafts((prev) => ({ ...prev, [entry.key]: e.target.value }))
              }
              spellCheck={false}
            />
            <div style={{ marginTop: 10 }}>
              <button className="btn primary" disabled={busy} onClick={() => save(entry.key)}>
                <i className="bi bi-save" />
                Save
              </button>
            </div>
          </div>
        ))}
        {entries !== null && entries.length === 0 && (
          <div className="card empty-state">
            <i className="bi bi-sliders" />
            No config keys yet — create one below.
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 20 }}>
        <div className="stat-label" style={{ marginBottom: 10, display: 'flex', gap: 7, alignItems: 'center' }}>
          <i className="bi bi-plus-circle" />
          New config key
        </div>
        <div className="form-row">
          <div className="field">
            <label>Key</label>
            <input
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              placeholder="e.g. feature_flags"
            />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Value (JSON)</label>
            <input
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              placeholder='{"new_ui": true}'
            />
          </div>
          <button className="btn primary" disabled={busy} onClick={addKey}>
            <i className="bi bi-plus-lg" />
            Create
          </button>
        </div>
      </div>
    </div>
  );
}
