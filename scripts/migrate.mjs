#!/usr/bin/env node
/**
 * Aplica as migrations SQL de ./migrations em ordem alfabética.
 * - Cada arquivo roda dentro de uma transação (tudo ou nada).
 * - As migrations aplicadas ficam registradas em `app_migrations` (nome + checksum).
 * - Um advisory lock impede execuções concorrentes.
 *
 * Uso: npm run db:migrate            (aplica pendentes)
 *      npm run db:migrate -- --status (lista situação)
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import dotenv from "dotenv";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const f of [".env.local", ".env"]) {
  const p = path.join(root, f);
  if (!process.env.DATABASE_URL && existsSync(p)) dotenv.config({ path: p, quiet: true });
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL não definida.");
  process.exit(1);
}

const dir = path.join(root, "migrations");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const statusOnly = process.argv.includes("--status");

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("select pg_advisory_lock(842001)");
  await client.query(`create table if not exists app_migrations (
    name text primary key,
    checksum text not null,
    applied_at timestamptz not null default now()
  )`);
  const applied = new Map((await client.query("select name, checksum from app_migrations")).rows.map((r) => [r.name, r.checksum]));

  for (const file of files) {
    const sqlText = readFileSync(path.join(dir, file), "utf8");
    const checksum = createHash("sha256").update(sqlText).digest("hex");
    if (applied.has(file)) {
      const changed = applied.get(file) !== checksum;
      console.log(`✔ ${file}${changed ? "  (ATENÇÃO: arquivo alterado após aplicação)" : ""}`);
      continue;
    }
    if (statusOnly) {
      console.log(`• ${file} (pendente)`);
      continue;
    }
    process.stdout.write(`→ aplicando ${file} … `);
    await client.query("begin");
    try {
      await client.query(sqlText.replaceAll("--> statement-breakpoint", ""));
      await client.query("insert into app_migrations (name, checksum) values ($1, $2)", [file, checksum]);
      await client.query("commit");
      console.log("ok");
    } catch (e) {
      await client.query("rollback");
      console.log("FALHOU");
      throw e;
    }
  }
} finally {
  await client.query("select pg_advisory_unlock(842001)").catch(() => {});
  await client.end();
}
