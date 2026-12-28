import type { Client } from 'pg';
import { ENTITY_TYPES } from '@triage/shared';
import type { EntityType, SyncChangeRecord } from '@triage/shared';
import type {
  AppliedOpRecord,
  StoredEntity,
  SyncMetaState,
  SyncStore,
  SyncTxContext,
} from './store.ts';

const TABLE_FOR_ENTITY: Record<EntityType, string> = {
  item: 'items',
  project: 'projects',
  note: 'notes',
  capture: 'captures',
  attachment: 'attachments',
};

function rowToStoredEntity(entityType: EntityType, row: Record<string, unknown>): StoredEntity {
  const id = String(row['id']);
  const version = Number(row['version'] ?? 1);
  const updatedAt =
    row['updated_at'] instanceof Date
      ? row['updated_at'].toISOString()
      : String(row['updated_at'] ?? new Date().toISOString());
  const deletedAt =
    row['deleted_at'] == null
      ? null
      : row['deleted_at'] instanceof Date
        ? row['deleted_at'].toISOString()
        : String(row['deleted_at']);

  const data: Record<string, unknown> = { id, version, updatedAt, deletedAt };

  if (entityType === 'item') {
    data['bucket'] = row['bucket'];
    data['kind'] = row['kind'];
    data['status'] = row['status'];
    data['title'] = row['title'];
    data['bodyMd'] = row['body_md'] ?? '';
    data['projectId'] = row['project_id'] ?? null;
    data['subjectCode'] = row['subject_code'] ?? null;
    data['priority'] = Number(row['priority'] ?? 2);
    data['startAt'] = row['start_at'] ?? null;
    data['dueAt'] = row['due_at'] ?? null;
    data['isMilestone'] = Boolean(row['is_milestone']);
    data['tags'] = Array.isArray(row['tags']) ? row['tags'] : [];
    data['sourceRef'] = row['source_ref'] ?? null;
    data['conflictDetails'] = row['conflict_details'] ?? null;
  } else if (entityType === 'project') {
    data['slug'] = row['slug'];
    data['name'] = row['name'];
    data['domain'] = row['domain'];
    data['repoUrl'] = row['repo_url'] ?? null;
    data['liveUrl'] = row['live_url'] ?? null;
    data['tjstatsSlug'] = row['tjstats_slug'] ?? null;
    data['localPath'] = row['local_path'] ?? null;
    data['status'] = row['status'] ?? 'active';
  } else if (entityType === 'note') {
    data['title'] = row['title'];
    data['folder'] = row['folder'] ?? 'General';
    data['bodyMd'] = row['body_md'] ?? '';
    data['linkedItemId'] = row['linked_item_id'] ?? null;
    data['linkedProjectId'] = row['linked_project_id'] ?? null;
    data['triageHash'] = row['triage_hash'] ?? null;
  } else if (entityType === 'capture') {
    data['channel'] = row['channel'];
    data['rawText'] = row['raw_text'] ?? null;
    data['userPrompt'] = row['user_prompt'] ?? null;
    data['sourceUrl'] = row['source_url'] ?? null;
    data['attachmentIds'] = Array.isArray(row['attachment_ids']) ? row['attachment_ids'] : [];
    data['triageState'] = row['triage_state'] ?? 'inbox';
    data['externalId'] = row['external_id'] ?? null;
  } else if (entityType === 'attachment') {
    data['itemId'] = row['item_id'] ?? null;
    data['noteId'] = row['note_id'] ?? null;
    data['driveFileId'] = row['drive_file_id'] ?? null;
    data['driveFolder'] = row['drive_folder'] ?? 'Triage/Inbox';
    data['filename'] = row['filename'];
    data['mimeType'] = row['mime_type'];
    data['sizeBytes'] = Number(row['size_bytes'] ?? 0);
    data['driveModifiedTime'] = row['drive_modified_time'] ?? null;
    data['uploadState'] = row['upload_state'] ?? 'pending';
  }

  return { id, entityType, version, updatedAt, deletedAt, data };
}

/**
 * Transactional Postgres SyncStore over a per-request `pg.Client`.
 * Enforces:
 *   BEGIN -> SELECT last_seq FROM sync_meta WHERE id = 1 FOR UPDATE
 *   -> applied_ops dedup -> conditional UPDATE ... WHERE id = $1 AND version = $2
 *   -> append sync_changes -> COMMIT
 */
export class PostgresSyncStore implements SyncStore {
  constructor(private readonly client: Client) {}

  async getSyncMeta(): Promise<SyncMetaState> {
    const res = await this.client.query<{ last_seq: string; gc_watermark: string }>(
      'SELECT last_seq, gc_watermark FROM sync_meta WHERE id = 1'
    );
    const row = res.rows[0];
    return {
      lastSeq: row ? Number(row.last_seq) : 0,
      gcWatermark: row ? Number(row.gc_watermark) : 0,
    };
  }

