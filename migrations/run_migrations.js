const fs = require('fs');
const path = require('path');
const env = require('../config/env');

async function runPostgresMigrations() {
  const { Client } = require('pg');
  const client = new Client({
    connectionString: env.db.url,
    ssl: { rejectUnauthorized: false }
  });
  await client.connect();
  try {
    const sqlPath = path.join(__dirname, 'postgres_schema.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    console.log('Running PostgreSQL schema migration: postgres_schema.sql...');
    await client.query(sql);
    console.log('PostgreSQL schema and defaults executed successfully.');
  } finally {
    await client.end();
  }
}

async function runMysqlMigrations() {
  const mysql = require('mysql2/promise');
  const connection = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    allowPublicKeyRetrieval: true,
    multipleStatements: true
  });

  try {
    const migrationsDir = __dirname;
    const sqlFiles = fs
      .readdirSync(migrationsDir)
      .filter((file) => file.endsWith('.sql') && file !== 'postgres_schema.sql')
      .sort();

    for (const file of sqlFiles) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      console.log(`Running migration: ${file}...`);
      await connection.query(sql);
      console.log(`Completed: ${file}`);
    }

    console.log('All migrations and seed data executed successfully.');
  } finally {
    await connection.end();
  }
}

async function runMigrations() {
  if (env.db.isPostgres) {
    return runPostgresMigrations();
  }
  return runMysqlMigrations();
}

runMigrations().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
