export const BUCKETS = [
  'academic',
  'project',
  'career',
  'notice',
  'stash',
  'personal',
] as const;
export type Bucket = (typeof BUCKETS)[number];

export const ITEM_KINDS = [
  'task',
  'milestone',
  'deadline',
  'lead',
  'circular',
  'reference',
  'conflict_review',
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const ITEM_STATUSES = [
  'inbox',
  'backlog',
  'todo',
  'in_progress',
  'waiting',
  'done',
  'archived',
] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const ENTITY_TYPES = [
  'item',
  'project',
  'note',
  'capture',
  'attachment',
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export const CAPTURE_CHANNELS = [
  'web_drop',
  'pwa_share',
  'telegram',
  'gmail',
  'paste',
  'manual',
] as const;
export type CaptureChannel = (typeof CAPTURE_CHANNELS)[number];

export const DRIVE_FOLDERS = [
  'Triage/Academics',
  'Triage/Career',
  'Triage/Projects',
  'Triage/Inbox',
] as const;
export type DriveFolder = (typeof DRIVE_FOLDERS)[number];