  async getEntity(entityType: EntityType, entityId: string): Promise<StoredEntity | null> {
    const table = TABLE_FOR_ENTITY[entityType];
    const res = await this.client.query<Record<string, unknown>>(
      `SELECT * FROM ${table} WHERE id = $1`,
      [entityId]
    );
    const row = res.rows[0];
    return row ? rowToStoredEntity(entityType, row) : null;
  }

  async listAllEntities(): Promise<Record<EntityType, StoredEntity[]>> {
    const out = {} as Record<EntityType, StoredEntity[]>;
    for (const type of ENTITY_TYPES) {
      const table = TABLE_FOR_ENTITY[type];
      const res = await this.client.query<Record<string, unknown>>(
        `SELECT * FROM ${table} WHERE deleted_at IS NULL ORDER BY updated_at DESC`
      );
      out[type] = res.rows.map((r) => rowToStoredEntity(type, r));
    }
    return out;
  }

  async getChanges(
    sinceSeq: number,
    highWaterSeq: number,
    limit: number
  ): Promise<SyncChangeRecord[]> {
    const res = await this.client.query<{
      seq: string;
      entity_type: EntityType;
      entity_id: string;
      op: 'upsert' | 'delete';
      payload: Record<string, unknown>;
      created_at: Date | string;
    }>(
      `SELECT seq, entity_type, entity_id, op, payload, created_at
       FROM sync_changes
       WHERE seq > $1 AND seq <= $2
       ORDER BY seq ASC
       LIMIT $3`,
      [sinceSeq, highWaterSeq, limit]
    );
    return res.rows.map((r) => ({
      seq: Number(r.seq),
      entityType: r.entity_type,
      entityId: r.entity_id,
      op: r.op,
      payload: r.payload,
      createdAt:
        r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    }));
  }

  async recordDeviceSync(deviceId: string, lastSeq: number): Promise<void> {
    await this.client.query(
      `INSERT INTO devices (id, label, last_seq, last_seen_at)
       VALUES ($1, $1, $2, now())
       ON CONFLICT (id) DO UPDATE SET last_seq = GREATEST(devices.last_seq, EXCLUDED.last_seq), last_seen_at = now()`,
      [deviceId, lastSeq]
    );
  }

