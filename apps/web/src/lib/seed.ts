import type { Item, Note, Project } from '@triage/shared';
import { db } from '../db/dexie.ts';

const NOW = '2026-12-28T16:30:00.000Z';

export const SEED_PROJECTS: Project[] = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    slug: 'campusiq',
    name: 'CampusIQ',
    domain: 'college',
    repoUrl: 'https://github.com/TanmayJain-dev/CampusIQ',
    liveUrl: 'https://campusiq-ggsipu.vercel.app',
    tjstatsSlug: 'campusiq',
    localPath: '~/dev/CampusIQ',
    status: 'active',
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    slug: 'brinelock',
    name: 'BrineLock',
    domain: 'engineering',
    repoUrl: 'https://github.com/TanmayJain-dev/BrineLock',
    liveUrl: 'https://brinelock.vercel.app',
    tjstatsSlug: 'brinelock',
    localPath: '~/dev/BrineLock',
    status: 'active',
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    slug: 'aegis-command',
    name: 'Aegis_Command',
    domain: 'engineering',
    repoUrl: 'https://github.com/TanmayJain-dev/Aegis-Command',
    liveUrl: 'https://aegis-command-ui.vercel.app',
    tjstatsSlug: 'aegis-command',
    localPath: '~/dev/Aegis_Command',
    status: 'active',
  },
  {
    id: '10000000-0000-4000-8000-000000000004',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    slug: 'equiwatch',
    name: 'EquiWatch',
    domain: 'engineering',
    repoUrl: 'https://github.com/TanmayJain-dev/EquiWatch',
    liveUrl: 'https://equiwatch.vercel.app',
    tjstatsSlug: 'equiwatch',
    localPath: '~/dev/EquiWatch',
    status: 'active',
  },
  {
    id: '10000000-0000-4000-8000-000000000005',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    slug: 'topos-ai',
    name: 'Topos_AI',
    domain: 'engineering',
    repoUrl: 'https://github.com/TanmayJain-dev/Topos_AI',
    liveUrl: 'https://topos-ai.vercel.app',
    tjstatsSlug: 'topos-ai',
    localPath: '~/dev/Topos_AI',
    status: 'active',
  },
  {
    id: '10000000-0000-4000-8000-000000000006',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    slug: 'koshpramaan',
    name: 'KoshPramaan',
    domain: 'engineering',
    repoUrl: 'https://github.com/TanmayJain-dev/KoshPramaan',
    liveUrl: 'https://koshpramaan.vercel.app',
    tjstatsSlug: 'koshpramaan',
    localPath: '~/dev/KoshPramaan',
    status: 'active',
  },
  {
    id: '10000000-0000-4000-8000-000000000007',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    slug: 'tjstats',
    name: 'TJStats',
    domain: 'engineering',
    repoUrl: 'https://github.com/TanmayJain-dev/TJStats',
    liveUrl: 'https://tjstats.vercel.app',
    tjstatsSlug: 'tjstats',
    localPath: '~/dev/TJStats',
    status: 'shipped',
  },
  {
    id: '10000000-0000-4000-8000-000000000008',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    slug: 'calcmethods',
    name: 'CalcMethods',
    domain: 'college',
    repoUrl: 'https://github.com/TanmayJain-dev/calcmethods',
    liveUrl: 'https://calcmethods.vercel.app',
    tjstatsSlug: 'calcmethods',
    localPath: '~/dev/calcmethods',
    status: 'shipped',
  },
  {
    id: '10000000-0000-4000-8000-000000000009',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    slug: 'portfolio',
    name: 'Portfolio',
    domain: 'career',
    repoUrl: 'https://github.com/TanmayJain-dev/tanmay-portfolio',
    liveUrl: 'https://tanmayjain.vercel.app',
    tjstatsSlug: 'portfolio',
    localPath: '~/dev/tanmay-portfolio',
    status: 'shipped',
  },
];

