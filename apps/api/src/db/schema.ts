import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Single-row monotonic sequence counter locked via `SELECT last_seq FROM sync_meta WHERE id = 1 FOR UPDATE`.
 * Eliminates Postgres BIGSERIAL commit-order gaps.
 */
export const syncMeta = pgTable('sync_meta', {
  id: smallint('id').primaryKey().default(1),
  lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
  gcWatermark: bigint('gc_watermark', { mode: 'number' }).notNull().default(0),
});

export const appliedOps = pgTable('applied_ops', {
  opId: uuid('op_id').primaryKey(),
  entityId: uuid('entity_id').notNull(),
  result: text('result').notNull(),
  seq: bigint('seq', { mode: 'number' }).notNull().default(0),
  conflictItemId: uuid('conflict_item_id'),
  appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
});

export const syncChanges = pgTable(
  'sync_changes',
  {
    seq: bigint('seq', { mode: 'number' }).primaryKey(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    op: text('op').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_sync_changes_seq').on(table.seq)]
);

export const projects = pgTable('projects', {
  id: uuid('id').primaryKey(),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  domain: text('domain').notNull(),
  repoUrl: text('repo_url'),
  liveUrl: text('live_url'),
  tjstatsSlug: text('tjstats_slug'),
  localPath: text('local_path'),
  status: text('status').notNull().default('active'),
});

export const items = pgTable('items', {
  id: uuid('id').primaryKey(),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  bucket: text('bucket').notNull(),
  kind: text('kind').notNull(),
  status: text('status').notNull(),
  title: text('title').notNull(),
  bodyMd: text('body_md').notNull().default(''),
  projectId: uuid('project_id'),
  subjectCode: text('subject_code'),
  priority: integer('priority').notNull().default(2),
  startAt: text('start_at'),
  dueAt: text('due_at'),
  isMilestone: boolean('is_milestone').notNull().default(false),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  sourceRef: jsonb('source_ref').$type<Record<string, unknown> | null>(),
  conflictDetails: jsonb('conflict_details').$type<Record<string, unknown> | null>(),
});

export const notes = pgTable('notes', {
  id: uuid('id').primaryKey(),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  title: text('title').notNull(),
  folder: text('folder').notNull().default('General'),
  bodyMd: text('body_md').notNull().default(''),
  linkedItemId: uuid('linked_item_id'),
  linkedProjectId: uuid('linked_project_id'),
  triageHash: text('triage_hash'),
});

export const captures = pgTable('captures', {
  id: uuid('id').primaryKey(),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  channel: text('channel').notNull(),
  rawText: text('raw_text'),
  userPrompt: text('user_prompt'),
  sourceUrl: text('source_url'),
  attachmentIds: jsonb('attachment_ids').$type<string[]>().notNull().default([]),
  triageState: text('triage_state').notNull().default('inbox'),
  externalId: text('external_id'),
});

export const attachments = pgTable('attachments', {
  id: uuid('id').primaryKey(),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  itemId: uuid('item_id'),
  noteId: uuid('note_id'),
  driveFileId: text('drive_file_id'),
  driveFolder: text('drive_folder').notNull().default('Triage/Inbox'),
  filename: text('filename').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull().default(0),
  driveModifiedTime: text('drive_modified_time'),
  uploadState: text('upload_state').notNull().default('pending'),
});

export const aiProposals = pgTable('ai_proposals', {
  id: uuid('id').primaryKey(),
  captureId: uuid('capture_id'),
  itemId: uuid('item_id'),
  status: text('status').notNull().default('proposed'),
  model: text('model').notNull(),
  outboundPreview: text('outbound_preview').notNull(),
  planJson: jsonb('plan_json').$type<Record<string, unknown>>().notNull(),
  undoSnapshotJson: jsonb('undo_snapshot_json').$type<Record<string, unknown> | null>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  executedAt: timestamp('executed_at', { withTimezone: true }),
  undoneAt: timestamp('undone_at', { withTimezone: true }),
});

export const devices = pgTable('devices', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
});

// Server-only auth tables (never synced to clients)
export const passkeys = pgTable('passkeys', {
  credentialId: text('credential_id').primaryKey(),
  publicKey: text('public_key').notNull(),
  counter: bigint('counter', { mode: 'number' }).notNull().default(0),
  transports: jsonb('transports').$type<string[]>().notNull().default([]),
  deviceType: text('device_type').notNull().default('singleDevice'),
  backedUp: boolean('backed_up').notNull().default(false),
  label: text('label').notNull().default('Primary passkey'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  deviceLabel: text('device_label').notNull().default('Unknown device'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
});

export const recoveryCodes = pgTable('recovery_codes', {
  codeHash: text('code_hash').primaryKey(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const oauthTokens = pgTable('oauth_tokens', {
  provider: text('provider').primaryKey(),
  keyVersion: integer('key_version').notNull().default(1),
  iv: text('iv').notNull(),
  ciphertext: text('ciphertext').notNull(),
  authTag: text('auth_tag').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Webhook idempotency tables
export const telegramUpdates = pgTable('telegram_updates', {
  updateId: bigint('update_id', { mode: 'number' }).primaryKey(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
});

export const gmailImports = pgTable('gmail_imports', {
  messageId: text('message_id').primaryKey(),
  importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
});
