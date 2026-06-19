'use strict';

const { Pool } = require('pg');

// Render (and Neon/Supabase) provide DATABASE_URL as a single connection string.
// Fall back to individual PG* vars for local Docker Compose.
const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 10,
    })
  : new Pool({
      host: process.env.PGHOST || 'db',
      port: Number(process.env.PGPORT) || 5432,
      user: process.env.PGUSER || 'loto',
      password: process.env.PGPASSWORD || 'loto',
      database: process.env.PGDATABASE || 'loto',
      max: 10,
    });

// Wait for Postgres to accept connections. Retries for ~60s before giving up.
async function waitForDb(retries = 60) {
  for (let i = 0; i < retries; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error('Database did not become available in time.');
}

// Create schema if it doesn't exist yet.
// On Docker Compose, init.sql handles this via docker-entrypoint.
// On Render/Neon, we run it here. Neon requires explicit search_path.
async function initSchema() {
  await pool.query('SET search_path TO public');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS draws (
      draw_no    INTEGER PRIMARY KEY,
      draw_date  DATE        NOT NULL,
      n1         SMALLINT    NOT NULL CHECK (n1 BETWEEN 1 AND 42),
      n2         SMALLINT    NOT NULL CHECK (n2 BETWEEN 1 AND 42),
      n3         SMALLINT    NOT NULL CHECK (n3 BETWEEN 1 AND 42),
      n4         SMALLINT    NOT NULL CHECK (n4 BETWEEN 1 AND 42),
      n5         SMALLINT    NOT NULL CHECK (n5 BETWEEN 1 AND 42),
      n6         SMALLINT    NOT NULL CHECK (n6 BETWEEN 1 AND 42),
      additional SMALLINT             CHECK (additional BETWEEN 1 AND 42),
      source     TEXT        NOT NULL DEFAULT 'manual',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_draws_combo ON draws (n1, n2, n3, n4, n5, n6)`);
  await pool.query(`
    INSERT INTO draws (draw_no, draw_date, n1, n2, n3, n4, n5, n6, additional, source)
    VALUES (2423, '2026-06-15', 2, 3, 7, 11, 16, 27, 8, 'seed')
    ON CONFLICT (draw_no) DO NOTHING
  `);
}

// All draws, newest first.
async function getAllDraws() {
  const { rows } = await pool.query(
    `SELECT draw_no, draw_date, n1, n2, n3, n4, n5, n6, additional, source
       FROM draws
      ORDER BY draw_no DESC`
  );
  return rows.map((r) => ({
    drawNo: r.draw_no,
    date: r.draw_date,
    numbers: [r.n1, r.n2, r.n3, r.n4, r.n5, r.n6],
    additional: r.additional,
    source: r.source,
  }));
}

async function getDrawsPage(limit) {
  const [pageResult, countResult] = await Promise.all([
    pool.query(
      `SELECT draw_no, draw_date, n1, n2, n3, n4, n5, n6, additional, source
         FROM draws
        ORDER BY draw_no DESC
        LIMIT $1`,
      [limit]
    ),
    pool.query('SELECT COUNT(*)::int AS total FROM draws'),
  ]);
  return {
    draws: pageResult.rows.map((r) => ({
      drawNo: r.draw_no,
      date: r.draw_date,
      numbers: [r.n1, r.n2, r.n3, r.n4, r.n5, r.n6],
      additional: r.additional,
      source: r.source,
    })),
    total: countResult.rows[0].total,
  };
}

async function findExactDraw(nums) {
  const { rows } = await pool.query(
    `SELECT draw_no, draw_date
       FROM draws
      WHERE n1 = $1 AND n2 = $2 AND n3 = $3 AND n4 = $4 AND n5 = $5 AND n6 = $6
      LIMIT 1`,
    nums
  );
  return rows[0] || null;
}

async function insertDraw({ drawNo, date, numbers, additional, source }) {
  const n = [...numbers].sort((a, b) => a - b);
  const { rowCount } = await pool.query(
    `INSERT INTO draws (draw_no, draw_date, n1, n2, n3, n4, n5, n6, additional, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (draw_no) DO NOTHING`,
    [drawNo, date, n[0], n[1], n[2], n[3], n[4], n[5], additional ?? null, source || 'manual']
  );
  return { inserted: rowCount === 1 };
}

module.exports = { pool, waitForDb, initSchema, getAllDraws, getDrawsPage, findExactDraw, insertDraw };