export const SEED_NOTES: Note[] = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    title: 'Discrete Math — Unit 3 Plan',
    folder: 'Academics',
    bodyMd:
      'Notice updated on Dec 28 moved Unit 3 graph theory from the mid-term paper into the Jan 6 quiz slot.\n\nFocus practice strictly on:\n- Planar graphs and Euler formula\n- Euler paths vs Hamiltonian cycles\n- Shortest-path proofs before Jan 4 assignment PDF submission\n\nRoom allocation changed to Block 4, Room 402 (was Room 311).',
    linkedItemId: '20000000-0000-4000-8000-000000000001',
    linkedProjectId: '10000000-0000-4000-8000-000000000001',
    triageHash: null,
  },
  {
    id: '30000000-0000-4000-8000-000000000002',
    version: 2,
    updatedAt: NOW,
    deletedAt: null,
    title: 'BrineLock architecture note',
    folder: 'Projects',
    bodyMd:
      'Deterministic PCRE formal verifier sits ahead of tool execution. Zero LLM calls on the hot deny path; audit trail writes append-only JSONL.',
    linkedItemId: '20000000-0000-4000-8000-000000000002',
    linkedProjectId: '10000000-0000-4000-8000-000000000002',
    triageHash: null,
  },
  {
    id: '30000000-0000-4000-8000-000000000003',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    title: '100xDevs Week 7 State Notes',
    folder: 'Academics',
    bodyMd:
      'Complete React state and Context/Recoil assignment with zero-AI cold drill before checking reference diff.',
    linkedItemId: '20000000-0000-4000-8000-000000000003',
    linkedProjectId: null,
    triageHash: null,
  },
];

export const SEED_ITEMS: Item[] = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    bucket: 'academic',
    kind: 'circular',
    status: 'inbox',
    title: 'MAIT Sem 4 Mid-Term Datesheet PDF',
    bodyMd:
      'Fetched from CampusIQ monitor. Diff detected against Oct 2026 version: Discrete Mathematics shifted by 48 hours and Room 402 replaced Room 311.',
    projectId: '10000000-0000-4000-8000-000000000001',
    subjectCode: 'CIC-209',
    priority: 3,
    startAt: '2026-12-26T09:00:00+05:30',
    dueAt: '2027-01-04T23:59:00+05:30',
    isMilestone: true,
    tags: ['sample', 'mait', 'datesheet'],
    sourceRef: { sample: true, drivePath: 'Triage/Academics/MAIT-Sem4-Datesheet.pdf' },
    conflictDetails: null,
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    bucket: 'project',
    kind: 'conflict_review',
    status: 'inbox',
    title: 'BrineLock architecture note edit-vs-delete',
    bodyMd:
      'Delta-sync caught an edit-vs-delete conflict instead of silently discarding your offline laptop patch. Choose Keep server, Apply mine, or Keep both.',
    projectId: '10000000-0000-4000-8000-000000000002',
    subjectCode: null,
    priority: 3,
    startAt: '2026-12-28T15:18:00+05:30',
    dueAt: '2026-12-29T20:00:00+05:30',
    isMilestone: false,
    tags: ['sample', 'sync-conflict'],
    sourceRef: { sample: true, device: 'linux-i3' },
    conflictDetails: {
      entityType: 'note',
      entityId: '30000000-0000-4000-8000-000000000002',
      reason: 'edit_vs_delete',
      serverVersion: 2,
      serverSnapshot: {
        title: 'BrineLock architecture note',
        bodyMd:
          'Deterministic PCRE formal verifier sits ahead of tool execution. Zero LLM calls on the hot deny path.',
      },
      localPatch: {
        bodyMd:
          'Deterministic PCRE formal verifier sits ahead of tool execution. Added offline laptop latency benchmark notes (p99 < 1.4ms on i3-3217U).',
      },
      baseVersion: 1,
    },
  },
  {
    id: '20000000-0000-4000-8000-000000000003',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    bucket: 'academic',
    kind: 'deadline',
    status: 'in_progress',
    title: '100xDevs Week 7 cohort review',
    bodyMd:
      'Complete React state assignment and push notes. Pair with zero-AI drill before checking reference diff.',
    projectId: null,
    subjectCode: 'WEB-07',
    priority: 2,
    startAt: '2026-12-28T10:00:00+05:30',
    dueAt: '2026-12-30T23:59:00+05:30',
    isMilestone: false,
    tags: ['sample', '100xdevs'],
    sourceRef: { sample: true },
    conflictDetails: null,
  },
  {
    id: '20000000-0000-4000-8000-000000000004',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    bucket: 'project',
    kind: 'task',
    status: 'todo',
    title: 'CampusIQ circular webhook contract',
    bodyMd:
      'Connect existing CampusIQ GGSIPU scraper output directly into Triage Universal Inbox without rebuilding the scraper.',
    projectId: '10000000-0000-4000-8000-000000000001',
    subjectCode: null,
    priority: 2,
    startAt: '2026-12-30T10:00:00+05:30',
    dueAt: '2027-01-02T22:00:00+05:30',
    isMilestone: false,
    tags: ['sample', 'campusiq'],
    sourceRef: { sample: true },
    conflictDetails: null,
  },
  {
    id: '20000000-0000-4000-8000-000000000005',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    bucket: 'career',
    kind: 'lead',
    status: 'waiting',
    title: 'GSoC mentor intro thread',
    bodyMd:
      'Waiting 6 days without reply. Draft follow-up ready via Gmail Web; Triage never sends email automatically.',
    projectId: '10000000-0000-4000-8000-000000000009',
    subjectCode: null,
    priority: 2,
    startAt: '2026-12-27T09:00:00+05:30',
    dueAt: '2026-12-29T18:00:00+05:30',
    isMilestone: false,
    tags: ['sample', 'gsoc', 'follow-up'],
    sourceRef: { sample: true },
    conflictDetails: null,
  },
  {
    id: '20000000-0000-4000-8000-000000000006',
    version: 1,
    updatedAt: NOW,
    deletedAt: null,
    bucket: 'career',
    kind: 'milestone',
    status: 'todo',
    title: 'Aegis Command interview defense drill',
    bodyMd:
      'Zero-AI walkthrough covering FastAPI pipeline, state model trade-offs, DB failure modes, and latency bounds.',
    projectId: '10000000-0000-4000-8000-000000000003',
    subjectCode: null,
    priority: 2,
    startAt: '2027-01-02T14:00:00+05:30',
    dueAt: '2027-01-05T19:00:00+05:30',
    isMilestone: true,
    tags: ['sample', 'interview-prep'],
    sourceRef: { sample: true },
    conflictDetails: null,
  },
];

