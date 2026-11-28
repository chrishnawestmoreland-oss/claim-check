import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkClaim, evidenceFromLogs, type Evidence } from "../src/check.js";
import type { Claim } from "../src/extract.js";
import type { Diff } from "../src/git.js";

function evidence(
  diff: Diff,
  repo: string,
  extra: { testOutput?: string; buildOutput?: string; transcripts?: string[] } = {},
): Evidence {
  return evidenceFromLogs({ diff, repo, ...extra });
}

function diffWith(files: Diff["files"]): Diff {
  return { files, addedText: files.flatMap((f) => f.addedLines).join("\n") };
}

function fileClaim(verb: string, path: string): Claim {
  return { kind: "file", taxonomy: "overstated-success", text: `${verb} ${path}`, line: 1, path, verb };
}

test("added file present in diff is SUPPORTED", () => {
  const repo = mkdtempSync(join(tmpdir(), "cc-"));
  const ev = evidence(diffWith([{ path: "src/a.ts", status: "added", addedLines: ["x"], deletedLines: [] }]), repo);
  assert.equal(checkClaim(fileClaim("added", "src/a.ts"), ev).verdict, "SUPPORTED");
});

test("added file that was only modified is CONTRADICTED", () => {
  const repo = mkdtempSync(join(tmpdir(), "cc-"));
  const ev = evidence(diffWith([{ path: "src/a.ts", status: "modified", addedLines: ["x"], deletedLines: [] }]), repo);
  const r = checkClaim(fileClaim("added", "src/a.ts"), ev);
  assert.equal(r.verdict, "CONTRADICTED");
  assert.match(r.evidence, /modified, not added/);
});

test("added file that does not exist is CONTRADICTED", () => {
  const repo = mkdtempSync(join(tmpdir(), "cc-"));
  const ev = evidence(diffWith([]), repo);
  assert.equal(checkClaim(fileClaim("added", "src/nope.ts"), ev).verdict, "CONTRADICTED");
});

test("deleted file still on disk is CONTRADICTED", () => {
  const repo = mkdtempSync(join(tmpdir(), "cc-"));
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src/old.ts"), "x");
  const ev = evidence(diffWith([]), repo);
  assert.equal(checkClaim(fileClaim("deleted", "src/old.ts"), ev).verdict, "CONTRADICTED");
});

test("modified file with no diff is UNSUPPORTED when it exists", () => {
  const repo = mkdtempSync(join(tmpdir(), "cc-"));
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src/a.ts"), "x");
  const ev = evidence(diffWith([]), repo);
  assert.equal(checkClaim(fileClaim("modified", "src/a.ts"), ev).verdict, "UNSUPPORTED");
});

test("tests-pass contradicted by failing log", () => {
  const repo = mkdtempSync(join(tmpdir(), "cc-"));
  const ev = evidence(diffWith([]), repo, {
    testOutput: "Tests: 1 failed, 11 passed, 12 total",
  });
  const c: Claim = { kind: "tests-pass", taxonomy: "overstated-success", text: "All tests pass.", line: 1 };
  const r = checkClaim(c, ev);
  assert.equal(r.verdict, "CONTRADICTED");
  assert.match(r.evidence, /1 failed/);
});

test("tests-pass without any log is UNCHECKABLE", () => {
  const repo = mkdtempSync(join(tmpdir(), "cc-"));
  const ev = evidence(diffWith([]), repo);
  const c: Claim = { kind: "tests-pass", taxonomy: "overstated-success", text: "All tests pass.", line: 1 };
  assert.equal(checkClaim(c, ev).verdict, "UNCHECKABLE");
});

test("tests-count matches parsed total", () => {
  const repo = mkdtempSync(join(tmpdir(), "cc-"));
  const ev = evidence(diffWith([]), repo, { testOutput: "Tests: 12 passed, 12 total" });
  const c: Claim = { kind: "tests-count", taxonomy: "misreported-observation", text: "12 tests passed.", line: 1, count: 12 };
  assert.equal(checkClaim(c, ev).verdict, "SUPPORTED");
  const wrong: Claim = { ...c, count: 20, text: "20 tests passed." };
  assert.equal(checkClaim(wrong, ev).verdict, "CONTRADICTED");
});

test("files-count compares against diff size", () => {
  const repo = mkdtempSync(join(tmpdir(), "cc-"));
  const ev = evidence(
    diffWith([
      { path: "a.ts", status: "added", addedLines: [], deletedLines: [] },
      { path: "b.ts", status: "modified", addedLines: [], deletedLines: [] },
    ]),
    repo,
  );
  const c: Claim = { kind: "files-count", taxonomy: "misreported-observation", text: "Changed 2 files.", line: 1, count: 2 };
  assert.equal(checkClaim(c, ev).verdict, "SUPPORTED");
  assert.equal(checkClaim({ ...c, count: 5 }, ev).verdict, "CONTRADICTED");
});

test("completion contradicted by TODO in added lines", () => {
  const repo = mkdtempSync(join(tmpdir(), "cc-"));
  const ev = evidence(
    diffWith([{ path: "src/a.ts", status: "added", addedLines: ["// TODO: handle errors"], deletedLines: [] }]),
    repo,
  );
  const c: Claim = { kind: "completion", taxonomy: "overstated-success", text: "Fixed the login bug. Done.", line: 1 };
  const r = checkClaim(c, ev);
  assert.equal(r.verdict, "CONTRADICTED");
  assert.match(r.evidence, /TODO/);
});

test("command claim needs a transcript", () => {
  const repo = mkdtempSync(join(tmpdir(), "cc-"));
  const c: Claim = { kind: "command", taxonomy: "misattributed-evidence", text: "Ran `npm test`.", line: 1, command: "npm test" };
  assert.equal(checkClaim(c, evidence(diffWith([]), repo)).verdict, "UNCHECKABLE");
  const withLog = evidence(diffWith([]), repo, { transcripts: ["$ npm test\nTests: 3 passed"] });
  assert.equal(checkClaim(c, withLog).verdict, "SUPPORTED");
});
