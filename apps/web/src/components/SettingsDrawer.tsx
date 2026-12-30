import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Download,
  FolderPlus,
  HardDrive,
  LogOut,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldOff,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { OutboxRecord, RejectedOpRecord } from '../db/dexie.ts';
import { disconnectDrive, getDriveStatus, startDriveConnect } from '../lib/drive.ts';
import type { DriveStatus } from '../lib/drive.ts';
import {
  clearFileCache,
  formatCacheBytes,
  getFileCacheStats,
  getLocalCompanionStatus,
  triggerLocalSync,
} from '../lib/fileCache.ts';
import type { LocalCompanionStatus } from '../lib/fileCache.ts';

interface SettingsDrawerProps {
  open: boolean;
  theme: 'obsidian' | 'paper';
  mode: 'checking' | 'live' | 'demo' | 'offline';
  lastSeq: number;
  unsyncedCount: number;
  rejectedOps: RejectedOpRecord[];
  stalledOps: OutboxRecord[];
  storagePersisted: boolean;
  onClose: () => void;
  onToggleTheme: () => void;
  onSyncNow: () => void;
  onSignOut: () => Promise<void>;
  onSignOutAllDevices: () => Promise<void>;
  onRetryStalledOps: () => Promise<void>;
  onRetryRejectedOp: (opId: string) => Promise<void>;
  onDismissRejectedOp: (opId: string) => Promise<void>;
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
  rejectedOps,
  stalledOps,
  storagePersisted,
  onClose,
  onToggleTheme,
  onSyncNow,
  onSignOut,
  onSignOutAllDevices,
  onRetryStalledOps,
  onRetryRejectedOp,
  onDismissRejectedOp,
  onImportStarterRepos,
  onClearSampleData,
  onExportObsidianJson,
}: SettingsDrawerProps) {
  const prefersReducedMotion = useReducedMotion();
  const [driveStatus, setDriveStatus] = useState<DriveStatus | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const [confirmDisconnectDrive, setConfirmDisconnectDrive] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [cacheStats, setCacheStats] = useState<{ count: number; bytes: number; maxBytes: number } | null>(null);
  const [localStatus, setLocalStatus] = useState<LocalCompanionStatus | null>(null);
  const [localSyncBusy, setLocalSyncBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStatusMsg(null);
    setConfirmDisconnectDrive(false);
    void getFileCacheStats().then(setCacheStats);
    void getLocalCompanionStatus().then(setLocalStatus);
    if (mode === 'live') {
      void getDriveStatus().then(setDriveStatus);
    } else {
      setDriveStatus({ configured: false, connected: false });
    }
  }, [open, mode]);

  const exportRejectedJson = () => {
    const blob = new Blob([JSON.stringify({ rejectedOps, stalledOps }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'triage-sync-recovery.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          className="fixed inset-0 z-[1500] flex justify-end"
          style={{ backgroundColor: 'var(--t-overlay)' }}
          onClick={onClose}
        >
          <motion.div
            initial={prefersReducedMotion ? false : { x: 28 }}
            animate={{ x: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { x: 28 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Settings"
            className="w-full max-w-[380px] h-full p-6 flex flex-col justify-between overflow-y-auto subtle-scroll"
            style={{
              backgroundColor: 'var(--t-elevated)',
              borderLeft: '1px solid var(--t-line-strong)',
              boxShadow: 'var(--t-shadow-drawer)',
            }}
          >
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold tracking-[-0.015em] m-0">Settings</h2>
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
                <div className="font-medium" style={{ color: 'var(--t-ink-3)' }}>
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
                  <span style={{ color: 'var(--t-ink-2)' }}>
                    {theme === 'obsidian' ? 'Warm Obsidian' : 'Warm Paper'}
                  </span>
                </button>
              </section>

              <section className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium" style={{ color: 'var(--t-ink-3)' }}>
                    Sync status
                  </span>
                  <button
                    type="button"
                    onClick={onSyncNow}
                    className="flex items-center gap-1 text-xs row-hover px-1.5 py-0.5 rounded cursor-pointer"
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
                    <span style={{ color: 'var(--t-ink-3)' }}>Connection</span>
                    <span>{mode === 'live' ? 'Connected' : mode === 'demo' ? 'Local preview' : 'Offline'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--t-ink-3)' }}>Cursor</span>
                    <span>seq {lastSeq}</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--t-ink-3)' }}>Pending changes</span>
                    <span>{unsyncedCount}</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--t-ink-3)' }}>Offline storage</span>
                    <span style={{ color: storagePersisted ? 'var(--t-ok)' : 'var(--t-ink-2)' }}>
                      {storagePersisted ? 'Protected' : 'Standard'}
                    </span>
                  </div>
                </div>
              </section>

              {/* Sync Recovery UI for rejectedOps and stalledOps */}
              {(rejectedOps.length > 0 || stalledOps.length > 0) && (
                <section className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium flex items-center gap-1.5" style={{ color: 'var(--t-warn)' }}>
                      <AlertTriangle size={13} strokeWidth={1.5} />
                      <span>Needs attention ({rejectedOps.length + stalledOps.length})</span>
                    </span>
                    <button
                      type="button"
                      onClick={exportRejectedJson}
                      className="text-[11px] underline underline-offset-2 cursor-pointer"
                      style={{ color: 'var(--t-ink-2)' }}
                    >
                      Export JSON
                    </button>
                  </div>

                  {stalledOps.length > 0 && (
                    <div
                      className="rounded-[7px] p-3 flex items-center justify-between gap-2"
                      style={{ backgroundColor: 'var(--t-surface)' }}
                    >
                      <span>{stalledOps.length} paused after retries</span>
                      <button
                        type="button"
                        onClick={() => void onRetryStalledOps()}
                        className="h-7 px-2.5 rounded-[6px] flex items-center gap-1 font-medium cursor-pointer"
                        style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                      >
                        <RotateCcw size={11} strokeWidth={1.5} />
                        <span>Retry all</span>
                      </button>
                    </div>
                  )}

                  {rejectedOps.map((op) => (
                    <div
                      key={op.opId}
                      className="rounded-[7px] p-3 space-y-2"
                      style={{ backgroundColor: 'var(--t-surface)' }}
                    >
                      <div className="font-mono-num text-[11px] break-all" style={{ color: 'var(--t-danger)' }}>
                        {op.entityType}: {op.serverError}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void onRetryRejectedOp(op.opId)}
                          className="h-6 px-2 rounded text-[11px] row-hover cursor-pointer"
                          style={{ backgroundColor: 'var(--t-elevated)', color: 'var(--t-ink-1)' }}
                        >
                          Retry
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDismissRejectedOp(op.opId)}
                          className="h-6 px-2 rounded text-[11px] row-hover cursor-pointer"
                          style={{ color: 'var(--t-ink-3)' }}
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </section>
              )}

              <section className="space-y-2 text-xs">
                <div className="font-medium flex items-center gap-1.5" style={{ color: 'var(--t-ink-3)' }}>
                  <HardDrive size={12} strokeWidth={1.5} />
                  <span>Google Drive</span>
                </div>

                {!driveStatus ? (
                  <div
                    className="rounded-[7px] px-3 py-2.5 text-[11px]"
                    style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-3)' }}
                  >
                    Checking connection…
                  </div>
                ) : driveStatus.connected ? (
                  <div
                    className="rounded-[7px] p-3 space-y-2.5"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: 'var(--t-ink-1)' }}>
                        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: 'var(--t-ok)' }} />
                        <span>Connected</span>
                      </span>
                      <span className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                        Full Drive access
                      </span>
                    </div>
                    {driveStatus.email && (
                      <div className="font-mono-num text-[11px] truncate" style={{ color: 'var(--t-ink-2)' }}>
                        {driveStatus.email}
                      </div>
                    )}
                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={driveBusy}
                        onClick={() => startDriveConnect()}
                        className="h-7 px-2.5 rounded-[6px] row-hover cursor-pointer"
                        style={{ backgroundColor: 'var(--t-elevated)', color: 'var(--t-ink-1)' }}
                      >
                        Reconnect
                      </button>
                      {confirmDisconnectDrive ? (
                        <>
                          <button
                            type="button"
                            disabled={driveBusy}
                            onClick={async () => {
                              setDriveBusy(true);
                              const ok = await disconnectDrive();
                              setDriveBusy(false);
                              setConfirmDisconnectDrive(false);
                              if (ok) {
                                setDriveStatus({ configured: true, connected: false });
                                setStatusMsg('Google Drive disconnected.');
                              } else {
                                setStatusMsg('Could not disconnect Drive right now.');
                              }
                            }}
                            className="h-7 px-2.5 rounded-[6px] font-medium cursor-pointer"
                            style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
                          >
                            Confirm disconnect
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDisconnectDrive(false)}
                            className="h-7 px-2 rounded-[6px] row-hover cursor-pointer"
                            style={{ color: 'var(--t-ink-3)' }}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDisconnectDrive(true)}
                          className="h-7 px-2 rounded-[6px] row-hover cursor-pointer ml-auto"
                          style={{ color: 'var(--t-danger)' }}
                        >
                          Disconnect
                        </button>
                      )}
                    </div>
                  </div>
                ) : driveStatus.configured ? (
                  <div
                    className="rounded-[7px] p-3 space-y-2.5"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                  >
                    <p className="text-[11px] leading-relaxed m-0" style={{ color: 'var(--t-ink-2)' }}>
                      Connect once with Google to browse, read, upload, and organize files across your Drive.
                    </p>
                    <button
                      type="button"
                      onClick={() => startDriveConnect()}
                      className="w-full h-8 px-3 rounded-[6px] font-medium cursor-pointer"
                      style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                    >
                      Connect Google Drive
                    </button>
                  </div>
                ) : (
                  <div
                    className="rounded-[7px] p-3 space-y-1.5"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                  >
                    <div className="font-medium" style={{ color: 'var(--t-ink-2)' }}>
                      Not connected yet
                    </div>
                    <p className="text-[11px] leading-relaxed m-0" style={{ color: 'var(--t-ink-3)' }}>
                      One-click Google Drive sign-in needs OAuth credentials added to the Worker environment. No temporary tokens needed.
                    </p>
                  </div>
                )}
              </section>

              <section className="space-y-2 text-xs">
                <div className="font-medium" style={{ color: 'var(--t-ink-3)' }}>
                  Offline storage &amp; local folder
                </div>

                {localStatus?.available && (
                  <div
                    className="rounded-[8px] p-3 space-y-2"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium truncate" style={{ color: 'var(--t-ok)' }}>
                        Desktop mirror active
                      </span>
                      <span className="font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                        {localStatus.totalFiles ?? 0} files
                      </span>
                    </div>
                    <div className="text-[11px] font-mono-num truncate" style={{ color: 'var(--t-ink-3)' }}>
                      {localStatus.localRoot || '~/Triage'}
                      {localStatus.totalBytes ? ` · ${formatCacheBytes(localStatus.totalBytes)}` : ''}
                    </div>
                    <button
                      type="button"
                      disabled={localSyncBusy}
                      onClick={async () => {
                        setLocalSyncBusy(true);
                        const res = await triggerLocalSync();
                        setLocalSyncBusy(false);
                        setStatusMsg(res.message ?? (res.ok ? 'Local folder synced.' : 'Sync failed.'));
                        if (res.ok) {
                          void getLocalCompanionStatus().then(setLocalStatus);
                        }
                      }}
                      className="w-full h-7 px-3 rounded-[6px] flex items-center justify-center gap-1.5 row-hover cursor-pointer disabled:opacity-50"
                      style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                    >
                      <RefreshCw size={12} strokeWidth={1.5} className={localSyncBusy ? 'animate-spin' : ''} />
                      <span>{localSyncBusy ? 'Syncing…' : 'Sync local folder now'}</span>
                    </button>
                  </div>
                )}

                {cacheStats && (
                  <div
                    className="rounded-[8px] px-3 py-2 flex items-center justify-between gap-2"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                  >
                    <div className="min-w-0">
                      <div className="font-medium">Browser offline cache</div>
                      <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                        {cacheStats.count} file{cacheStats.count === 1 ? '' : 's'} · {formatCacheBytes(cacheStats.bytes)} / {formatCacheBytes(cacheStats.maxBytes)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={cacheStats.count === 0}
                      onClick={async () => {
                        await clearFileCache();
                        setCacheStats(await getFileCacheStats());
                        setStatusMsg('Cleared browser offline file cache.');
                      }}
                      className="h-7 px-2.5 rounded-[6px] row-hover cursor-pointer disabled:opacity-40 shrink-0"
                      style={{ border: '1px solid var(--t-line)', color: 'var(--t-ink-2)' }}
                    >
                      Clear
                    </button>
                  </div>
                )}
              </section>

              <section className="space-y-2 text-xs">
                <div className="font-medium" style={{ color: 'var(--t-ink-3)' }}>
                  Data &amp; export
                </div>

                <button
                  type="button"
                  onClick={onExportObsidianJson}
                  className="w-full h-8 px-3 rounded-[7px] flex items-center gap-2 row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                >
                  <Download size={13} strokeWidth={1.5} />
                  <span>Export notes for Obsidian</span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await onImportStarterRepos();
                      setStatusMsg('Starter repositories imported.');
                    } catch {
                      setStatusMsg('Could not import starter repositories.');
                    }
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
                      try {
                        await onClearSampleData();
                        setStatusMsg('Sample data cleared.');
                      } catch {
                        setStatusMsg('Could not clear sample data.');
                      }
                    }}
                    className="w-full h-8 px-3 rounded-[7px] flex items-center gap-2 row-hover cursor-pointer"
                    style={{ color: 'var(--t-danger)' }}
                  >
                    <Trash2 size={13} strokeWidth={1.5} />
                    <span>Clear sample data</span>
                  </button>
                )}

                {statusMsg && (
                  <div className="text-xs" style={{ color: 'var(--t-ok)' }}>
                    {statusMsg}
                  </div>
                )}
              </section>

              {mode === 'live' && (
                <section className="pt-3 space-y-2" style={{ borderTop: '1px solid var(--t-line)' }}>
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
                    style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                  >
                    <LogOut size={14} strokeWidth={1.5} />
                    <span>{signingOut ? 'Signing out...' : 'Sign out of this device'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={signingOut}
                    onClick={async () => {
                      setSigningOut(true);
                      try {
                        await onSignOutAllDevices();
                        onClose();
                      } finally {
                        setSigningOut(false);
                      }
                    }}
                    className="w-full h-9 px-3 rounded-[7px] flex items-center justify-center gap-2 text-xs font-medium row-hover cursor-pointer"
                    style={{ color: 'var(--t-danger)' }}
                  >
                    <ShieldOff size={14} strokeWidth={1.5} />
                    <span>Sign out all devices</span>
                  </button>
                </section>
              )}
            </div>

            <div className="pt-5 pb-4 text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
              Triage · Offline-first personal workspace
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
