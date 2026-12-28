import { useState } from 'react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { Fingerprint, KeyRound, ShieldCheck } from 'lucide-react';

interface AuthGateProps {
  registrationOpen: boolean;
  unsyncedCount: number;
  onAuthenticated: () => void;
  onContinueOffline: () => void;
}

export function AuthGate({
  registrationOpen,
  unsyncedCount,
  onAuthenticated,
  onContinueOffline,
}: AuthGateProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [showRecovery, setShowRecovery] = useState(false);
  const [issuedCodes, setIssuedCodes] = useState<string[] | null>(null);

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
    <div className="min-h-screen flex items-center justify-center p-6">
      <div
        className="w-full max-w-[440px] glass-console rounded-[16px] p-6 space-y-5"
        style={{ border: '1px solid var(--t-line-strong)' }}
      >
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-mono-num" style={{ color: 'var(--t-accent-text)' }}>
            <ShieldCheck size={15} strokeWidth={1.5} />
            <span>Single-user WebAuthn gate</span>
          </div>
          <h1 className="text-[20px] font-medium tracking-[-0.015em]">Sign in to Triage</h1>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--t-ink-3)' }}>
            {unsyncedCount > 0
              ? `Your ${unsyncedCount} offline outbox edits are safely preserved in strict IndexedDB and will sync after sign-in.`
              : 'Authenticate with your enrolled passkey on Chrome Linux or Android.'}
          </p>
        </div>

        {issuedCodes ? (
          <div className="space-y-3">
            <div className="text-xs font-medium" style={{ color: 'var(--t-accent-text)' }}>
              Save these 8 single-use 128-bit recovery codes offline right now (shown once):
            </div>
            <div
              className="rounded-[8px] p-3 font-mono-num text-[11px] space-y-1 max-h-48 overflow-y-auto"
              style={{ background: 'rgba(0,0,0,0.4)', border: '1px solid var(--t-line-strong)' }}
            >
              {issuedCodes.map((code) => (
                <div key={code}>{code}</div>
              ))}
            </div>
            <button
              type="button"
              onClick={onAuthenticated}
              className="w-full h-9 rounded-[8px] text-xs font-medium cursor-pointer"
              style={{ background: 'var(--t-accent)', color: 'var(--t-accent-ink)' }}
            >
              I saved my recovery codes — enter Triage
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {registrationOpen ? (
              <div className="space-y-2">
                <input
                  type="password"
                  placeholder="Deployment BOOTSTRAP_SECRET"
                  value={bootstrapSecret}
                  onChange={(e) => setBootstrapSecret(e.target.value)}
                  className="w-full h-9 px-3 rounded-[8px] text-xs font-mono-num"
                  style={{
                    background: 'var(--t-surface)',
                    border: '1px solid var(--t-line-strong)',
                    color: 'var(--t-ink-1)',
                  }}
                />
                <button
                  type="button"
                  disabled={busy || !bootstrapSecret.trim()}
                  onClick={() => void handleFirstEnrollment()}
                  className="w-full h-10 rounded-[8px] flex items-center justify-center gap-2 text-xs font-medium cursor-pointer disabled:opacity-40"
                  style={{ background: 'var(--t-accent)', color: 'var(--t-accent-ink)' }}
                >
                  <Fingerprint size={16} strokeWidth={1.5} />
                  <span>{busy ? 'Enrolling...' : 'Enroll owner passkey (closes registration)'}</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePasskeyLogin()}
                className="w-full h-10 rounded-[8px] flex items-center justify-center gap-2 text-xs font-medium cursor-pointer"
                style={{ background: 'var(--t-accent)', color: 'var(--t-accent-ink)' }}
              >
                <Fingerprint size={16} strokeWidth={1.5} />
                <span>{busy ? 'Verifying...' : 'Sign in with passkey'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowRecovery((s) => !s)}
              className="w-full h-9 rounded-[8px] flex items-center justify-center gap-1.5 text-xs cursor-pointer"
              style={{
                border: '1px solid var(--t-line-strong)',
                background: 'var(--t-surface)',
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
                  className="w-full h-9 px-3 rounded-[8px] text-xs font-mono-num"
                  style={{
                    background: 'var(--t-surface)',
                    border: '1px solid var(--t-line-strong)',
                    color: 'var(--t-ink-1)',
                  }}
                />
                <button
                  type="submit"
                  disabled={busy || !recoveryCode.trim()}
                  className="w-full h-8 rounded-[8px] text-xs font-medium cursor-pointer"
                  style={{ background: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                >
                  Recover session
                </button>
              </form>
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
