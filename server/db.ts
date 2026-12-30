import bcrypt from 'bcryptjs';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

export class DatabaseUnavailableError extends Error {
  constructor(message = 'Database connection is not configured. Set DATABASE_URL in environment variables.') {
    super(message);
    this.name = 'DatabaseUnavailableError';
  }
}

let pool: Pool | null = null;
let bootstrapPromise: Promise<void> | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

export function getPool(): Pool {
  if (!isDatabaseConfigured()) {
    throw new DatabaseUnavailableError();
  }
  if (!pool) {
    const connectionString = process.env.DATABASE_URL!.trim();
    const isLocal =
      connectionString.includes('localhost') ||
      connectionString.includes('127.0.0.1');

    pool = new Pool({
      connectionString,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });

    pool.on('error', (err) => {
      console.error('Unexpected PostgreSQL pool error:', err.message);
    });
  }
  return pool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  const db = getPool();
  return db.query<T>(text, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Ensures the 16 canonical classes exist and provisions the first Admin account
 * from ADMIN_EMAIL / ADMIN_PASSWORD environment variables when no admin exists yet.
 */
export async function ensureBootstrap(): Promise<void> {
  if (!isDatabaseConfigured()) return;
  if (bootstrapPromise) return bootstrapPromise;

  bootstrapPromise = (async () => {
    try {
      const db = getPool();

      // Ensure canonical classes exist (idempotent)
      const departments = ['Data Science', 'Artificial Intelligence'] as const;
      for (const dept of departments) {
        const prefix = dept === 'Data Science' ? 'DS' : 'AI';
        for (let sem = 1; sem <= 8; sem++) {
          await db.query(
            `INSERT INTO classes (department, semester, code)
             VALUES ($1, $2, $3)
             ON CONFLICT (department, semester) DO NOTHING`,
            [dept, sem, `${prefix}-S${sem}`]
          );
        }
      }

      // Create initial admin from environment variables if no admin exists
      const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
      const adminPassword = process.env.ADMIN_PASSWORD?.trim();
      const adminName = process.env.ADMIN_NAME?.trim() || 'System Administrator';

      if (adminEmail && adminPassword) {
        const existingAdmin = await db.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM users WHERE role = 'admin'`
        );
        if (Number(existingAdmin.rows[0]?.count ?? '0') === 0) {
          const passwordHash = await bcrypt.hash(adminPassword, 12);
          await db.query(
            `INSERT INTO users (name, email, password_hash, role, department, is_active)
             VALUES ($1, $2, $3, 'admin', NULL, TRUE)
             ON CONFLICT (email) DO NOTHING`,
            [adminName, adminEmail, passwordHash]
          );
        }
      }
    } catch (err) {
      // Allow retry on next request if database schema is still initializing
      bootstrapPromise = null;
      console.error('Database bootstrap skipped:', err instanceof Error ? err.message : 'Unknown error');
    }
  })();

  return bootstrapPromise;
}

export function resetBootstrapCache(): void {
  bootstrapPromise = null;
}
