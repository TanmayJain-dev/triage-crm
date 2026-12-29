import { Hono } from 'hono';
import type { Context, Next } from 'hono';
import type { Client } from 'pg';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransportFuture,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { Env } from '../env.ts';
import { withPgClient } from '../db/client.ts';
import {
  base64ToBytes,
  bytesToBase64Url,
  constantTimeEqual,
  generateRecoveryCodes,
  generateSessionToken,
  normalizeRecoveryCode,
  sha256Hex,
} from './crypto.ts';

export type AppVariables = {
  pgClient?: Client;
  authSession?: AuthSession;
};

export type AppHonoEnv = {
  Bindings: Env;
  Variables: AppVariables;
};

const SESSION_COOKIE = 'triage_session';
const CHALLENGE_COOKIE = 'triage_webauthn_challenge';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days
const OWNER_USER_ID = new TextEncoder().encode('tanmay-owner-v1');
const MAX_ACTIVE_SESSIONS = 10;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LOCK_MS = 15 * 60 * 1000;
const MAX_IP_FAILURES = 5;

export interface AuthSession {
  tokenHash: string;
  deviceLabel: string;
  expiresAt: string;
}

/**
 * Reuse the request-scoped pg.Client created by `requireAuth` when available,
 * otherwise open and cleanly close a per-request client.
 */
export async function withRequestPgClient<T>(
  c: Context<AppHonoEnv>,
  fn: (client: Client) => Promise<T>
): Promise<T> {
  const existing = c.get('pgClient');
  if (existing) {
    return fn(existing);
  }
  return withPgClient(c.env, fn);
}

async function lookupActiveSessionWithClient(
  client: Client,
  token: string
): Promise<AuthSession | null> {
  const tokenHash = await sha256Hex(token);
  const res = await client.query<{
    token_hash: string;
    device_label: string;
    expires_at: Date | string;
    last_used_at: Date | string | null;
  }>(
    `SELECT token_hash, device_label, expires_at, last_used_at
     FROM sessions
     WHERE token_hash = $1 AND expires_at > now()`,
    [tokenHash]
  );
  const row = res.rows[0];
  if (!row) return null;

  // Throttle session touch to once per hour to save Neon compute writes
  const lastUsedMs = row.last_used_at ? new Date(row.last_used_at).getTime() : 0;
  if (Date.now() - lastUsedMs > 60 * 60 * 1000) {
    await client.query('UPDATE sessions SET last_used_at = now() WHERE token_hash = $1', [
      tokenHash,
    ]);
  }

  return {
    tokenHash: row.token_hash,
    deviceLabel: row.device_label,
    expiresAt:
      row.expires_at instanceof Date ? row.expires_at.toISOString() : String(row.expires_at),
  };
}

export async function getActiveSession(c: Context<AppHonoEnv>): Promise<AuthSession | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  return withRequestPgClient(c, (client) => lookupActiveSessionWithClient(client, token));
}

/**
 * Auth guard middleware. Opens ONE pg.Client, validates session, attaches it to context
 * so downstream sync/AI handlers reuse the same connection, and guarantees `client.end()`.
 */
export async function requireAuth(
  c: Context<AppHonoEnv>,
  next: Next
): Promise<Response | void> {
  if (!c.env.HYPERDRIVE && !c.env.DATABASE_URL) {
    return c.json({ error: 'DATABASE_UNCONFIGURED' }, 503);
  }
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) {
    return c.json({ error: 'UNAUTHENTICATED', preserveOutbox: true }, 401);
  }

  return withPgClient(c.env, async (client) => {
    const session = await lookupActiveSessionWithClient(client, token);
    if (!session) {
      return c.json({ error: 'UNAUTHENTICATED', preserveOutbox: true }, 401);
    }
    c.set('pgClient', client);
    c.set('authSession', session);
    await next();
  });
}

function getClientIpBucket(c: Context<AppHonoEnv>, prefix: string): string {
  const ip =
    c.req.header('CF-Connecting-IP') ??
    c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ??
    'local';
  return `${prefix}:${ip.slice(0, 64)}`;
}

