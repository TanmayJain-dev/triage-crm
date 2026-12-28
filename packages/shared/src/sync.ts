import { z } from 'zod';
import { ENTITY_TYPES } from './constants.ts';
import { UuidSchema } from './schemas.ts';

export const EntityTypeSchema = z.enum(ENTITY_TYPES);

/**
 * Outbox operation written with IndexedDB `durability: 'strict'`.
 * baseVersion = 0 means create (insert); baseVersion >= 1 means conditional update/delete.
 */
export const SyncOpSchema = z.object({
  opId: UuidSchema,
  entityType: EntityTypeSchema,
  entityId: UuidSchema,
  action: z.enum(['upsert', 'delete']),
  baseVersion: z.number().int().min(0),
  patch: z.record(z.unknown()),
  createdAt: z.string(),
});
export type SyncOp = z.infer<typeof SyncOpSchema>;

export const SyncPushRequestSchema = z.object({
  deviceId: z.string().min(1).max(80),
  ops: z.array(SyncOpSchema).min(1).max(100),
});
export type SyncPushRequest = z.infer<typeof SyncPushRequestSchema>;

export const SyncOpResultSchema = z.object({
  opId: UuidSchema,
  status: z.enum(['applied', 'duplicate', 'conflict', 'rejected']),
  newVersion: z.number().int().min(1).optional(),
  seq: z.number().int().min(0).optional(),
  conflictItemId: UuidSchema.optional(),
  error: z.string().optional(),
});
export type SyncOpResult = z.infer<typeof SyncOpResultSchema>;

export const SyncPushResponseSchema = z.object({
  results: z.array(SyncOpResultSchema),
  highWaterSeq: z.number().int().min(0),
  serverTime: z.string(),
});
export type SyncPushResponse = z.infer<typeof SyncPushResponseSchema>;

export const SyncChangeRecordSchema = z.object({
  seq: z.number().int().min(1),
  entityType: EntityTypeSchema,
  entityId: UuidSchema,
  op: z.enum(['upsert', 'delete']),
  payload: z.record(z.unknown()),
  createdAt: z.string(),
});
export type SyncChangeRecord = z.infer<typeof SyncChangeRecordSchema>;

export const SyncPullResponseSchema = z.object({
  changes: z.array(SyncChangeRecordSchema),
  nextCursor: z.number().int().min(0),
  highWaterSeq: z.number().int().min(0),
  hasMore: z.boolean(),
});
export type SyncPullResponse = z.infer<typeof SyncPullResponseSchema>;
