import { useState } from 'react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { Fingerprint, KeyRound, Lock, ShieldCheck } from 'lucide-react';

interface AuthGateProps {
  registrationOpen: boolean;
  passwordLoginEnabled?: boolean;
  unsyncedCount: number;
  onAuthenticated: () => void;
  onContinueOffline: () => void;
}

export function AuthGate({
  registrationOpen,
  passwordLoginEnabled = false,
  unsyncedCount,
  onAuthenticated,
  onContinueOffline,
}: AuthGateProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(!passwordLoginEnabled);
  const [showRecovery, setShowRecovery] = useState(false);
  const [issuedCodes, setIssuedCodes] = useState<string[] | null>(null);

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login/password', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password,
          deviceLabel: navigator.userAgent.slice(0, 60),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          retryAfterSeconds?: number;
        };
        if (res.status === 429) {
          throw new Error(
            `Too many attempts. Try again in ${data.retryAfterSeconds ?? 900}s.`
          );
        }
        throw new Error(
          data.error === 'PASSWORD_LOGIN_DISABLED'
            ? 'OWNER_PASSWORD is not configured on the server yet.'
            : 'Incorrect password.'
        );
      }
      setPassword('');
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const handlePasskeyLogin = async () => {
    setBusy(true);
    setError(null);
    try {
      const optRes = await fetch('/api/auth/login/options', {
        method: 'POST',
        credentials: 'include',
      });
      if (!optRes.ok) throw new Error('Unable to start passkey sign-in');
      const options = await optRes.json();
      const assertion = await startAuthentication({ optionsJSON: options });

      const verRes = await fetch('/api/auth/login/verify', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response: assertion, deviceLabel: navigator.userAgent.slice(0, 60) }),
      });
      if (!verRes.ok) throw new Error('Passkey verification failed');
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Passkey authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleFirstEnrollment = async () => {
    setBusy(true);
    setError(null);
    try {
      const optRes = await fetch('/api/auth/register/options', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Bootstrap-Secret': bootstrapSecret.trim(),
        },
        body: JSON.stringify({ label: 'Primary passkey' }),
      });
      if (!optRes.ok) throw new Error('Registration closed or invalid bootstrap secret');
      const options = await optRes.json();
      const attestation = await startRegistration({ optionsJSON: options });

      const verRes = await fetch('/api/auth/register/verify', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Bootstrap-Secret': bootstrapSecret.trim(),
        },
        body: JSON.stringify({ response: attestation, label: 'Primary passkey' }),
      });
      if (!verRes.ok) throw new Error('Passkey enrollment failed');
      const data = (await verRes.json()) as { recoveryCodes?: string[] };
      if (data.recoveryCodes?.length) {
        setIssuedCodes(data.recoveryCodes);
      } else {
        onAuthenticated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Passkey registration failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/recover', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: recoveryCode }),
      });
      if (!res.ok) throw new Error('Invalid or already-used recovery code');
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center p-6"
      style={{ backgroundColor: 'var(--t-bg)' }}
    >
      <div
        className="w-full max-w-[400px] rounded-[12px] p-6 space-y-5"
        style={{
          backgroundColor: 'var(--t-elevated)',
          border: '1px solid var(--t-line-strong)',
          boxShadow: 'var(--t-shadow-modal)',
        }}
      >
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
            <ShieldCheck size={14} strokeWidth={1.5} />
            <span>Single-user Triage</span>
          </div>
          <h1 className="text-[20px] font-medium tracking-[-0.015em]">Sign in</h1>
          <p className="text-xs leading-relaxed m-0" style={{ color: 'var(--t-ink-2)' }}>
            {unsyncedCount > 0
              ? `Your ${unsyncedCount} offline outbox edits are safely preserved in strict IndexedDB and will sync after sign-in.`
              : passwordLoginEnabled
                ? 'Enter your owner password. Stays signed in for 30 days on this device.'
                : 'Sign in with a passkey, recovery code, or set OWNER_PASSWORD in Cloudflare secrets.'}
          </p>
        </div>

        {issuedCodes ? (
          <div className="space-y-3">
            <div className="text-xs font-medium">
              Save these 8 single-use 128-bit recovery codes offline right now (shown once):
            </div>
            <div
              className="rounded-[8px] p-3 font-mono-num text-[11px] space-y-1 max-h-48 overflow-y-auto subtle-scroll"
              style={{ backgroundColor: 'var(--t-bg)', border: '1px solid var(--t-line)' }}
            >
              {issuedCodes.map((code) => (
                <div key={code}>{code}</div>
              ))}
            </div>
            <button
              type="button"
              onClick={onAuthenticated}
              className="w-full h-9 rounded-[8px] text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
            >
              I saved my recovery codes — enter Triage
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {passwordLoginEnabled && (
              <form onSubmit={(e) => void handlePasswordLogin(e)} className="space-y-2.5">
                <input
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  autoFocus
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full h-10 px-3 rounded-[8px] text-sm focus:outline-none"
                  style={{
                    backgroundColor: 'var(--t-surface)',
                    border: '1px solid var(--t-line-strong)',
                    color: 'var(--t-ink-1)',
                  }}
                />
                <button
                  type="submit"
                  disabled={busy || !password}
                  className="w-full h-10 rounded-[8px] flex items-center justify-center gap-2 text-xs font-medium cursor-pointer disabled:opacity-60"
                  style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                >
                  <Lock size={14} strokeWidth={1.5} />
                  <span>{busy ? 'Signing in...' : 'Sign in'}</span>
                </button>
              </form>
            )}

            {passwordLoginEnabled && (
              <button
                type="button"
                onClick={() => setShowAdvanced((s) => !s)}
                className="w-full h-7 text-xs cursor-pointer"
                style={{ color: 'var(--t-ink-3)' }}
              >
                {showAdvanced ? 'Hide passkey / recovery options' : 'Use passkey or recovery code instead'}
              </button>
            )}

            {showAdvanced && (
              <div
                className="space-y-2.5 pt-2"
                style={{ borderTop: passwordLoginEnabled ? '1px solid var(--t-line)' : 'none' }}
              >
                {registrationOpen ? (
                  <div className="space-y-2">
                    <input
                      type="password"
                      placeholder="Deployment BOOTSTRAP_SECRET"
                      value={bootstrapSecret}
                      onChange={(e) => setBootstrapSecret(e.target.value)}
                      className="w-full h-9 px-3 rounded-[8px] text-xs font-mono-num focus:outline-none"
                      style={{
                        backgroundColor: 'var(--t-surface)',
                        border: '1px solid var(--t-line-strong)',
                        color: 'var(--t-ink-1)',
                      }}
                    />
                    <button
                      type="button"
                      disabled={busy || !bootstrapSecret.trim()}
                      onClick={() => void handleFirstEnrollment()}
                      className="w-full h-9 rounded-[8px] flex items-center justify-center gap-2 text-xs font-medium cursor-pointer disabled:opacity-60"
                      style={{
                        backgroundColor: 'var(--t-surface)',
                        color: 'var(--t-ink-1)',
                      }}
                    >
                      <Fingerprint size={15} strokeWidth={1.5} />
                      <span>{busy ? 'Enrolling...' : 'Enroll passkey'}</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handlePasskeyLogin()}
                    className="w-full h-9 rounded-[8px] flex items-center justify-center gap-2 text-xs font-medium row-hover cursor-pointer"
                    style={{
                      backgroundColor: 'var(--t-surface)',
                      color: 'var(--t-ink-1)',
                    }}
                  >
                    <Fingerprint size={15} strokeWidth={1.5} />
                    <span>{busy ? 'Verifying...' : 'Sign in with passkey'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowRecovery((s) => !s)}
                  className="w-full h-9 rounded-[8px] flex items-center justify-center gap-1.5 text-xs row-hover cursor-pointer"
                  style={{
                    backgroundColor: 'var(--t-surface)',
                    color: 'var(--t-ink-2)',
                  }}
                >
                  <KeyRound size={14} strokeWidth={1.5} />
                  <span>Use 128-bit recovery code</span>
                </button>

                {showRecovery && (
                  <form onSubmit={(e) => void handleRecoverySubmit(e)} className="space-y-2 pt-1">
                    <input
                      type="text"
                      placeholder="XXXX-XXXX-XXXX-XXXX-..."
                      value={recoveryCode}
                      onChange={(e) => setRecoveryCode(e.target.value)}
                      className="w-full h-9 px-3 rounded-[8px] text-xs font-mono-num focus:outline-none"
                      style={{
                        backgroundColor: 'var(--t-surface)',
                        border: '1px solid var(--t-line-strong)',
                        color: 'var(--t-ink-1)',
                      }}
                    />
                    <button
                      type="submit"
                      disabled={busy || !recoveryCode.trim()}
                      className="w-full h-8 rounded-[8px] text-xs font-medium cursor-pointer disabled:opacity-60"
                      style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                    >
                      Recover session
                    </button>
                  </form>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={onContinueOffline}
              className="w-full h-8 text-xs underline underline-offset-2 cursor-pointer"
              style={{ color: 'var(--t-ink-3)' }}
            >
              Continue offline with local Dexie store
            </button>
          </div>
        )}

        {error && (
          <div className="text-xs" style={{ color: 'var(--t-danger)' }}>
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