async function checkIpRateLimit(
  client: Client,
  bucketKey: string
): Promise<{ locked: boolean; retryAfterSec: number }> {
  const res = await client.query<{ locked_until: Date | string | null }>(
    'SELECT locked_until FROM auth_rate_limits WHERE bucket_key = $1',
    [bucketKey]
  );
  const lockedUntil = res.rows[0]?.locked_until;
  if (!lockedUntil) return { locked: false, retryAfterSec: 0 };
  const lockedMs =
    lockedUntil instanceof Date ? lockedUntil.getTime() : new Date(lockedUntil).getTime();
  if (lockedMs > Date.now()) {
    return {
      locked: true,
      retryAfterSec: Math.max(1, Math.ceil((lockedMs - Date.now()) / 1000)),
    };
  }
  return { locked: false, retryAfterSec: 0 };
}

async function recordRateFailure(
  client: Client,
  bucketKey: string,
  lockLimit: number | null
): Promise<number> {
  const res = await client.query<{ failures: number }>(
    `INSERT INTO auth_rate_limits (bucket_key, failures, window_start, locked_until)
     VALUES ($1, 1, now(), NULL)
     ON CONFLICT (bucket_key) DO UPDATE SET
       failures = CASE
         WHEN auth_rate_limits.window_start < now() - ($2 * interval '1 millisecond') THEN 1
         ELSE auth_rate_limits.failures + 1
       END,
       window_start = CASE
         WHEN auth_rate_limits.window_start < now() - ($2 * interval '1 millisecond') THEN now()
         ELSE auth_rate_limits.window_start
       END,
       locked_until = CASE
         WHEN $3::int IS NOT NULL AND (
           CASE
             WHEN auth_rate_limits.window_start < now() - ($2 * interval '1 millisecond') THEN 1
             ELSE auth_rate_limits.failures + 1
           END
         ) >= $3::int THEN now() + ($4 * interval '1 millisecond')
         ELSE NULL
       END
     RETURNING failures`,
    [bucketKey, RATE_WINDOW_MS, lockLimit, RATE_LOCK_MS]
  );
  return Number(res.rows[0]?.failures ?? 1);
}

async function insertCappedSession(
  client: Client,
  tokenHash: string,
  deviceLabel: string,
  expiresAt: string
): Promise<void> {
  await client.query(
    `INSERT INTO sessions (token_hash, device_label, expires_at, last_used_at)
     VALUES ($1, $2, $3, now())`,
    [tokenHash, deviceLabel.slice(0, 80), expiresAt]
  );
  await client.query(
    `DELETE FROM sessions
     WHERE token_hash IN (
       SELECT token_hash FROM sessions
       ORDER BY last_used_at DESC
       OFFSET $1
     )`,
    [MAX_ACTIVE_SESSIONS]
  );
}

