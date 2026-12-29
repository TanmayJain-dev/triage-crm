import { z } from 'zod';
import {
  BUCKETS,
  CAPTURE_CHANNELS,
  DRIVE_FOLDERS,
  ITEM_KINDS,
  ITEM_STATUSES,
} from './constants.ts';
import { safeExternalUrl } from './security.ts';

export const BucketSchema = z.enum(BUCKETS);
export const ItemKindSchema = z.enum(ITEM_KINDS);
export const ItemStatusSchema = z.enum(ITEM_STATUSES);
export const CaptureChannelSchema = z.enum(CAPTURE_CHANNELS);
export const DriveFolderSchema = z.enum(DRIVE_FOLDERS);

export const IsoDateTimeSchema = z.string().datetime({ offset: true });
export const UuidSchema = z.string().uuid();

export const SafeHttpUrlSchema = z
  .string()
  .max(2000)
  .refine((val) => safeExternalUrl(val) !== null, {
    message: 'URL must use http:// or https://',
  });

export const BaseSyncMetaSchema = z.object({
  id: UuidSchema,
  version: z.number().int().min(1),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

export const ConflictDetailsSchema = z.object({
  entityType: z.enum(['item', 'project', 'note', 'capture', 'attachment']),
  entityId: UuidSchema,
  reason: z.enum(['version_mismatch', 'edit_vs_delete']),
  serverVersion: z.number().int().min(1),
  serverSnapshot: z.record(z.unknown()).nullable(),
  localPatch: z.record(z.unknown()),
  baseVersion: z.number().int().min(0),
});
export type ConflictDetails = z.infer<typeof ConflictDetailsSchema>;

export const ItemSchema = BaseSyncMetaSchema.extend({
  bucket: BucketSchema,
  kind: ItemKindSchema,
  status: ItemStatusSchema,
  title: z.string().min(1).max(200),
  bodyMd: z.string().max(100_000).default(''),
  projectId: UuidSchema.nullable().default(null),
  subjectCode: z.string().max(32).nullable().default(null),
  priority: z.number().int().min(0).max(3).default(2),
  startAt: z.string().nullable().default(null),
  dueAt: z.string().nullable().default(null),
  isMilestone: z.boolean().default(false),
  tags: z.array(z.string().max(40)).max(12).default([]),
  sourceRef: z.record(z.unknown()).nullable().default(null),
  conflictDetails: ConflictDetailsSchema.nullable().default(null),
});
export type Item = z.infer<typeof ItemSchema>;

export const ItemPatchSchema = ItemSchema.omit({
  id: true,
  version: true,
  updatedAt: true,
  deletedAt: true,
}).partial();

export const ProjectSchema = BaseSyncMetaSchema.extend({
  slug: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  domain: z.enum(['college', 'engineering', 'career', 'freelance', 'personal']),
  repoUrl: SafeHttpUrlSchema.nullable().default(null),
  liveUrl: SafeHttpUrlSchema.nullable().default(null),
  tjstatsSlug: z.string().max(64).nullable().default(null),
  localPath: z.string().max(260).nullable().default(null),
  status: z.enum(['active', 'paused', 'shipped', 'archived']).default('active'),
});
export type Project = z.infer<typeof ProjectSchema>;

export const NoteSchema = BaseSyncMetaSchema.extend({
  title: z.string().min(1).max(160),
  folder: z.string().min(1).max(64).default('General'),
  bodyMd: z.string().max(250_000).default(''),
  linkedItemId: UuidSchema.nullable().default(null),
  linkedProjectId: UuidSchema.nullable().default(null),
  triageHash: z.string().max(64).nullable().default(null),
});
export type Note = z.infer<typeof NoteSchema>;

export const CaptureSchema = BaseSyncMetaSchema.extend({
  channel: CaptureChannelSchema,
  rawText: z.string().max(50_000).nullable().default(null),
  userPrompt: z.string().max(1000).nullable().default(null),
  sourceUrl: SafeHttpUrlSchema.nullable().default(null),
  attachmentIds: z.array(UuidSchema).max(10).default([]),
  triageState: z
    .enum(['inbox', 'reviewed', 'ai_proposed', 'approved', 'dismissed'])
    .default('inbox'),
  externalId: z.string().max(200).nullable().default(null),
});
export type Capture = z.infer<typeof CaptureSchema>;

export const AttachmentSchema = BaseSyncMetaSchema.extend({
  itemId: UuidSchema.nullable().default(null),
  noteId: UuidSchema.nullable().default(null),
  driveFileId: z.string().max(200).nullable().default(null),
  driveFolder: DriveFolderSchema.default('Triage/Inbox'),
  filename: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().min(0),
  driveModifiedTime: z.string().nullable().default(null),
  uploadState: z.enum(['pending', 'synced', 'error']).default('pending'),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

export const ToolOperationSchema = z.discriminatedUnion('tool', [
  z.object({
    tool: z.literal('create_item'),
    bucket: BucketSchema,
    kind: ItemKindSchema.exclude(['conflict_review']),
    title: z.string().min(1).max(160),
    bodyMd: z.string().max(20_000).default(''),
    projectId: UuidSchema.optional(),
    subjectCode: z.string().max(32).optional(),
    startAt: z.string().optional(),
    dueAt: z.string().optional(),
    isMilestone: z.boolean().default(false),
    priority: z.number().int().min(0).max(3).default(2),
    tags: z.array(z.string().max(40)).max(8).default([]),
    reason: z.string().max(240),
  }),
  z.object({
    tool: z.literal('update_item'),
    itemId: UuidSchema,
    patch: ItemPatchSchema,
    reason: z.string().max(240),
  }),
  z.object({
    tool: z.literal('create_note'),
    title: z.string().min(1).max(140),
    folder: z.string().min(1).max(60),
    bodyMd: z.string().max(50_000),
    linkedProjectId: UuidSchema.optional(),
    reason: z.string().max(240),
  }),
  z.object({
    tool: z.literal('queue_gcal_event'),
    title: z.string().min(1).max(120),
    startAt: z.string(),
    endAt: z.string(),
    description: z.string().max(2000).default(''),
    // Hard prompt-injection guardrail: AI can never invite external attendees
    attendees: z.array(z.never()).max(0).default([]),
    reason: z.string().max(240),
  }),
  z.object({
    tool: z.literal('ask_clarification'),
    question: z.string().min(1).max(240),
    options: z.array(z.string().max(60)).min(2).max(4),
  }),
]);
export type ToolOperation = z.infer<typeof ToolOperationSchema>;

export const ProposalPlanSchema = z.object({
  summary: z.string().min(1).max(280),
  confidence: z.number().min(0).max(1),
  operations: z.array(ToolOperationSchema).min(1).max(8),
});
export type ProposalPlan = z.infer<typeof ProposalPlanSchema>;
