import { Client } from 'pg';
import type { Env } from '../env.ts';

/**
 * Per-request Postgres client wrapper for Cloudflare Workers + Hyperdrive.
 * NEVER creates a global Pool across Worker invocations.
 * Always closes the client in `finally` to avoid leaked sockets.
 */
export async function withPgClient<T>(
  env: Env,
  fn: (client: Client) => Promise<T>
): Promise<T> {
  const connectionString = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_UNCONFIGURED: Neither HYPERDRIVE nor DATABASE_URL is bound');
  }

  const client = new Client({ connectionString });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {
      // ignore close errors on already-closed sockets
    });
  }
}
