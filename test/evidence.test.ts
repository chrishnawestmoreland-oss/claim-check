import test from "node:test";
import assert from "node:assert/strict";
import { parseTestOutput } from "../src/evidence.js";
import { redact } from "../src/redact.js";

test("parses jest summary", () => {
  const r = parseTestOutput("Tests:       2 failed, 12 passed, 14 total\n");
  assert.deepEqual(r, { passed: 12, failed: 2, skipped: 0, total: 14, runner: "jest/vitest" });
});

test("parses jest pass-only summary", () => {
  const r = parseTestOutput("Tests:       12 passed, 12 total\n");
  assert.equal(r?.passed, 12);
  assert.equal(r?.failed, 0);
});

test("parses pytest summary", () => {
  const r = parseTestOutput("================ 2 failed, 10 passed in 1.23s ================\n");
  assert.equal(r?.runner, "pytest");
  assert.equal(r?.passed, 10);
  assert.equal(r?.failed, 2);
});

test("parses node:test summary", () => {
  const r = parseTestOutput("# pass 23\n# fail 1\n# cancelled 0\n");
  assert.equal(r?.runner, "node:test");
  assert.equal(r?.passed, 23);
  assert.equal(r?.failed, 1);
});

test("returns null for unparseable output", () => {
  assert.equal(parseTestOutput("hello world, no numbers here"), null);
});

test("redacts secrets", () => {
  const out = redact("key sk-abc1234567890 and token ghp_abcdefghij1234567890 done");
  assert.ok(!out.includes("sk-abc1234567890"));
  assert.ok(!out.includes("ghp_abcdefghij1234567890"));
  assert.ok(out.includes("[REDACTED]"));
  assert.ok(out.includes("done"));
});