export async function seedDemoDataIfEmpty(): Promise<boolean> {
  const alreadySeeded = await db.meta.get('sampleDataSeeded');
  const existingCount = await db.items.count();
  if (alreadySeeded || existingCount > 0) return false;

  await db.transaction('rw', [db.projects, db.notes, db.items, db.meta], async () => {
    await db.projects.bulkPut(SEED_PROJECTS);
    await db.notes.bulkPut(SEED_NOTES);
    await db.items.bulkPut(SEED_ITEMS);
    await db.meta.put({ key: 'sampleDataSeeded', value: 'true' });
    await db.meta.put({ key: 'lastSeq', value: '0' });
  });
  return true;
}

export async function loadSampleData(): Promise<number> {
  await db.transaction('rw', [db.projects, db.notes, db.items, db.meta], async () => {
    await db.projects.bulkPut(SEED_PROJECTS);
    await db.notes.bulkPut(SEED_NOTES);
    await db.items.bulkPut(SEED_ITEMS);
    await db.meta.put({ key: 'sampleDataSeeded', value: 'true' });
    const existingSeq = await db.meta.get('lastSeq');
    if (!existingSeq) {
      await db.meta.put({ key: 'lastSeq', value: '0' });
    }
  });
  return SEED_ITEMS.length + SEED_NOTES.length + SEED_PROJECTS.length;
}

export async function clearSampleData(): Promise<number> {
  const sampleItemIds = SEED_ITEMS.map((i) => i.id);
  const sampleNoteIds = SEED_NOTES.map((n) => n.id);
  const sampleProjectIds = SEED_PROJECTS.map((p) => p.id);

  await db.transaction('rw', [db.items, db.notes, db.projects, db.meta], async () => {
    await db.items.bulkDelete(sampleItemIds);
    await db.notes.bulkDelete(sampleNoteIds);
    await db.projects.bulkDelete(sampleProjectIds);
    await db.meta.put({ key: 'sampleDataSeeded', value: 'cleared' });
  });

  return sampleItemIds.length + sampleNoteIds.length + sampleProjectIds.length;
}
