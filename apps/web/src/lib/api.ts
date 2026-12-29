import type {
  EntityType,
  ProposalPlan,
  SyncOp,
  SyncPullResponse,
  SyncPushResponse,
} from '@triage/shared';

export interface AuthStatus {
  mode: 'checking' | 'live' | 'demo' | 'offline';
  authenticated: boolean;
  registrationOpen: boolean;
  passwordLoginEnabled?: boolean;
  owner?: string;
  deviceLabel?: string;
}

export async function checkApiHealthAndAuth(): Promise<AuthStatus> {
  try {
    const healthRes = await fetch('/api/health', { credentials: 'include' });
    if (healthRes.status === 404) {
      return { mode: 'demo', authenticated: true, registrationOpen: false };
    }
    if (!healthRes.ok) {
      return { mode: 'offline', authenticated: false, registrationOpen: false };
    }
    const contentType = healthRes.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      return { mode: 'demo', authenticated: true, registrationOpen: false };
    }
    const health = (await healthRes.json()) as { dbBound?: boolean };
    if (!health.dbBound) {
      return { mode: 'demo', authenticated: true, registrationOpen: false };
    }

    const meRes = await fetch('/api/auth/me', { credentials: 'include' });
    if (meRes.ok) {
      const me = (await meRes.json()) as { owner?: string; deviceLabel?: string };
      return {
        mode: 'live',
        authenticated: true,
        registrationOpen: false,
        owner: me.owner,
        deviceLabel: me.deviceLabel,
      };
    }

    const errData = (await meRes.json().catch(() => ({}))) as {
      registrationOpen?: boolean;
      passwordLoginEnabled?: boolean;
    };
    return {
      mode: 'live',
      authenticated: false,
      registrationOpen: Boolean(errData.registrationOpen),
      passwordLoginEnabled: Boolean(errData.passwordLoginEnabled),
    };
  } catch {
    return { mode: 'offline', authenticated: false, registrationOpen: false };
  }
}

export async function apiRevokeAllSessions(): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/sessions/revoke-all', {
      method: 'POST',
      credentials: 'include',
    });
    return res.ok;
  } catch {
    return false;
  }
}

function parseRetryAfter(res: Response): number | undefined {
  const raw = res.headers.get('Retry-After');
  if (!raw) return undefined;
  const sec = Number(raw);
  return Number.isFinite(sec) && sec > 0 ? sec : undefined;
}

export async function apiPushOps(
  deviceId: string,
  ops: SyncOp[]
): Promise<{ status: number; data?: SyncPushResponse; retryAfterSeconds?: number }> {
  const res = await fetch('/api/sync/push', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId, ops }),
  });
  if (!res.ok) return { status: res.status, retryAfterSeconds: parseRetryAfter(res) };
  return { status: res.status, data: (await res.json()) as SyncPushResponse };
}

export async function apiPullChanges(
  sinceSeq: number,
  limit = 100,
  highWater?: number
): Promise<{ status: number; data?: SyncPullResponse; retryAfterSeconds?: number }> {
  const params = new URLSearchParams({
    since: String(sinceSeq),
    limit: String(limit),
  });
  if (highWater !== undefined) {
    params.set('highWater', String(highWater));
  }
  const res = await fetch(`/api/sync/pull?${params.toString()}`, {
    credentials: 'include',
  });
  if (!res.ok) return { status: res.status, retryAfterSeconds: parseRetryAfter(res) };
  return { status: res.status, data: (await res.json()) as SyncPullResponse };
}

export async function apiGetSnapshot(): Promise<{
  highWaterSeq: number;
  entities: Record<EntityType, Record<string, unknown>[]>;
} | null> {
  const res = await fetch('/api/sync/snapshot', { credentials: 'include' });
  if (!res.ok) return null;
  return (await res.json()) as {
    highWaterSeq: number;
    entities: Record<EntityType, Record<string, unknown>[]>;
  };
}

export async function apiResolveConflict(
  conflictItemId: string,
  resolution: 'keep_server' | 'apply_mine' | 'keep_both'
): Promise<{ ok: boolean; status: number; errorCode?: string }> {
  try {
    const res = await fetch(`/api/sync/conflicts/${encodeURIComponent(conflictItemId)}/resolve`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolution }),
    });
    if (res.ok) {
      return { ok: true, status: res.status };
    }
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, status: res.status, errorCode: body.error };
  } catch {
    return { ok: false, status: 0, errorCode: 'NETWORK_ERROR' };
  }
}

async function localSha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function buildLocalAiPreview(rawText: string, userPrompt: string) {
  const outboundPreview = [
    'SYSTEM: You are Triage, a strict single-user personal planner.',
    'Return valid JSON matching ProposalPlanSchema. Never invite attendees or delete data.',
    `USER PROMPT: ${userPrompt.trim()}`,
    '---',
    rawText.trim(),
  ].join('\n');
  return {
    outboundPreview,
    previewHash: await localSha256Hex(outboundPreview),
    externalProvider: 'local-demo-preview',
    privacyNotice:
      'Free hosted models may log or review prompts. Only confirm for public circulars or redacted text.',
  };
}

export async function apiPreviewAi(
  rawText: string,
  userPrompt: string,
  mode: 'live' | 'demo' | 'offline' = 'live'
): Promise<{
  outboundPreview: string;
  previewHash: string;
  externalProvider: string;
  privacyNotice: string;
  error?: string;
}> {
  if (mode !== 'live') {
    return buildLocalAiPreview(rawText, userPrompt);
  }
  try {
    const res = await fetch('/api/ai/preview', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText, userPrompt }),
    });
    if (res.ok) {
      return (await res.json()) as {
        outboundPreview: string;
        previewHash: string;
        externalProvider: string;
        privacyNotice: string;
      };
    }
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    return {
      ...(await buildLocalAiPreview(rawText, userPrompt)),
      error: err.message ?? err.error ?? `Preview failed (HTTP ${res.status})`,
    };
  } catch {
    return {
      ...(await buildLocalAiPreview(rawText, userPrompt)),
      error: 'Unable to reach server for preview.',
    };
  }
}

export async function apiProposeAi(
  rawText: string,
  userPrompt: string,
  confirmedPreviewHash: string
): Promise<{
  ok: boolean;
  status: number;
  data?: { proposalId: string; model: string; plan: ProposalPlan };
  error?: string;
}> {
  try {
    const res = await fetch('/api/ai/propose', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawText,
        userPrompt,
        userConfirmedExternalSend: true,
        confirmedPreviewHash,
      }),
    });
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        data: (await res.json()) as { proposalId: string; model: string; plan: ProposalPlan },
      };
    }
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    return {
      ok: false,
      status: res.status,
      error: err.message ?? err.error ?? `Proposal request failed (HTTP ${res.status})`,
    };
  } catch {
    return { ok: false, status: 0, error: 'Network error while generating proposal.' };
  }
}

export async function apiExecuteProposal(proposalId: string): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetch(`/api/ai/proposals/${encodeURIComponent(proposalId)}/execute`, {
      method: 'POST',
      credentials: 'include',
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

export async function apiUndoProposal(proposalId: string): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetch(`/api/ai/proposals/${encodeURIComponent(proposalId)}/undo`, {
      method: 'POST',
      credentials: 'include',
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}
