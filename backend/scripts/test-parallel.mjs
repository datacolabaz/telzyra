#!/usr/bin/env node
// Runs the test suite in parallel shards, each with its own disposable database (telzyra_test_1, _2, …).
import { spawn } from "node:child_process";
import pg from "pg";

const shards = Number(process.env.SHARDS ?? 3);
const base = process.env.TEST_DATABASE_URL ?? "postgresql://telzyra:telzyra@localhost:54329/telzyra_test";
const admin = new pg.Client({ connectionString: base.replace(/\/[^/]+$/, "/postgres") });
await admin.connect();
const name = new URL(base).pathname.slice(1);
for (let i = 1; i <= shards; i++) {
  const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [`${name}_${i}`]);
  if (!rowCount) await admin.query(`CREATE DATABASE "${name}_${i}"`);
}
await admin.end();
const codes = await Promise.all(
  Array.from({ length: shards }, (_, k) => k + 1).map(
    (i) =>
      new Promise((resolve) => {
        const p = spawn(process.execPath, ["node_modules/vitest/vitest.mjs", "run", `--shard=${i}/${shards}`, ...process.argv.slice(2)], { env: { ...process.env, TEST_DATABASE_URL: `${base}_${i}` } });
        let out = "";
        p.stdout.on("data", (d) => (out += d));
        p.stderr.on("data", (d) => (out += d));
        p.on("close", (code) => {
          console.log(`\n── shard ${i}/${shards} ──\n${out}`);
          resolve(code ?? 1);
        });
      }),
  ),
);
process.exit(codes.some(Boolean) ? 1 : 0);
