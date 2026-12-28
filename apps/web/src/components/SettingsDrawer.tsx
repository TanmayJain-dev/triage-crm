import { useState } from 'react';
import { Download, HardDrive, Moon, RotateCcw, Sun, Trash2, X } from 'lucide-react';
import { clearDriveAccessToken, hasValidDriveToken, setDriveAccessToken } from '../lib/drive.ts';

interface SettingsDrawerProps {
  open: boolean;
  theme: 'obsidian' | 'paper';
  mode: 'live' | 'demo' | 'offline';
  lastSeq: number;
  unsyncedCount: number;
  storagePersisted: boolean;
  onClose: () => void;
  onToggleTheme: () => void;
  onLoadSampleData: () => Promise<void>;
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
  onLoadSampleData,
  onClearSampleData,
  onExportObsidianJson,
}: SettingsDrawerProps) {
  const [driveTokenInput, setDriveTokenInput] = useState('');
  const [driveConnected, setDriveConnected] = useState(hasValidDriveToken());
  const [sampleNotice, setSampleNotice] = useState<'idle' | 'loaded' | 'cleared'>('idle');

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ backgroundColor: 'rgba(5, 5, 6, 0.48)' }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[380px] h-full glass-console p-6 flex flex-col justify-between overflow-y-auto subtle-scroll"
        style={{ borderLeft: '1px solid rgba(255,255,255,0.16)', color: '#f4f2ed' }}
      >
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-medium">Settings &amp; local storage</h2>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded cursor-pointer"
              style={{ color: '#b8b4aa' }}
              aria-label="Close settings"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>

          <section className="space-y-2.5 text-xs">
            <div className="font-medium" style={{ color: '#949087' }}>
              Appearance
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              className="w-full h-9 px-3 rounded-[8px] flex items-center justify-between cursor-pointer"
              style={{
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.14)',
              }}
            >
              <span className="flex items-center gap-2">
                {theme === 'obsidian' ? <Moon size={14} strokeWidth={1.5} /> : <Sun size={14} strokeWidth={1.5} />}
                <span>Active theme</span>
              </span>
              <span className="font-mono-num" style={{ color: '#e6c280' }}>
                {theme === 'obsidian' ? 'Obsidian Glass' : 'Paper Daylight'}
              </span>
            </button>
          </section>

          <section className="space-y-2 text-xs">
            <div className="font-medium" style={{ color: '#949087' }}>
              Durability &amp; sync status
            </div>
            <div
              className="rounded-[8px] p-3 space-y-2 font-mono-num"
              style={{
                background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(255,255,255,0.10)',
              }}
            >
              <div className="flex justify-between">
                <span style={{ color: '#949087' }}>Backend mode</span>
                <span>
                  {mode === 'live'
                    ? 'Cloudflare + Neon'
                    : mode === 'offline'
                      ? 'Backend unreachable (offline)'
                      : 'Local demo mode'}
                </span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: '#949087' }}>Sync cursor</span>
                <span>seq {lastSeq}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: '#949087' }}>Strict outbox</span>
                <span>{unsyncedCount} unsynced</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: '#949087' }}>navigator.storage.persist</span>
                <span style={{ color: storagePersisted ? '#50cc95' : '#e6a85c' }}>
                  {storagePersisted ? 'Granted' : 'Best-effort'}
                </span>
              </div>
            </div>
          </section>

          <section className="space-y-2.5 text-xs">
            <div className="font-medium flex items-center gap-1.5" style={{ color: '#949087' }}>
              <HardDrive size={13} strokeWidth={1.5} />
              <span>Google Drive (in-memory Bearer token)</span>
            </div>
            <p className="leading-relaxed m-0" style={{ color: '#949087' }}>
              Token stays strictly in RAM (never localStorage or URL query params). Used for direct
              browser `drive.file` uploads and PDF Blob downloads.
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                placeholder="Paste short-lived OAuth Bearer token"
                value={driveTokenInput}
                onChange={(e) => setDriveTokenInput(e.target.value)}
                className="flex-1 h-8 px-2.5 rounded-[7px] font-mono-num text-xs"
                style={{
                  background: 'rgba(255,255,255,0.05)',
                  border: '1px solid rgba(255,255,255,0.14)',
                  color: '#f4f2ed',
                }}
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
                className="h-8 px-3 rounded-[7px] font-medium cursor-pointer"
                style={{ background: '#e6c280', color: '#0c0a06' }}
              >
                {driveConnected ? 'Clear' : 'Set'}
              </button>
            </div>
          </section>

          <section className="space-y-2.5 text-xs">
            <div className="font-medium" style={{ color: '#949087' }}>
              Export &amp; sample data
            </div>
            <button
              type="button"
              onClick={onExportObsidianJson}
              className="w-full h-9 px-3 rounded-[8px] flex items-center justify-center gap-2 cursor-pointer"
              style={{
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.14)',
                color: '#f4f2ed',
              }}
            >
              <Download size={14} strokeWidth={1.5} />
              <span>Export notes JSON for Obsidian</span>
            </button>

            {mode === 'demo' && (
              <button
                type="button"
                onClick={async () => {
                  await onLoadSampleData();
                  setSampleNotice('loaded');
                }}
                className="w-full h-9 px-3 rounded-[8px] flex items-center justify-center gap-2 cursor-pointer"
                style={{
                  background: 'rgba(230, 194, 128, 0.14)',
                  border: '1px solid rgba(230, 194, 128, 0.42)',
                  color: '#e6c280',
                }}
              >
                <RotateCcw size={14} strokeWidth={1.5} />
                <span>{sampleNotice === 'loaded' ? 'Sample data loaded' : 'Load sample data'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={async () => {
                await onClearSampleData();
                setSampleNotice('cleared');
              }}
              className="w-full h-9 px-3 rounded-[8px] flex items-center justify-center gap-2 cursor-pointer"
              style={{
                border: '1px solid rgba(226, 120, 120, 0.35)',
                color: '#e27878',
              }}
            >
              <Trash2 size={14} strokeWidth={1.5} />
              <span>{sampleNotice === 'cleared' ? 'Sample data cleared' : 'Clear sample data'}</span>
            </button>
          </section>
        </div>

        <div className="pt-4 text-[11px] font-mono-num" style={{ color: '#949087' }}>
          Triage v1a · Plaintext single-user sync · Zero per-row blur
        </div>
      </div>
    </div>
  );
}