function setSessionCookie(c: Context<AppHonoEnv>, rawToken: string): void {
  setCookie(c, SESSION_COOKIE, rawToken, {
    httpOnly: true,
    secure: c.env.APP_ENV !== 'development',
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

async function issueSessionCookie(
  c: Context<AppHonoEnv>,
  deviceLabel: string,
  existingClient?: Client
): Promise<void> {
  const rawToken = generateSessionToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toISOString();

  if (existingClient) {
    await insertCappedSession(existingClient, tokenHash, deviceLabel, expiresAt);
  } else {
    await withPgClient(c.env, (client) =>
      insertCappedSession(client, tokenHash, deviceLabel, expiresAt)
    );
  }
  setSessionCookie(c, rawToken);
}

export const authRoutes = new Hono<AppHonoEnv>();

authRoutes.get('/me', async (c) => {
  if (!c.env.HYPERDRIVE && !c.env.DATABASE_URL) {
    return c.json({
      authenticated: false,
      registrationOpen: false,
      mode: 'unconfigured',
      preserveOutbox: true,
    });
  }

  const token = getCookie(c, SESSION_COOKIE);
  const { session, passkeyCount } = await withPgClient(c.env, async (client) => {
    const countRes = await client.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM passkeys'
    );
    const pkCount = Number(countRes.rows[0]?.count ?? 0);
    if (!token) return { session: null, passkeyCount: pkCount };
    const activeSession = await lookupActiveSessionWithClient(client, token);
    return { session: activeSession, passkeyCount: pkCount };
  });

  if (!session) {
    return c.json(
      {
        authenticated: false,
        registrationOpen: passkeyCount === 0,
        passwordLoginEnabled: Boolean(c.env.OWNER_PASSWORD),
        passkeyCount,
        preserveOutbox: true,
      },
      401
    );
  }

  return c.json({
    authenticated: true,
    owner: 'Tanmay Jain',
    deviceLabel: session.deviceLabel,
    expiresAt: session.expiresAt,
    passkeyCount,
  });
});

/**
 * Simple single-user password sign-in (`OWNER_PASSWORD` secret).
 * Uses ONE single `withPgClient` transaction for rate-limit check + failure/clear + session issue.
 * Per-IP lockout (`5` failures / `15m`), NO hard global lockout (prevents rotating-IP self-DoS;
 * uses progressive delay on high global failures instead).
 */
authRoutes.post('/login/password', async (c) => {
  const expected = c.env.OWNER_PASSWORD ?? '';
  if (!expected) {
    return c.json({ error: 'PASSWORD_LOGIN_DISABLED' }, 403);
  }

  const body = (await c.req.json().catch(() => null)) as {
    password?: string;
    deviceLabel?: string;
  } | null;
  if (!body || typeof body.password !== 'string') {
    return c.json({ error: 'INVALID_PAYLOAD' }, 400);
  }

  const submitted = body.password;
  const ipBucket = getClientIpBucket(c, 'pw:ip');
  const globalBucket = 'pw:global';

  const outcome = await withPgClient(c.env, async (client) => {
    const ipLimit = await checkIpRateLimit(client, ipBucket);
    if (ipLimit.locked) {
      return { status: 'rate_limited' as const, retryAfterSec: ipLimit.retryAfterSec };
    }

    const match =
      submitted.length > 0 &&
      submitted.length <= 512 &&
      (await constantTimeEqual(submitted, expected));

    if (!match) {
      await recordRateFailure(client, ipBucket, MAX_IP_FAILURES);
      // Track global failures WITHOUT setting locked_until (no self-DoS)
      const globalFailures = await recordRateFailure(client, globalBucket, null);
      return { status: 'invalid' as const, globalFailures };
    }

    await client.query('DELETE FROM auth_rate_limits WHERE bucket_key = $1', [ipBucket]);
    const rawToken = generateSessionToken();
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toISOString();
    await insertCappedSession(
      client,
      tokenHash,
      (body.deviceLabel ?? 'Password login').slice(0, 80),
      expiresAt
    );
    return { status: 'ok' as const, rawToken };
  });

  if (outcome.status === 'rate_limited') {
    c.header('Retry-After', String(outcome.retryAfterSec));
    return c.json({ error: 'RATE_LIMITED', retryAfterSeconds: outcome.retryAfterSec }, 429);
  }

  if (outcome.status === 'invalid') {
    const progressiveDelayMs = Math.min(2000, 400 + Math.max(0, outcome.globalFailures - 5) * 80);
    await new Promise((resolve) => setTimeout(resolve, progressiveDelayMs));
    return c.json({ error: 'INVALID_PASSWORD' }, 401);
  }

  setSessionCookie(c, outcome.rawToken);
  return c.json({
    authenticated: true,
    weakPasswordWarning: expected.length < 12,
  });
});

authRoutes.post('/register/options', async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    recoveryCode?: string;
    bootstrapSecret?: string;
    label?: string;
  } | null;
  const providedBootstrap =
    c.req.header('X-Bootstrap-Secret') ?? body?.bootstrapSecret ?? '';
  const ipBucket = getClientIpBucket(c, 'reg:ip');

  const check = await withPgClient(c.env, async (client) => {
    const rate = await checkIpRateLimit(client, ipBucket);
    if (rate.locked) return { locked: true as const, retryAfterSec: rate.retryAfterSec };

    const pkRes = await client.query<{ credential_id: string }>(
      'SELECT credential_id FROM passkeys'
    );
    let validRecovery = false;
    if (body?.recoveryCode) {
      const hash = await sha256Hex(normalizeRecoveryCode(body.recoveryCode));
      const rc = await client.query<{ code_hash: string }>(
        'SELECT code_hash FROM recovery_codes WHERE code_hash = $1 AND used_at IS NULL',
        [hash]
      );
      validRecovery = rc.rows.length === 1;
    }
    const token = getCookie(c, SESSION_COOKIE);
    const activeSession = token ? await lookupActiveSessionWithClient(client, token) : null;
    return {
      locked: false as const,
      passkeyCount: pkRes.rows.length,
      existingIds: pkRes.rows.map((r) => r.credential_id),
      recoveryValid: validRecovery,
      activeSession,
    };
  });

  if (check.locked) {
    c.header('Retry-After', String(check.retryAfterSec));
    return c.json({ error: 'RATE_LIMITED', retryAfterSeconds: check.retryAfterSec }, 429);
  }

  if (check.passkeyCount === 0) {
    const expectedBootstrap = c.env.BOOTSTRAP_SECRET ?? '';
    if (!expectedBootstrap || !(await constantTimeEqual(providedBootstrap, expectedBootstrap))) {
      await withPgClient(c.env, (client) => recordRateFailure(client, ipBucket, MAX_IP_FAILURES));
      return c.json({ error: 'BOOTSTRAP_SECRET_REQUIRED' }, 403);
    }
  } else if (!check.activeSession && !check.recoveryValid) {
    await withPgClient(c.env, (client) => recordRateFailure(client, ipBucket, MAX_IP_FAILURES));
    return c.json({ error: 'REGISTRATION_CLOSED' }, 403);
  }

  const options = await generateRegistrationOptions({
    rpName: c.env.RP_NAME || 'Triage',
    rpID: c.env.RP_ID || 'localhost',
    userID: OWNER_USER_ID,
    userName: 'tanmay@triage.local',
    userDisplayName: 'Tanmay Jain',
    attestationType: 'none',
    excludeCredentials: check.existingIds.map((id) => ({ id })),
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'preferred',
    },
  });

  setCookie(c, CHALLENGE_COOKIE, options.challenge, {
    httpOnly: true,
    secure: c.env.APP_ENV !== 'development',
    sameSite: 'Lax',
    path: '/api/auth',
    maxAge: 300,
  });

  return c.json(options);
});

