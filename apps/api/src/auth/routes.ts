import { Hono } from 'hono';
import type { Context, Next } from 'hono';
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

const SESSION_COOKIE = 'triage_session';
const CHALLENGE_COOKIE = 'triage_webauthn_challenge';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days persistent cookie
const OWNER_USER_ID = new TextEncoder().encode('tanmay-owner-v1');

export interface AuthSession {
  tokenHash: string;
  deviceLabel: string;
  expiresAt: string;
}

export async function getActiveSession(c: Context<{ Bindings: Env }>): Promise<AuthSession | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;

  const tokenHash = await sha256Hex(token);
  return withPgClient(c.env, async (client) => {
    const res = await client.query<{
      token_hash: string;
      device_label: string;
      expires_at: Date | string;
    }>(
      `SELECT token_hash, device_label, expires_at
       FROM sessions
       WHERE token_hash = $1 AND expires_at > now()`,
      [tokenHash]
    );
    const row = res.rows[0];
    if (!row) return null;

    await client.query('UPDATE sessions SET last_used_at = now() WHERE token_hash = $1', [
      tokenHash,
    ]);
    return {
      tokenHash: row.token_hash,
      deviceLabel: row.device_label,
      expiresAt:
        row.expires_at instanceof Date ? row.expires_at.toISOString() : String(row.expires_at),
    };
  });
}

/**
 * Auth guard middleware. Returns HTTP 401 without ever instructing the client to wipe its local outbox.
 */
export async function requireAuth(
  c: Context<{ Bindings: Env }>,
  next: Next
): Promise<Response | void> {
  if (!c.env.HYPERDRIVE && !c.env.DATABASE_URL) {
    return c.json({ error: 'DATABASE_UNCONFIGURED' }, 503);
  }
  const session = await getActiveSession(c);
  if (!session) {
    return c.json({ error: 'UNAUTHENTICATED', preserveOutbox: true }, 401);
  }
  await next();
}

const MAX_ACTIVE_SESSIONS = 10;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LOCK_MS = 15 * 60 * 1000;
const MAX_IP_FAILURES = 5;
const MAX_GLOBAL_FAILURES = 20;

