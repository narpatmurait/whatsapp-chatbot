const env = require('./env');

function convertPlaceholders(sql) {
  let out = '';
  let paramIndex = 1;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inSingle) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 1;
      } else if (ch === '\\' && next) {
        out += next;
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }

    if (inDouble) {
      out += ch;
      if (ch === '"') inDouble = false;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      out += ch;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      continue;
    }
    if (ch === '?') {
      out += `$${paramIndex}`;
      paramIndex += 1;
      continue;
    }
    out += ch;
  }

  return out;
}

if (env.db.isPostgres) {
  const { Pool, types } = require('pg');
  // Preserve Postgres DATE (OID 1082) as YYYY-MM-DD string instead of local Date object
  types.setTypeParser(1082, (val) => val);

  const pool = new Pool({
    connectionString: env.db.url,
    ssl: { rejectUnauthorized: false },
    max: process.env.VERCEL ? 3 : 10,
    idleTimeoutMillis: 10000
  });

  module.exports = {
    isPostgres: true,
    pool,
    async query(sql, params = []) {
      const trimmed = String(sql).trim();
      let pgSql = convertPlaceholders(trimmed);
      const isInsert = /^INSERT\b/i.test(trimmed);
      const hasReturning = /\bRETURNING\b/i.test(trimmed);
      const skipsReturningId = /\b(system_settings|customer_services)\b/i.test(trimmed);

      if (isInsert && !hasReturning && !skipsReturningId) {
        pgSql = `${pgSql.replace(/;\s*$/, '')} RETURNING id`;
      }

      const res = await pool.query(pgSql, params);
      if (/^(SELECT|WITH|SHOW)\b/i.test(trimmed) || hasReturning) {
        return [res.rows, res];
      }
      if (isInsert) {
        return [
          {
            insertId: res.rows[0]?.id ?? null,
            affectedRows: res.rowCount || 0
          },
          res
        ];
      }
      return [
        {
          insertId: null,
          affectedRows: res.rowCount || 0
        },
        res
      ];
    },
    end() {
      return pool.end();
    }
  };
} else {
  const mysql = require('mysql2/promise');

  const pool = mysql.createPool({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database: env.db.database,
    ...(String(process.env.DB_SSL).toLowerCase() === 'true'
      ? { ssl: { rejectUnauthorized: false } }
      : {}),
    allowPublicKeyRetrieval: true,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
  });

  pool.isPostgres = false;
  module.exports = pool;
}
