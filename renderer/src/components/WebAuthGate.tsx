import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { BrandGlyph } from './BrandMark';
import { checkWebAuth, useWebState, webLogin } from '../lib/bridge';
import './web.css';

// Wraps the app in web mode: checks /api/auth/me once on load and shows a clean sign-in screen
// when the server is protected with SB_WEB_PASSWORD. In Electron mode it renders children directly.
export default function WebAuthGate({ children }: { children: React.ReactNode }) {
  const { mode, authChecked, authRequired, authenticated } = useWebState();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode === 'web') checkWebAuth();
  }, [mode]);

  useEffect(() => {
    if (mode === 'web' && authChecked && authRequired && !authenticated) {
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [mode, authChecked, authRequired, authenticated]);

  if (mode !== 'web') return <>{children}</>;
  if (!authChecked) {
    return (
      <div className="web-auth" data-testid="web-auth-loading">
        <div className="web-auth-card" style={{ textAlign: 'center', placeItems: 'center', padding: 32 }}>
          <BrandGlyph size={34} />
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--ink-3)', fontSize: 13 }}>
            <Loader2 size={14} className="spin" />
            <span>Connecting to Switchboard…</span>
          </div>
        </div>
      </div>
    );
  }
  if (authRequired && !authenticated) {
    const submit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!password.trim() || busy) return;
      setBusy(true);
      setError(null);
      try {
        const res = await webLogin(password);
        if (!res.ok) setError(res.error || 'Incorrect password');
        else setPassword('');
      } catch (err: any) {
        setError(err?.message || 'Could not reach Switchboard server');
      }
      setBusy(false);
    };
    return (
      <div className="web-auth" data-testid="web-auth-gate">
        <div className="web-auth-card">
          <div className="web-auth-head">
            <BrandGlyph size={30} />
            <b>Switchboard</b>
          </div>
          <p className="web-auth-sub">Enter the server password to open your Switchboard workspace.</p>
          <form className="web-auth-form" onSubmit={submit}>
            <input
              ref={inputRef}
              type="password"
              autoComplete="current-password"
              placeholder="Server password"
              data-testid="web-auth-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {error && <div className="web-auth-err" data-testid="web-auth-error">{error}</div>}
            <button className="btn primary" type="submit" data-testid="web-auth-submit" disabled={busy || !password.trim()} style={{ height: 38, justifyContent: 'center' }}>
              {busy ? <Loader2 size={14} className="spin" /> : <Lock size={14} />}
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
