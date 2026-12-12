import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../supabase';

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (err) {
      setError(err.message);
      return;
    }
    navigate('/', { replace: true });
  }

  return (
    <div className="center-page">
      <form className="login-box" onSubmit={submit}>
        <div className="login-logo">
          <i className="bi bi-key-fill" />
        </div>
        <h1>KoraKey Admin</h1>
        <p className="page-sub">Sign in with your admin account</p>
        <div className="field">
          <label>
            <i className="bi bi-envelope" style={{ marginRight: 6 }} />
            Email
          </label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
          />
        </div>
        <div className="field">
          <label>
            <i className="bi bi-lock" style={{ marginRight: 6 }} />
            Password
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error && (
          <p className="error-text">
            <i className="bi bi-exclamation-triangle-fill" />
            {error}
          </p>
        )}
        <button className="btn primary" disabled={busy}>
          <i className={`bi ${busy ? 'bi-hourglass-split' : 'bi-box-arrow-in-right'}`} />
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
