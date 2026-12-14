import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = dirname(fileURLToPath(import.meta.url));
const password = process.env.DB_PASSWORD;
if (!password) {
  console.error('DB_PASSWORD required');
  process.exit(1);
}

// Direct db.* host is IPv6-only here; shared pooler is IPv4.
// Pooler host cluster index (aws-1) was discovered — not always aws-0.
const candidates = [
  `postgresql://postgres.umlehlmmhcxzvorwrasx:${password}@aws-1-eu-west-1.pooler.supabase.com:5432/postgres`,
  `postgresql://postgres:${password}@aws-1-eu-west-1.pooler.supabase.com:5432/postgres`,
];

async function connect() {
  let lastErr;
  for (const cs of candidates) {
    const c = new pg.Client({
      connectionString: cs,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 15000,
    });
    try {
      await c.connect();
      console.log('Connected via', cs.replace(/:[^:@]+@/, ':***@'));
      return c;
    } catch (e) {
      lastErr = e;
      console.log('Failed host:', cs.split('@')[1], '→', e.message);
      try { await c.end(); } catch { /* ignore */ }
    }
  }
  throw lastErr;
}

const files = ['0001_init.sql', '0002_admin.sql', '0003_payments.sql', '0004_payment_logs.sql', '0005_push_tokens.sql'];

function splitStatements(sql) {
  // Split on top-level semicolons; ignore those inside --, /* */, $$, and '…'.
  const parts = [];
  let current = '';
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Line comment
    if (ch === '-' && next === '-') {
      const nl = sql.indexOf('\n', i);
      const end = nl === -1 ? n : nl;
      current += sql.slice(i, end);
      i = end;
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      const close = sql.indexOf('*/', i + 2);
      const end = close === -1 ? n : close + 2;
      current += sql.slice(i, end);
      i = end;
      continue;
    }

    // Dollar-quoted body ($$ … $$ or $tag$ … $tag$)
    if (ch === '$') {
      const m = sql.slice(i).match(/^\$[A-Za-z_]*\$/);
      if (m) {
        const tag = m[0];
        const close = sql.indexOf(tag, i + tag.length);
        const end = close === -1 ? n : close + tag.length;
        current += sql.slice(i, end);
        i = end;
        continue;
      }
    }

    // Single-quoted string (with '' escape)
    if (ch === "'") {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === "'" && sql[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          j++;
          break;
        }
        j++;
      }
      current += sql.slice(i, j);
      i = j;
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      let j = i + 1;
      while (j < n && sql[j] !== '"') j++;
      if (j < n) j++;
      current += sql.slice(i, j);
      i = j;
      continue;
    }

    // Statement separator
    if (ch === ';') {
      const stmt = current.trim();
      if (stmt && /create|alter|insert|drop|update|delete|select|grant|revoke/i.test(stmt)) {
        parts.push(stmt + ';');
      }
      current = '';
      i++;
      continue;
    }

    current += ch;
    i++;
  }

  const tail = current.trim();
  if (tail && /create|alter|insert|drop|update|delete|select|grant|revoke/i.test(tail)) {
    parts.push(tail);
  }
  return parts;
}

try {
  const client = await connect();

  for (const file of files) {
    const sql = readFileSync(join(__dirname, '..', 'supabase', 'migrations', file), 'utf8');
    console.log(`Applying ${file}...`);
    const stmts = splitStatements(sql);
    let ok = 0;
    for (const [idx, stmt] of stmts.entries()) {
      try {
        await client.query(stmt);
        ok++;
      } catch (e) {
        const msg = e.message || '';
        // Idempotent re-runs: objects already exist, or DROP targets are gone.
        if (msg.includes('already exists') || (stmt.trimStart().toLowerCase().startsWith('drop') && msg.includes('does not exist'))) {
          ok++;
          continue;
        }
        console.error(`  FAIL stmt #${idx + 1}:`, msg);
        console.error('  Statement head:', stmt.slice(0, 120).replace(/\s+/g, ' '));
        throw e;
      }
    }
    console.log(`  OK: ${file} (${ok}/${stmts.length} statements)`);
  }

  const { rows } = await client.query(`
    select table_name from information_schema.tables
    where table_schema = 'public'
    order by table_name
  `);
  console.log('\nPublic tables:');
  for (const r of rows) console.log(' -', r.table_name);
  await client.end();
} catch (e) {
  console.error('Migration failed:', e.message);
  process.exitCode = 1;
}
