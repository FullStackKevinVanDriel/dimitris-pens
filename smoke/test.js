/* Dimitris Pens — smoke test (API + browser).
 *
 * Requires: POSTGRES_URL (or DATABASE_URL) pointing at a Postgres the test
 * may wipe (it drops/creates a `dimitris_test` database), and a running
 * server spawned by this script itself.
 *
 *   POSTGRES_URL=postgres://postgres:penstest@localhost:5432/postgres node smoke/test.js
 *
 * Watch it in real Chrome:  SMOKE_CHANNEL=chrome SMOKE_HEADED=1 (npm run smoke:chrome)
 * The server gets throwaway secrets (test admin password + random PII key),
 * so no .env is needed.
 *
 * Fails loudly: any failed assertion throws and exits non-zero.
 */
"use strict";

const {
  startFakeResend, startFakeGitHub, step, stepCount, resetTestDb, startServer, stopServer
} = require("./helpers");
const { migrationTests, previewDatabaseTests } = require("./database");
const { apiTests } = require("./api");
const { orderTests } = require("./api-orders");
const { browserTests } = require("./browser");
const { adminTests } = require("./browser-admin");

async function run() {
  if (!process.env.POSTGRES_URL && !process.env.DATABASE_URL) {
    throw new Error("Set POSTGRES_URL (a Postgres this test may wipe via dimitris_test db).");
  }
  step("reset test database");
  await resetTestDb();
  startFakeResend();
  startFakeGitHub();
  await migrationTests();
  await previewDatabaseTests();
  await startServer();
  try {
    await orderTests(await apiTests());
    await adminTests(await browserTests());
  } finally {
    stopServer();
  }
  console.log(`\nALL ${stepCount()} STEPS PASSED`);
}

run().catch((e) => {
  stopServer();
  console.error("\nSMOKE TEST FAILED:", e.message);
  process.exit(1);
});
