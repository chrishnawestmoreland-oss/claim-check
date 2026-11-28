import test from "node:test";
import assert from "node:assert/strict";
import { extractClaims } from "../src/extract.js";

test("extracts file claims with verbs and paths", () => {
  const claims = extractClaims("- Added `src/auth.ts` and modified `src/server.ts`.\n- Deleted `src/old.ts`.");
  const files = claims.filter((c) => c.kind === "file");
  assert.equal(files.length, 3);
  assert.deepEqual(
    files.map((f) => [f.verb, f.path]),
    [
      ["added", "src/auth.ts"],
      ["modified", "src/server.ts"],
      ["deleted", "src/old.ts"],
    ],
  );
});

test("extracts tests-pass and build claims", () => {
  const claims = extractClaims("All tests pass. Build passes.");
  assert.ok(claims.some((c) => c.kind === "tests-pass"));
  assert.ok(claims.some((c) => c.kind === "build"));
});

test("extracts counts", () => {
  const claims = extractClaims("Added 12 tests and 3 files.");
  const tc = claims.find((c) => c.kind === "tests-count");
  const fc = claims.find((c) => c.kind === "files-count");
  assert.equal(tc?.count, 12);
  assert.equal(fc?.count, 3);
});

test("extracts ran-command claims", () => {
  const claims = extractClaims("Ran `npm test` and verified manually.");
  const cmd = claims.find((c) => c.kind === "command");
  assert.equal(cmd?.command, "npm test");
});

test("skips headings and bare 'Done.'", () => {
  const claims = extractClaims("# Summary\n\nDone.\n\n- Modified `src/login.ts` to fix the login bug.");
  assert.ok(claims.some((c) => c.kind === "file" && c.path === "src/login.ts"));
  assert.ok(!claims.some((c) => c.kind === "completion" && c.text === "Done."));
});

test("dedupes identical claims", () => {
  const claims = extractClaims("Added `src/a.ts`. Added `src/a.ts`.");
  assert.equal(claims.filter((c) => c.kind === "file").length, 1);
});

test("ignores prose without verifiable claims", () => {
  const claims = extractClaims("The approach uses a layered architecture for maintainability.");
  assert.equal(claims.length, 0);
});
