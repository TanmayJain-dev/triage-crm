-- Triage v1a Initial Postgres Schema (Neon Free / PostgreSQL 16+)

CREATE TABLE IF NOT EXISTS sync_meta (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  last_seq BIGINT NOT NULL DEFAULT 0,
  gc_watermark BIGINT NOT NULL DEFAULT 0
);
INSERT INTO sync_meta (id, last_seq, gc_watermark) VALUES (1, 0, 0) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS applied_ops (
  op_id UUID PRIMARY KEY,
  entity_id UUID NOT NULL,
  result TEXT NOT NULL,
  seq BIGINT NOT NULL DEFAULT 0,
  conflict_item_id UUID,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sync_changes (
  seq BIGINT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('item','project','note','capture','attachment')),
  entity_id UUID NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('upsert','delete')),
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sync_changes_seq ON sync_changes (seq);

CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY,
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  domain TEXT NOT NULL,
  repo_url TEXT,
  live_url TEXT,
  tjstats_slug TEXT,
  local_path TEXT,
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS items (
  id UUID PRIMARY KEY,
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  bucket TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  body_md TEXT NOT NULL DEFAULT '',
  project_id UUID,
  subject_code TEXT,
  priority INT NOT NULL DEFAULT 2,
  start_at TEXT,
  due_at TEXT,
  is_milestone BOOLEAN NOT NULL DEFAULT FALSE,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_ref JSONB,
  conflict_details JSONB
);

CREATE TABLE IF NOT EXISTS notes (
  id UUID PRIMARY KEY,
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  title TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT 'General',
  body_md TEXT NOT NULL DEFAULT '',
  linked_item_id UUID,
  linked_project_id UUID,
  triage_hash TEXT
);

CREATE TABLE IF NOT EXISTS captures (
  id UUID PRIMARY KEY,
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  channel TEXT NOT NULL,
  raw_text TEXT,
  user_prompt TEXT,
  source_url TEXT,
  attachment_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  triage_state TEXT NOT NULL DEFAULT 'inbox',
  external_id TEXT
);

CREATE TABLE IF NOT EXISTS attachments (
  id UUID PRIMARY KEY,
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  item_id UUID,
  note_id UUID,
  drive_file_id TEXT,
  drive_folder TEXT NOT NULL DEFAULT 'Triage/Inbox',
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INT NOT NULL DEFAULT 0,
  drive_modified_time TEXT,
  upload_state TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE IF NOT EXISTS ai_proposals (
  id UUID PRIMARY KEY,
  capture_id UUID,
  item_id UUID,
  status TEXT NOT NULL DEFAULT 'proposed',
  model TEXT NOT NULL,
  outbound_preview TEXT NOT NULL,
  plan_json JSONB NOT NULL,
  undo_snapshot_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  executed_at TIMESTAMPTZ,
  undone_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  last_seq BIGINT NOT NULL DEFAULT 0,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Server-only auth tables (never synced)
CREATE TABLE IF NOT EXISTS passkeys (
  credential_id TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  counter BIGINT NOT NULL DEFAULT 0,
  transports JSONB NOT NULL DEFAULT '[]'::jsonb,
  device_type TEXT NOT NULL DEFAULT 'singleDevice',
  backed_up BOOLEAN NOT NULL DEFAULT FALSE,
  label TEXT NOT NULL DEFAULT 'Primary passkey',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  device_label TEXT NOT NULL DEFAULT 'Unknown device',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS recovery_codes (
  code_hash TEXT PRIMARY KEY,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS oauth_tokens (
  provider TEXT PRIMARY KEY,
  key_version INT NOT NULL DEFAULT 1,
  iv TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Webhook dedup tables
CREATE TABLE IF NOT EXISTS telegram_updates (
  update_id BIGINT PRIMARY KEY,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gmail_imports (
  message_id TEXT PRIMARY KEY,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