async function issueSessionCookie(
  c: Context<{ Bindings: Env }>,
  deviceLabel: string
): Promise<void> {
  const rawToken = generateSessionToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toISOString();

  await withPgClient(c.env, async (client) => {
    await client.query(
      `INSERT INTO sessions (token_hash, device_label, expires_at, last_used_at)
       VALUES ($1, $2, $3, now())`,
      [tokenHash, deviceLabel.slice(0, 80), expiresAt]
    );
    // Keep at most MAX_ACTIVE_SESSIONS newest sessions to prevent unbounded session accumulation
    await client.query(
      `DELETE FROM sessions
       WHERE token_hash IN (
         SELECT token_hash FROM sessions
         ORDER BY last_used_at DESC
         OFFSET $1
       )`,
      [MAX_ACTIVE_SESSIONS]
    );
  });

  const isSecure = c.env.APP_ENV !== 'development';
  setCookie(c, SESSION_COOKIE, rawToken, {
    httpOnly: true,
    secure: isSecure,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export const authRoutes = new Hono<{ Bindings: Env }>();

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

    const tokenHash = await sha256Hex(token);
    const res = await client.query<{
      token_hash: string;
      device_label: string;
      expires_at: Date | string;
    }>(
      `SELECT token_hash, device_label, expires_at
       FROM sessions
       WHERE token_hash = $1 AND expires_at > now()`,
      [tokenHash]
    );
    const row = res.rows[0];
    if (!row) return { session: null, passkeyCount: pkCount };

    await client.query('UPDATE sessions SET last_used_at = now() WHERE token_hash = $1', [
      tokenHash,
    ]);
    return {
      session: {
        tokenHash: row.token_hash,
        deviceLabel: row.device_label,
        expiresAt:
          row.expires_at instanceof Date ? row.expires_at.toISOString() : String(row.expires_at),
      },
      passkeyCount: pkCount,
    };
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
 * Step 1: Begin passkey registration.
 * Permanently closed once >=1 passkey exists UNLESS the caller is authenticated
 * OR presents a valid unused recovery code.
 */
authRoutes.post('/register/options', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    recoveryCode?: string;
    bootstrapSecret?: string;
    label?: string;
  };
  const providedBootstrap =
    c.req.header('X-Bootstrap-Secret') ?? body.bootstrapSecret ?? '';

  const { passkeyCount, existingIds, recoveryValid } = await withPgClient(
    c.env,
    async (client) => {
      const pkRes = await client.query<{ credential_id: string }>(
        'SELECT credential_id FROM passkeys'
      );
      let validRecovery = false;
      if (body.recoveryCode) {
        const hash = await sha256Hex(normalizeRecoveryCode(body.recoveryCode));
        const rc = await client.query<{ code_hash: string }>(
          'SELECT code_hash FROM recovery_codes WHERE code_hash = $1 AND used_at IS NULL',
          [hash]
        );
        validRecovery = rc.rows.length === 1;
      }
      return {
        passkeyCount: pkRes.rows.length,
        existingIds: pkRes.rows.map((r) => r.credential_id),
        recoveryValid: validRecovery,
      };
    }
  );

  if (passkeyCount === 0) {
    // CRITICAL FIX: First-owner passkey enrollment requires deployment-specific BOOTSTRAP_SECRET
    const expectedBootstrap = c.env.BOOTSTRAP_SECRET ?? '';
    if (!expectedBootstrap || !(await constantTimeEqual(providedBootstrap, expectedBootstrap))) {
      return c.json(
        {
          error: 'BOOTSTRAP_SECRET_REQUIRED',
          message: 'Initial passkey enrollment requires the deployment BOOTSTRAP_SECRET.',
        },
        403
      );
    }
  } else {
    const session = await getActiveSession(c);
    if (!session && !recoveryValid) {
      return c.json(
        {
          error: 'REGISTRATION_CLOSED',
          message: 'Single-user registration is permanently closed. Sign in or provide a recovery code.',
        },
        403
      );
    }
  }

  const options = await generateRegistrationOptions({
    rpName: c.env.RP_NAME || 'Triage CRM',
    rpID: c.env.RP_ID || 'localhost',
    userID: OWNER_USER_ID,
    userName: 'tanmay@triage.local',
    userDisplayName: 'Tanmay Jain',
    attestationType: 'none',
    excludeCredentials: existingIds.map((id) => ({ id })),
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

/**
 * Step 2: Verify passkey registration, store credential, generate 8 x 128-bit recovery codes
 * on first enrollment, and close open registration permanently.
 */
authRoutes.post('/register/verify', async (c) => {
  const expectedChallenge = getCookie(c, CHALLENGE_COOKIE);
  if (!expectedChallenge) {
    return c.json({ error: 'CHALLENGE_EXPIRED' }, 400);
  }

  const body = (await c.req.json()) as {
    response: RegistrationResponseJSON;
    label?: string;
    recoveryCode?: string;
    bootstrapSecret?: string;
  };
  const providedBootstrap =
    c.req.header('X-Bootstrap-Secret') ?? body.bootstrapSecret ?? '';

  const session = await getActiveSession(c);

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
    await client.query('BEGIN');
    try {
      // Serialize concurrent first-enrollment attempts on the singleton sync_meta row
      await client.query(
        'INSERT INTO sync_meta (id, last_seq, gc_watermark) VALUES (1, 0, 0) ON CONFLICT (id) DO NOTHING'
      );
      await client.query('SELECT last_seq FROM sync_meta WHERE id = 1 FOR UPDATE');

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

      // On first enrollment, issue 8 x 128-bit single-use SHA-256 recovery codes
      if (existingCount === 0) {
        issuedRecoveryCodes = generateRecoveryCodes(8);
        for (const code of issuedRecoveryCodes) {
          const codeHash = await sha256Hex(normalizeRecoveryCode(code));
          await client.query('INSERT INTO recovery_codes (code_hash) VALUES ($1)', [codeHash]);
        }
      }

      await client.query('COMMIT');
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

  await issueSessionCookie(c, body.label ?? 'Registered device');
  return c.json({
    verified: true,
    recoveryCodes: issuedRecoveryCodes,
  });
});

authRoutes.post('/login/password', async (c) => {
  const expected = c.env.OWNER_PASSWORD ?? '';
  if (!expected) {
    return c.json({ error: 'PASSWORD_LOGIN_DISABLED' }, 503);
  }

  const rawIp = c.req.header('CF-Connecting-IP') ?? 'unknown';
  const ipHash = (await sha256Hex(`triage-rl:${rawIp}`)).slice(0, 32);
  const ipBucket = `pw:ip:${ipHash}`;
  const globalBucket = 'pw:global';

  const body = (await c.req.json().catch(() => ({}))) as {
    password?: string;
    deviceLabel?: string;
  };
  const submitted = typeof body.password === 'string' ? body.password : '';
  const nowMs = Date.now();

  // Persistent cross-isolate rate-limit check in Postgres
  const lockCheck = await withPgClient(c.env, async (client) => {
    const res = await client.query<{
      bucket_key: string;
      locked_until: Date | string | null;
    }>(
      'SELECT bucket_key, locked_until FROM auth_rate_limits WHERE bucket_key = ANY($1::text[])',
      [[ipBucket, globalBucket]]
    );
    let maxLockedMs = 0;
    for (const row of res.rows) {
      if (!row.locked_until) continue;
      const lockedMs =
        row.locked_until instanceof Date
          ? row.locked_until.getTime()
          : new Date(row.locked_until).getTime();
      if (lockedMs > maxLockedMs) maxLockedMs = lockedMs;
    }
    return maxLockedMs;
  });

  if (lockCheck > nowMs) {
    const retryAfterSec = Math.max(1, Math.ceil((lockCheck - nowMs) / 1000));
    c.header('Retry-After', String(retryAfterSec));
    return c.json(
      { error: 'RATE_LIMITED', retryAfterSeconds: retryAfterSec },
      429
    );
  }

  const match =
    submitted.length > 0 &&
    submitted.length <= 512 &&
    (await constantTimeEqual(submitted, expected));

  if (!match) {
    const recordFailure = async (bucket: string, limit: number) => {
      await withPgClient(c.env, async (client) => {
        await client.query(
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
               WHEN (
                 CASE
                   WHEN auth_rate_limits.window_start < now() - ($2 * interval '1 millisecond') THEN 1
                   ELSE auth_rate_limits.failures + 1
                 END
               ) >= $3 THEN now() + ($4 * interval '1 millisecond')
               ELSE NULL
             END`,
          [bucket, RATE_WINDOW_MS, limit, RATE_LOCK_MS]
        );
      });
    };
    await Promise.all([
      recordFailure(ipBucket, MAX_IP_FAILURES),
      recordFailure(globalBucket, MAX_GLOBAL_FAILURES),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 600));
    return c.json({ error: 'INVALID_PASSWORD' }, 401);
  }

  // Clear IP failure counter on valid password
  await withPgClient(c.env, async (client) => {
    await client.query('DELETE FROM auth_rate_limits WHERE bucket_key = $1', [ipBucket]);
  });

  await issueSessionCookie(c, (body.deviceLabel ?? 'Password login').slice(0, 80));
  return c.json({
    authenticated: true,
    weakPasswordWarning: expected.length < 12,
  });
});

authRoutes.post('/login/options', async (c) => {
  const credentials = await withPgClient(c.env, async (client) => {
    const res = await client.query<{ credential_id: string; transports: string[] }>(
      'SELECT credential_id, transports FROM passkeys'
    );
    return res.rows;
  });

  if (credentials.length === 0) {
    return c.json({ error: 'NO_PASSKEY_ENROLLED' }, 404);
  }

  const options = await generateAuthenticationOptions({
    rpID: c.env.RP_ID || 'localhost',
    userVerification: 'preferred',
    allowCredentials: credentials.map((cred) => ({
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

  const body = (await c.req.json()) as {
    response: AuthenticationResponseJSON;
    deviceLabel?: string;
  };

  const passkey = await withPgClient(c.env, async (client) => {
    const res = await client.query<{
      credential_id: string;
      public_key: string;
      counter: string;
      transports: string[];
      label: string;
    }>(
      'SELECT credential_id, public_key, counter, transports, label FROM passkeys WHERE credential_id = $1',
      [body.response.id]
    );
    return res.rows[0] ?? null;
  });

  if (!passkey) {
    return c.json({ error: 'UNKNOWN_CREDENTIAL' }, 401);
  }

  const verification = await verifyAuthenticationResponse({
    response: body.response,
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

  deleteCookie(c, CHALLENGE_COOKIE, { path: '/api/auth' });

  if (!verification.verified) {
    return c.json({ error: 'WEBAUTHN_AUTH_FAILED' }, 401);
  }

  await withPgClient(c.env, async (client) => {
    await client.query('UPDATE passkeys SET counter = $1 WHERE credential_id = $2', [
      verification.authenticationInfo.newCounter,
      passkey.credential_id,
    ]);
  });

  await issueSessionCookie(c, body.deviceLabel ?? passkey.label);
  return c.json({ authenticated: true });
});

/**
 * Consume a single-use 128-bit recovery code to restore access and allow enrolling a new passkey.
 */
authRoutes.post('/recover', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    code?: string;
    deviceLabel?: string;
  };

  if (!body.code) {
    return c.json({ error: 'RECOVERY_CODE_REQUIRED' }, 400);
  }

  const hash = await sha256Hex(normalizeRecoveryCode(body.code));
  const rawToken = generateSessionToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toISOString();
  const deviceLabel = (body.deviceLabel ?? 'Recovered session').slice(0, 80);

  // Atomic consume + session insert in ONE transaction (never burns last code without creating session)
  const consumed = await withPgClient(c.env, async (client) => {
    await client.query('BEGIN');
    try {
      const res = await client.query(
        'UPDATE recovery_codes SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL',
        [hash]
      );
      if ((res.rowCount ?? 0) !== 1) {
        await client.query('ROLLBACK');
        return false;
      }
      await client.query(
        `INSERT INTO sessions (token_hash, device_label, expires_at, last_used_at)
         VALUES ($1, $2, $3, now())`,
        [tokenHash, deviceLabel, expiresAt]
      );
      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    }
  });

  if (!consumed) {
    return c.json({ error: 'INVALID_OR_USED_RECOVERY_CODE' }, 401);
  }

  setCookie(c, SESSION_COOKIE, rawToken, {
    httpOnly: true,
    secure: c.env.APP_ENV !== 'development',
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return c.json({
    authenticated: true,
    message: 'Recovery code accepted. Enroll a replacement passkey in Settings.',
  });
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
