import pg from 'pg';

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error('Falta la variable de entorno DATABASE_URL');
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

export async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS urls (
      code         VARCHAR(16)  PRIMARY KEY,
      original_url TEXT         NOT NULL,
      created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      clicks       INTEGER      NOT NULL DEFAULT 0
    )
  `);
}

export async function closeDb() {
  await pool.end();
}