authRoutes.post('/register/verify', async (c) => {
  const expectedChallenge = getCookie(c, CHALLENGE_COOKIE);
  if (!expectedChallenge) {
    return c.json({ error: 'CHALLENGE_EXPIRED' }, 400);
  }

  const body = (await c.req.json().catch(() => null)) as {
    response?: RegistrationResponseJSON;
    label?: string;
    recoveryCode?: string;
    bootstrapSecret?: string;
  } | null;
  if (!body?.response) {
    return c.json({ error: 'INVALID_PAYLOAD' }, 400);
  }

  const providedBootstrap =
    c.req.header('X-Bootstrap-Secret') ?? body.bootstrapSecret ?? '';

  const verification = await verifyRegistrationResponse({
    response: body.response,
    expectedChallenge,
    expectedOrigin: c.env.EXPECTED_ORIGIN || 'http://localhost:5173',
    expectedRPID: c.env.RP_ID || 'localhost',
  });

  if (!verification.verified || !verification.registrationInfo) {
    return c.json({ error: 'WEBAUTHN_VERIFICATION_FAILED' }, 400);
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  let issuedRecoveryCodes: string[] | undefined;

  const outcome = await withPgClient(c.env, async (client) => {
    const token = getCookie(c, SESSION_COOKIE);
    const session = token ? await lookupActiveSessionWithClient(client, token) : null;

    await client.query('BEGIN');
    try {
      const countRes = await client.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM passkeys'
      );
      const existingCount = Number(countRes.rows[0]?.count ?? 0);

      if (existingCount === 0) {
        const expectedBootstrap = c.env.BOOTSTRAP_SECRET ?? '';
        if (!expectedBootstrap || !(await constantTimeEqual(providedBootstrap, expectedBootstrap))) {
          await client.query('ROLLBACK');
          return { ok: false as const, status: 403 as const, error: 'BOOTSTRAP_SECRET_REQUIRED' };
        }
      } else if (!session) {
        if (!body.recoveryCode) {
          await client.query('ROLLBACK');
          return { ok: false as const, status: 403 as const, error: 'REGISTRATION_CLOSED' };
        }
        const hash = await sha256Hex(normalizeRecoveryCode(body.recoveryCode));
        const consumed = await client.query(
          'UPDATE recovery_codes SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL',
          [hash]
        );
        if ((consumed.rowCount ?? 0) !== 1) {
          await client.query('ROLLBACK');
          return { ok: false as const, status: 403 as const, error: 'INVALID_RECOVERY_CODE' };
        }
      }

      await client.query(
        `INSERT INTO passkeys (credential_id, public_key, counter, transports, device_type, backed_up, label)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
        [
          credential.id,
          bytesToBase64Url(credential.publicKey),
          credential.counter,
          JSON.stringify(credential.transports ?? []),
          credentialDeviceType,
          credentialBackedUp,
          (body.label ?? 'Passkey device').slice(0, 80),
        ]
      );

      if (existingCount === 0) {
        issuedRecoveryCodes = generateRecoveryCodes(8);
        for (const code of issuedRecoveryCodes) {
          const codeHash = await sha256Hex(normalizeRecoveryCode(code));
          await client.query('INSERT INTO recovery_codes (code_hash) VALUES ($1)', [codeHash]);
        }
      }

      await client.query('COMMIT');
      await issueSessionCookie(c, body.label ?? 'Registered device', client);
      return { ok: true as const };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    }
  });

  deleteCookie(c, CHALLENGE_COOKIE, { path: '/api/auth' });

  if (!outcome.ok) {
    return c.json({ error: outcome.error }, outcome.status);
  }

  return c.json({
    verified: true,
    recoveryCodes: issuedRecoveryCodes,
  });
});

authRoutes.post('/login/options', async (c) => {
  const ipBucket = getClientIpBucket(c, 'pk:ip');
  const res = await withPgClient(c.env, async (client) => {
    const rate = await checkIpRateLimit(client, ipBucket);
    if (rate.locked) return { locked: true as const, retryAfterSec: rate.retryAfterSec };
    const pk = await client.query<{ credential_id: string; transports: string[] }>(
      'SELECT credential_id, transports FROM passkeys'
    );
    return { locked: false as const, credentials: pk.rows };
  });

  if (res.locked) {
    c.header('Retry-After', String(res.retryAfterSec));
    return c.json({ error: 'RATE_LIMITED', retryAfterSeconds: res.retryAfterSec }, 429);
  }
  if (res.credentials.length === 0) {
    return c.json({ error: 'NO_PASSKEY_ENROLLED' }, 404);
  }

  const options = await generateAuthenticationOptions({
    rpID: c.env.RP_ID || 'localhost',
    userVerification: 'preferred',
    allowCredentials: res.credentials.map((cred) => ({
      id: cred.credential_id,
      transports: (cred.transports ?? []) as AuthenticatorTransportFuture[],
    })),
  });

  setCookie(c, CHALLENGE_COOKIE, options.challenge, {
    httpOnly: true,
    secure: c.env.APP_ENV !== 'development',
    sameSite: 'Lax',
    path: '/api/auth',
    maxAge: 300,
  });

  return c.json(options);
});

authRoutes.post('/login/verify', async (c) => {
  const expectedChallenge = getCookie(c, CHALLENGE_COOKIE);
  if (!expectedChallenge) {
    return c.json({ error: 'CHALLENGE_EXPIRED' }, 400);
  }

  const body = (await c.req.json().catch(() => null)) as {
    response?: AuthenticationResponseJSON;
    deviceLabel?: string;
  } | null;
  if (!body?.response?.id) {
    return c.json({ error: 'INVALID_PAYLOAD' }, 400);
  }

  const ipBucket = getClientIpBucket(c, 'pk:ip');
  const outcome = await withPgClient(c.env, async (client) => {
    const rate = await checkIpRateLimit(client, ipBucket);
    if (rate.locked) return { status: 'rate_limited' as const, retryAfterSec: rate.retryAfterSec };

    const res = await client.query<{
      credential_id: string;
      public_key: string;
      counter: string;
      transports: string[];
      label: string;
    }>(
      'SELECT credential_id, public_key, counter, transports, label FROM passkeys WHERE credential_id = $1',
      [body.response!.id]
    );
    const passkey = res.rows[0];
    if (!passkey) {
      await recordRateFailure(client, ipBucket, MAX_IP_FAILURES);
      return { status: 'unknown' as const };
    }

    const verification = await verifyAuthenticationResponse({
      response: body.response!,
      expectedChallenge,
      expectedOrigin: c.env.EXPECTED_ORIGIN || 'http://localhost:5173',
      expectedRPID: c.env.RP_ID || 'localhost',
      credential: {
        id: passkey.credential_id,
        publicKey: base64ToBytes(passkey.public_key),
        counter: Number(passkey.counter),
        transports: (passkey.transports ?? []) as AuthenticatorTransportFuture[],
      },
    });

    if (!verification.verified) {
      await recordRateFailure(client, ipBucket, MAX_IP_FAILURES);
      return { status: 'failed' as const };
    }

    await client.query('UPDATE passkeys SET counter = $1 WHERE credential_id = $2', [
      verification.authenticationInfo.newCounter,
      passkey.credential_id,
    ]);
    await client.query('DELETE FROM auth_rate_limits WHERE bucket_key = $1', [ipBucket]);
    await issueSessionCookie(c, body.deviceLabel ?? passkey.label, client);
    return { status: 'ok' as const };
  });

  deleteCookie(c, CHALLENGE_COOKIE, { path: '/api/auth' });

  if (outcome.status === 'rate_limited') {
    c.header('Retry-After', String(outcome.retryAfterSec));
    return c.json({ error: 'RATE_LIMITED', retryAfterSeconds: outcome.retryAfterSec }, 429);
  }
  if (outcome.status !== 'ok') {
    return c.json({ error: 'WEBAUTHN_AUTH_FAILED' }, 401);
  }
  return c.json({ authenticated: true });
});

/**
 * Consume a single-use 128-bit recovery code (rate-limited + session-capped in ONE transaction).
 */
authRoutes.post('/recover', async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    code?: string;
    deviceLabel?: string;
  } | null;

  if (!body?.code || typeof body.code !== 'string') {
    return c.json({ error: 'RECOVERY_CODE_REQUIRED' }, 400);
  }

  const ipBucket = getClientIpBucket(c, 'rec:ip');
  const hash = await sha256Hex(normalizeRecoveryCode(body.code));
  const rawToken = generateSessionToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toISOString();
  const deviceLabel = (body.deviceLabel ?? 'Recovered session').slice(0, 80);

  const outcome = await withPgClient(c.env, async (client) => {
    const rate = await checkIpRateLimit(client, ipBucket);
    if (rate.locked) return { status: 'rate_limited' as const, retryAfterSec: rate.retryAfterSec };

    await client.query('BEGIN');
    try {
      const res = await client.query(
        'UPDATE recovery_codes SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL',
        [hash]
      );
      if ((res.rowCount ?? 0) !== 1) {
        await client.query('ROLLBACK');
        await recordRateFailure(client, ipBucket, MAX_IP_FAILURES);
        return { status: 'invalid' as const };
      }
      await insertCappedSession(client, tokenHash, deviceLabel, expiresAt);
      await client.query('DELETE FROM auth_rate_limits WHERE bucket_key = $1', [ipBucket]);
      await client.query('COMMIT');
      return { status: 'ok' as const };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    }
  });

  if (outcome.status === 'rate_limited') {
    c.header('Retry-After', String(outcome.retryAfterSec));
    return c.json({ error: 'RATE_LIMITED', retryAfterSeconds: outcome.retryAfterSec }, 429);
  }
  if (outcome.status !== 'ok') {
    return c.json({ error: 'INVALID_OR_USED_RECOVERY_CODE' }, 401);
  }

  setSessionCookie(c, rawToken);
  return c.json({
    authenticated: true,
    message: 'Recovery code accepted.',
  });
});

/**
 * Revoke ALL active sessions across every device (authenticated).
 */
authRoutes.post('/sessions/revoke-all', requireAuth, async (c) => {
  await withRequestPgClient(c, async (client) => {
    await client.query('DELETE FROM sessions');
  });
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true, preserveOutbox: true });
});

authRoutes.post('/logout', async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token && (c.env.HYPERDRIVE || c.env.DATABASE_URL)) {
    const tokenHash = await sha256Hex(token);
    await withPgClient(c.env, async (client) => {
      await client.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
    }).catch(() => {});
  }
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true, preserveOutbox: true });
});