  async withSyncTx<T>(fn: (tx: SyncTxContext) => Promise<T>): Promise<T> {
    await this.client.query('BEGIN');
    try {
      // Ensure singleton sync_meta row exists and lock it FOR UPDATE
      await this.client.query(
        'INSERT INTO sync_meta (id, last_seq, gc_watermark) VALUES (1, 0, 0) ON CONFLICT (id) DO NOTHING'
      );
      const metaRes = await this.client.query<{ last_seq: string }>(
        'SELECT last_seq FROM sync_meta WHERE id = 1 FOR UPDATE'
      );
      let currentSeq = Number(metaRes.rows[0]?.last_seq ?? 0);

      const tx: SyncTxContext = {
        getAppliedOp: async (opId) => {
          const res = await this.client.query<{
            op_id: string;
            entity_id: string;
            result: 'applied' | 'conflict' | 'rejected';
            seq: string;
            conflict_item_id: string | null;
          }>(
            'SELECT op_id, entity_id, result, seq, conflict_item_id FROM applied_ops WHERE op_id = $1',
            [opId]
          );
          const row = res.rows[0];
          if (!row) return null;
          return {
            opId: row.op_id,
            entityId: row.entity_id,
            result: row.result,
            seq: Number(row.seq),
            conflictItemId: row.conflict_item_id ?? undefined,
          };
        },

        recordAppliedOp: async (record: AppliedOpRecord) => {
          await this.client.query(
            `INSERT INTO applied_ops (op_id, entity_id, result, seq, conflict_item_id, applied_at)
             VALUES ($1, $2, $3, $4, $5, now())
             ON CONFLICT (op_id) DO NOTHING`,
            [
              record.opId,
              record.entityId,
              record.result,
              record.seq,
              record.conflictItemId ?? null,
            ]
          );
        },

        getEntity: async (entityType, entityId) => this.getEntity(entityType, entityId),

        insertEntity: async (entity) => {
          await this.execInsert(entity);
        },

        updateEntityConditional: async (entityType, entityId, expectedVersion, next) => {
          return this.execConditionalUpdate(entityType, entityId, expectedVersion, next);
        },

        nextSeq: async () => {
          currentSeq += 1;
          await this.client.query('UPDATE sync_meta SET last_seq = $1 WHERE id = 1', [
            currentSeq,
          ]);
          return currentSeq;
        },

        getCurrentSeq: async () => currentSeq,

        appendChange: async (change) => {
          await this.client.query(
            `INSERT INTO sync_changes (seq, entity_type, entity_id, op, payload, created_at)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
            [
              change.seq,
              change.entityType,
              change.entityId,
              change.op,
              JSON.stringify(change.payload),
              change.createdAt,
            ]
          );
        },
      };

      const result = await fn(tx);
      await this.client.query('COMMIT');
      return result;
    } catch (err) {
      await this.client.query('ROLLBACK').catch(() => {
        // ignore rollback error
      });
      throw err;
    }
  }

  private async execInsert(entity: StoredEntity): Promise<void> {
    const d = entity.data;
    if (entity.entityType === 'item') {
      await this.client.query(
        `INSERT INTO items (
          id, version, updated_at, deleted_at, bucket, kind, status, title, body_md,
          project_id, subject_code, priority, start_at, due_at, is_milestone,
          tags, source_ref, conflict_details
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9,
          $10, $11, $12, $13, $14, $15,
          $16::jsonb, $17::jsonb, $18::jsonb
        )`,
        [
          entity.id,
          entity.version,
          entity.updatedAt,
          entity.deletedAt,
          d['bucket'] ?? 'notice',
          d['kind'] ?? 'task',
          d['status'] ?? 'inbox',
          d['title'] ?? 'Untitled',
          d['bodyMd'] ?? '',
          d['projectId'] ?? null,
          d['subjectCode'] ?? null,
          Number(d['priority'] ?? 2),
          d['startAt'] ?? null,
          d['dueAt'] ?? null,
          Boolean(d['isMilestone']),
          JSON.stringify(d['tags'] ?? []),
          d['sourceRef'] ? JSON.stringify(d['sourceRef']) : null,
          d['conflictDetails'] ? JSON.stringify(d['conflictDetails']) : null,
        ]
      );
    } else if (entity.entityType === 'project') {
      await this.client.query(
        `INSERT INTO projects (
          id, version, updated_at, deleted_at, slug, name, domain,
          repo_url, live_url, tjstats_slug, local_path, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          entity.id,
          entity.version,
          entity.updatedAt,
          entity.deletedAt,
          d['slug'] ?? entity.id.slice(0, 8),
          d['name'] ?? 'Untitled project',
          d['domain'] ?? 'engineering',
          d['repoUrl'] ?? null,
          d['liveUrl'] ?? null,
          d['tjstatsSlug'] ?? null,
          d['localPath'] ?? null,
          d['status'] ?? 'active',
        ]
      );
    } else if (entity.entityType === 'note') {
      await this.client.query(
        `INSERT INTO notes (
          id, version, updated_at, deleted_at, title, folder, body_md,
          linked_item_id, linked_project_id, triage_hash
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          entity.id,
          entity.version,
          entity.updatedAt,
          entity.deletedAt,
          d['title'] ?? 'Untitled note',
          d['folder'] ?? 'General',
          d['bodyMd'] ?? '',
          d['linkedItemId'] ?? null,
          d['linkedProjectId'] ?? null,
          d['triageHash'] ?? null,
        ]
      );
    } else if (entity.entityType === 'capture') {
      await this.client.query(
        `INSERT INTO captures (
          id, version, updated_at, deleted_at, channel, raw_text, user_prompt,
          source_url, attachment_ids, triage_state, external_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)`,
        [
          entity.id,
          entity.version,
          entity.updatedAt,
          entity.deletedAt,
          d['channel'] ?? 'manual',
          d['rawText'] ?? null,
          d['userPrompt'] ?? null,
          d['sourceUrl'] ?? null,
          JSON.stringify(d['attachmentIds'] ?? []),
          d['triageState'] ?? 'inbox',
          d['externalId'] ?? null,
        ]
      );
    } else if (entity.entityType === 'attachment') {
      await this.client.query(
        `INSERT INTO attachments (
          id, version, updated_at, deleted_at, item_id, note_id, drive_file_id,
          drive_folder, filename, mime_type, size_bytes, drive_modified_time, upload_state
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          entity.id,
          entity.version,
          entity.updatedAt,
          entity.deletedAt,
          d['itemId'] ?? null,
          d['noteId'] ?? null,
          d['driveFileId'] ?? null,
          d['driveFolder'] ?? 'Triage/Inbox',
          d['filename'] ?? 'file.bin',
          d['mimeType'] ?? 'application/octet-stream',
          Number(d['sizeBytes'] ?? 0),
          d['driveModifiedTime'] ?? null,
          d['uploadState'] ?? 'pending',
        ]
      );
    }
  }

  private async execConditionalUpdate(
    entityType: EntityType,
    entityId: string,
    expectedVersion: number,
    next: StoredEntity
  ): Promise<boolean> {
    const d = next.data;
    if (entityType === 'item') {
      const res = await this.client.query(
        `UPDATE items SET
          version = $3, updated_at = $4, deleted_at = $5,
          bucket = $6, kind = $7, status = $8, title = $9, body_md = $10,
          project_id = $11, subject_code = $12, priority = $13, start_at = $14,
          due_at = $15, is_milestone = $16, tags = $17::jsonb,
          source_ref = $18::jsonb, conflict_details = $19::jsonb
         WHERE id = $1 AND version = $2`,
        [
          entityId,
          expectedVersion,
          next.version,
          next.updatedAt,
          next.deletedAt,
          d['bucket'] ?? 'notice',
          d['kind'] ?? 'task',
          d['status'] ?? 'inbox',
          d['title'] ?? 'Untitled',
          d['bodyMd'] ?? '',
          d['projectId'] ?? null,
          d['subjectCode'] ?? null,
          Number(d['priority'] ?? 2),
          d['startAt'] ?? null,
          d['dueAt'] ?? null,
          Boolean(d['isMilestone']),
          JSON.stringify(d['tags'] ?? []),
          d['sourceRef'] ? JSON.stringify(d['sourceRef']) : null,
          d['conflictDetails'] ? JSON.stringify(d['conflictDetails']) : null,
        ]
      );
      return (res.rowCount ?? 0) === 1;
    }

    if (entityType === 'project') {
      const res = await this.client.query(
        `UPDATE projects SET
          version = $3, updated_at = $4, deleted_at = $5,
          slug = $6, name = $7, domain = $8, repo_url = $9,
          live_url = $10, tjstats_slug = $11, local_path = $12, status = $13
         WHERE id = $1 AND version = $2`,
        [
          entityId,
          expectedVersion,
          next.version,
          next.updatedAt,
          next.deletedAt,
          d['slug'] ?? entityId.slice(0, 8),
          d['name'] ?? 'Untitled project',
          d['domain'] ?? 'engineering',
          d['repoUrl'] ?? null,
          d['liveUrl'] ?? null,
          d['tjstatsSlug'] ?? null,
          d['localPath'] ?? null,
          d['status'] ?? 'active',
        ]
      );
      return (res.rowCount ?? 0) === 1;
    }

    if (entityType === 'note') {
      const res = await this.client.query(
        `UPDATE notes SET
          version = $3, updated_at = $4, deleted_at = $5,
          title = $6, folder = $7, body_md = $8, linked_item_id = $9,
          linked_project_id = $10, triage_hash = $11
         WHERE id = $1 AND version = $2`,
        [
          entityId,
          expectedVersion,
          next.version,
          next.updatedAt,
          next.deletedAt,
          d['title'] ?? 'Untitled note',
          d['folder'] ?? 'General',
          d['bodyMd'] ?? '',
          d['linkedItemId'] ?? null,
          d['linkedProjectId'] ?? null,
          d['triageHash'] ?? null,
        ]
      );
      return (res.rowCount ?? 0) === 1;
    }

    if (entityType === 'capture') {
      const res = await this.client.query(
        `UPDATE captures SET
          version = $3, updated_at = $4, deleted_at = $5,
          channel = $6, raw_text = $7, user_prompt = $8, source_url = $9,
          attachment_ids = $10::jsonb, triage_state = $11, external_id = $12
         WHERE id = $1 AND version = $2`,
        [
          entityId,
          expectedVersion,
          next.version,
          next.updatedAt,
          next.deletedAt,
          d['channel'] ?? 'manual',
          d['rawText'] ?? null,
          d['userPrompt'] ?? null,
          d['sourceUrl'] ?? null,
          JSON.stringify(d['attachmentIds'] ?? []),
          d['triageState'] ?? 'inbox',
          d['externalId'] ?? null,
        ]
      );
      return (res.rowCount ?? 0) === 1;
    }

    const res = await this.client.query(
      `UPDATE attachments SET
        version = $3, updated_at = $4, deleted_at = $5,
        item_id = $6, note_id = $7, drive_file_id = $8, drive_folder = $9,
        filename = $10, mime_type = $11, size_bytes = $12,
        drive_modified_time = $13, upload_state = $14
       WHERE id = $1 AND version = $2`,
      [
        entityId,
        expectedVersion,
        next.version,
        next.updatedAt,
        next.deletedAt,
        d['itemId'] ?? null,
        d['noteId'] ?? null,
        d['driveFileId'] ?? null,
        d['driveFolder'] ?? 'Triage/Inbox',
        d['filename'] ?? 'file.bin',
        d['mimeType'] ?? 'application/octet-stream',
        Number(d['sizeBytes'] ?? 0),
        d['driveModifiedTime'] ?? null,
        d['uploadState'] ?? 'pending',
      ]
    );
    return (res.rowCount ?? 0) === 1;
  }
}
