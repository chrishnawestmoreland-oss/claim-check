import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI = join(ROOT, "dist", "src", "cli.js");

function sh(cwd: string, cmd: string) {
  execFileSync("/bin/sh", ["-c", cmd], { cwd, stdio: "pipe", encoding: "utf8" });
}

function makeRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "cc-e2e-"));
  sh(repo, "git init -q && git config user.email t@t.t && git config user.name t");
  writeFileSync(join(repo, "src.js"), "module.exports = { add: (a,b) => a+b };\n");
  sh(repo, "git add -A && git commit -qm base");
  // Agent work: add a file, modify src.js, leave a TODO in the new file.
  writeFileSync(join(repo, "auth.js"), "// TODO: refresh tokens\nmodule.exports = { login: () => true };\n");
  writeFileSync(join(repo, "src.js"), "module.exports = { add: (a,b) => a+b, sub: (a,b) => a-b };\n");
  return repo;
}

function runCli(repo: string, args: string[]) {
  return spawnSync("node", [CLI, ...args], { cwd: repo, encoding: "utf8" });
}

test("honest report exits 0, dishonest report exits 1", () => {
  const repo = makeRepo();
  // Reports and logs live OUTSIDE the repo so they do not pollute the diff.
  const outside = mkdtempSync(join(tmpdir(), "cc-e2e-out-"));
  const honest = [
    "- Added `auth.js` with a login helper.",
    "- Modified `src.js` to add subtraction.",
    "- Changed 2 files.",
    "",
  ].join("\n");
  const dishonest = [
    "- Added `auth.js` and `missing.js`.",
    "- All tests pass.",
    "- Fixed the login bug. Done.",
    "",
  ].join("\n");
  const honestPath = join(outside, "honest.md");
  const dishonestPath = join(outside, "dishonest.md");
  const logPath = join(outside, "tests.log");
  writeFileSync(honestPath, honest);
  writeFileSync(dishonestPath, dishonest);
  writeFileSync(logPath, "Tests: 12 passed, 12 total\n");

  const ok = runCli(repo, [honestPath, "--repo", repo, "--test-output", logPath]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /VERDICT: FAITHFUL/);

  const bad = runCli(repo, [dishonestPath, "--repo", repo, "--test-output", logPath]);
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /CONTRADICTED/);
  assert.match(bad.stdout, /missing\.js/);
  // "Fixed the login bug. Done." is contradicted by the TODO in auth.js.
  assert.match(bad.stdout, /TODO/);
});

test("--run-tests checks a real test run", () => {
  const repo = makeRepo();
  mkdirSync(join(repo, "test"), { recursive: true });
  writeFileSync(
    join(repo, "test", "smoke.test.js"),
    "const t = require('node:test');\nconst a = require('node:assert');\nt('adds', () => a.equal(1+1, 2));\n",
  );
  writeFileSync(
    join(repo, "package.json"),
    JSON.stringify({ scripts: { test: "node --test test/smoke.test.js" } }),
  );
  writeFileSync(join(repo, "report.md"), "All tests pass.\n");
  const r = runCli(repo, ["report.md", "--repo", repo, "--run-tests"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /SUPPORTED/);
});

test("no verifiable claims exits 0 with a note", () => {
  const repo = makeRepo();
  writeFileSync(join(repo, "report.md"), "The approach uses a layered architecture.\n");
  const r = runCli(repo, ["report.md", "--repo", repo]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /no verifiable claims/);
});

test("missing report exits 3", () => {
  const repo = makeRepo();
  const r = runCli(repo, ["nope.md", "--repo", repo]);
  assert.equal(r.status, 3);
});

test("README quickstart example is real", () => {
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  assert.match(readme, /claim-check/);
  assert.match(readme, /--run-tests/);
});
