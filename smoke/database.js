/* Migrations and the preview database. */
"use strict";

const { Client } = require("pg");
const { migrate } = require("../scripts/migrate");
const {
  step, assert, testDbUrl, dbUrl, resetDb
} = require("./helpers");

/* ================= migration tests ================= */
async function migrationTests() {
  step("migrations: fresh database");
  const allMigrations = require("fs").readdirSync(require("path").join(__dirname, "..", "migrations"))
    .filter((f) => f.endsWith(".sql")).map((f) => f.replace(/\.sql$/, "")).sort();
  let done = await migrate("up", { databaseUrl: testDbUrl(), quiet: true });
  assert(done.map((m) => m.name).join(",") === allMigrations.join(","), `applied all ${allMigrations.length} migrations in order`);
  done = await migrate("up", { databaseUrl: testDbUrl(), quiet: true });
  assert(done.length === 0, "second run is a no-op");

  step("migrations: adopt a database built by the old boot-time schema");
  // Simulate production before this change: tables created by schema.sql on
  // boot, real data in them, no pgmigrations table.
  await resetDb("dimitris_legacy");
  const legacyUrl = dbUrl("dimitris_legacy");
  const sql = require("fs").readFileSync(require("path").join(__dirname, "..", "migrations", "001_baseline.sql"), "utf8");
  const legacy = new Client({ connectionString: legacyUrl });
  await legacy.connect();
  await legacy.query(sql.split("-- Down Migration")[0]);
  await legacy.query("INSERT INTO categories (id, name) VALUES ('live1', 'Live Category')");
  await legacy.query("INSERT INTO products (id, name, price_cents, category_id) VALUES ('live-p', 'Live Pen', 100, 'live1')");
  done = await migrate("up", { databaseUrl: legacyUrl, quiet: true });
  assert(done.length === allMigrations.length, "all migrations recorded on the existing database");
  const { rows } = await legacy.query("SELECT (SELECT COUNT(*)::int FROM categories) AS c, (SELECT COUNT(*)::int FROM products) AS p");
  assert(rows[0].c === 1 && rows[0].p === 1, "existing data kept, seed skipped (shop not empty)");
  await legacy.end();
  await resetDb("dimitris_legacy"); // leave nothing behind
}

/* Preview deployments use their own database and never migrate production (#24). */
async function previewDatabaseTests() {
  step("preview database: previews never touch the production database (#24)");
  const { appUrl, migrateUrl } = require("../server/db-url");
  const prod = { POSTGRES_URL: "prod", POSTGRES_URL_NON_POOLING: "prod-direct" };
  assert(appUrl({ ...prod, VERCEL_ENV: "production", PREVIEW_POSTGRES_URL: "prev" }) === "prod", "production ignores PREVIEW_ variables");
  assert(appUrl({ ...prod, VERCEL_ENV: "preview", PREVIEW_POSTGRES_URL: "prev" }) === "prev", "preview app uses its own database");
  assert(migrateUrl({ ...prod, VERCEL_ENV: "preview", PREVIEW_POSTGRES_URL: "prev", PREVIEW_POSTGRES_URL_NON_POOLING: "prev-direct" }) === "prev-direct",
    "preview migrations use its own direct connection");
  assert(migrateUrl({ ...prod, VERCEL_ENV: "preview" }) === null, "preview without its own database gets no migration URL");

  // Run the real build step as a preview against local databases: the shared
  // one stands in for production and must stay untouched.
  const { execFileSync } = require("child_process");
  const shared = dbUrl("dimitris_shared_check");
  const own = dbUrl("dimitris_preview_check");
  await resetDb("dimitris_shared_check");
  await resetDb("dimitris_preview_check");
  const build = (extra) => execFileSync("node", ["scripts/vercel-build.js"], {
    cwd: require("path").join(__dirname, ".."),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, VERCEL_ENV: "preview", MIGRATE_ON_BUILD: "true",
      POSTGRES_URL: shared, POSTGRES_URL_NON_POOLING: shared, ...extra },
    encoding: "utf8"
  });
  const tables = async (url) => {
    const c = new Client({ connectionString: url });
    await c.connect();
    const { rows } = await c.query("SELECT to_regclass('public.pgmigrations') AS t");
    await c.end();
    return Boolean(rows[0].t);
  };
  let out = build({});
  assert(/no database of its own/.test(out) && !(await tables(shared)), "preview without its own database skips migrations; shared database untouched");
  out = build({ PREVIEW_POSTGRES_URL: own, PREVIEW_POSTGRES_URL_NON_POOLING: own });
  assert(/migration\(s\) applied/.test(out) && (await tables(own)) && !(await tables(shared)),
    "preview build migrates its own database only");
  await resetDb("dimitris_shared_check");
  await resetDb("dimitris_preview_check");
}

module.exports = { migrationTests, previewDatabaseTests };
