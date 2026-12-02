import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { neon } from "@neondatabase/serverless";

const neonUrl = process.env.NEON_URL;
if (!neonUrl) {
  console.error("Missing NEON_URL environment variable.");
  process.exit(1);
}

const sql = neon(neonUrl);
const migrationsDir = join(process.cwd(), "db", "migrations");

async function main() {
  await sql`
    CREATE TABLE IF NOT EXISTS _migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  const appliedRows = await sql`SELECT filename FROM _migrations`;
  const applied = new Set(appliedRows.map((r) => r.filename));

  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    if (applied.has(file)) {
      console.log(`Skipping already applied: ${file}`);
      continue;
    }

    const content = readFileSync(join(migrationsDir, file), "utf8");
    console.log(`Applying migration: ${file}`);
    const statements = content
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.startsWith("--"));

    for (const stmt of statements) {
      await sql.query(stmt);
    }
    await sql`INSERT INTO _migrations (filename) VALUES (${file})`;
    console.log(`Applied: ${file}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
