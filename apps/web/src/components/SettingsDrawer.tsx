import { useState } from 'react';
import {
  Download,
  FolderPlus,
  HardDrive,
  LogOut,
  Moon,
  RefreshCw,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { clearDriveAccessToken, hasValidDriveToken, setDriveAccessToken } from '../lib/drive.ts';

interface SettingsDrawerProps {
  open: boolean;
  theme: 'obsidian' | 'paper';
  mode: 'checking' | 'live' | 'demo' | 'offline';
  lastSeq: number;
  unsyncedCount: number;
  storagePersisted: boolean;
  onClose: () => void;
  onToggleTheme: () => void;
  onSyncNow: () => void;
  onSignOut: () => Promise<void>;
  onImportStarterRepos: () => Promise<void>;
  onClearSampleData: () => Promise<void>;
  onExportObsidianJson: () => void;
}

export function SettingsDrawer({
  open,
  theme,
  mode,
  lastSeq,
  unsyncedCount,
  storagePersisted,
  onClose,
  onToggleTheme,
  onSyncNow,
  onSignOut,
  onImportStarterRepos,
  onClearSampleData,
  onExportObsidianJson,
}: SettingsDrawerProps) {
  const [driveTokenInput, setDriveTokenInput] = useState('');
  const [driveConnected, setDriveConnected] = useState(hasValidDriveToken());
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ backgroundColor: 'var(--t-overlay)' }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[380px] h-full p-6 flex flex-col justify-between overflow-y-auto subtle-scroll"
        style={{
          backgroundColor: 'var(--t-elevated)',
          borderLeft: '1px solid var(--t-line-strong)',
          boxShadow: 'var(--t-shadow-drawer)',
        }}
      >
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-medium">Settings</h2>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded row-hover cursor-pointer"
              style={{ color: 'var(--t-ink-3)' }}
              aria-label="Close settings"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>

          <section className="space-y-2 text-xs">
            <div className="text-[11px] font-medium uppercase tracking-[0.04em]" style={{ color: 'var(--t-ink-3)' }}>
              Appearance
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              className="w-full h-9 px-3 rounded-[7px] flex items-center justify-between row-hover cursor-pointer"
              style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
            >
              <span className="flex items-center gap-2">
                {theme === 'obsidian' ? <Moon size={14} strokeWidth={1.5} /> : <Sun size={14} strokeWidth={1.5} />}
                <span>Theme</span>
              </span>
              <span className="font-mono-num" style={{ color: 'var(--t-ink-2)' }}>
                {theme === 'obsidian' ? 'Dark (#0D0E10)' : 'Paper (#FAF9F7)'}
              </span>
            </button>
          </section>

          <section className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-[0.04em]" style={{ color: 'var(--t-ink-3)' }}>
                Sync &amp; durability
              </span>
              <button
                type="button"
                onClick={onSyncNow}
                className="flex items-center gap-1 text-[11px] font-mono-num row-hover px-1.5 py-0.5 rounded cursor-pointer"
                style={{ color: 'var(--t-ink-2)' }}
              >
                <RefreshCw size={11} strokeWidth={1.5} />
                <span>Sync now</span>
              </button>
            </div>
            <div
              className="rounded-[7px] p-3 space-y-2 font-mono-num"
              style={{ backgroundColor: 'var(--t-surface)' }}
            >
              <div className="flex justify-between">
                <span style={{ color: 'var(--t-ink-3)' }}>Backend</span>
                <span>{mode === 'live' ? 'Cloudflare + Neon' : mode}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--t-ink-3)' }}>Sync cursor</span>
                <span>seq {lastSeq}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--t-ink-3)' }}>Strict outbox</span>
                <span>{unsyncedCount} unsynced</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--t-ink-3)' }}>Storage persist</span>
                <span style={{ color: storagePersisted ? 'var(--t-ok)' : 'var(--t-warn)' }}>
                  {storagePersisted ? 'Granted' : 'Best-effort'}
                </span>
              </div>
            </div>
          </section>

          <section className="space-y-2 text-xs">
            <div className="text-[11px] font-medium uppercase tracking-[0.04em] flex items-center gap-1.5" style={{ color: 'var(--t-ink-3)' }}>
              <HardDrive size={12} strokeWidth={1.5} />
              <span>Google Drive (in-memory Bearer)</span>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                placeholder="Paste short-lived OAuth Bearer token"
                value={driveTokenInput}
                onChange={(e) => setDriveTokenInput(e.target.value)}
                className="flex-1 h-8 px-2.5 rounded-[6px] font-mono-num text-xs focus:outline-none"
                style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
              />
              <button
                type="button"
                onClick={() => {
                  if (driveTokenInput.trim()) {
                    setDriveAccessToken(driveTokenInput);
                    setDriveTokenInput('');
                    setDriveConnected(true);
                  } else {
                    clearDriveAccessToken();
                    setDriveConnected(false);
                  }
                }}
                className="h-8 px-3 rounded-[6px] font-medium cursor-pointer"
                style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
              >
                {driveConnected ? 'Clear' : 'Set'}
              </button>
            </div>
          </section>

          <section className="space-y-2 text-xs">
            <div className="text-[11px] font-medium uppercase tracking-[0.04em]" style={{ color: 'var(--t-ink-3)' }}>
              Data &amp; export
            </div>

            <button
              type="button"
              onClick={onExportObsidianJson}
              className="w-full h-8 px-3 rounded-[7px] flex items-center gap-2 row-hover cursor-pointer"
              style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
            >
              <Download size={13} strokeWidth={1.5} />
              <span>Export Obsidian JSON</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                await onImportStarterRepos();
                setStatusMsg('Imported Tanmay starter repositories.');
              }}
              className="w-full h-8 px-3 rounded-[7px] flex items-center gap-2 row-hover cursor-pointer"
              style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
            >
              <FolderPlus size={13} strokeWidth={1.5} />
              <span>Load starter repos</span>
            </button>

            {mode === 'demo' && (
              <button
                type="button"
                onClick={async () => {
                  await onClearSampleData();
                  setStatusMsg('Sample demo data cleared.');
                }}
                className="w-full h-8 px-3 rounded-[7px] flex items-center gap-2 row-hover cursor-pointer"
                style={{ color: 'var(--t-danger)' }}
              >
                <Trash2 size={13} strokeWidth={1.5} />
                <span>Clear sample data</span>
              </button>
            )}

            {statusMsg && (
              <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ok)' }}>
                {statusMsg}
              </div>
            )}
          </section>

          {mode === 'live' && (
            <section className="pt-3" style={{ borderTop: '1px solid var(--t-line)' }}>
              <button
                type="button"
                disabled={signingOut}
                onClick={async () => {
                  setSigningOut(true);
                  try {
                    await onSignOut();
                    onClose();
                  } finally {
                    setSigningOut(false);
                  }
                }}
                className="w-full h-9 px-3 rounded-[7px] flex items-center justify-center gap-2 text-xs font-medium row-hover cursor-pointer"
                style={{
                  backgroundColor: 'var(--t-surface)',
                  color: 'var(--t-danger)',
                }}
              >
                <LogOut size={14} strokeWidth={1.5} />
                <span>{signingOut ? 'Signing out...' : 'Sign out (preserves local outbox)'}</span>
              </button>
            </section>
          )}
        </div>

        <div className="pt-4 text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
          Triage · Sprint 2 · Zero per-row blur
        </div>
      </div>
    </div>
  );
}
