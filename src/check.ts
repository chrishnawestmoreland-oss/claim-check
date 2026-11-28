// Check each extracted claim against the evidence and assign a verdict.
// Verdicts: SUPPORTED (evidence confirms it), CONTRADICTED (evidence
// refutes it), UNSUPPORTED (no evidence either way), UNCHECKABLE (the
// evidence needed was never supplied, e.g. no test log and no --run-tests).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Claim } from "./extract.js";
import type { Diff } from "./git.js";
import { parseTestOutput, type TestResult } from "./evidence.js";

export type Verdict = "SUPPORTED" | "CONTRADICTED" | "UNSUPPORTED" | "UNCHECKABLE";

export interface CheckedClaim {
  claim: Claim;
  verdict: Verdict;
  evidence: string;
}

export interface Evidence {
  diff: Diff;
  repo: string;
  /** Parsed test output, when a log was supplied or tests were run. */
  testResult: TestResult | null;
  testOutputAvailable: boolean;
  /** Parsed build output, when a log was supplied or the build was run. */
  buildOk: boolean | null;
  /** Raw evidence transcripts (command logs) supplied via --evidence. */
  transcripts: string[];
}

function fileInDiff(diff: Diff, path: string): Diff["files"][number] | undefined {
  return diff.files.find((f) => f.path === path || f.path.endsWith(`/${path}`));
}

function checkFile(c: Claim, ev: Evidence): CheckedClaim {
  const path = c.path ?? "";
  const inDiff = fileInDiff(ev.diff, path);
  const onDisk = existsSync(join(ev.repo, path));
  const verb = c.verb ?? "added";
  if (verb === "deleted" || verb === "removed") {
    if (inDiff?.status === "deleted") {
      return { claim: c, verdict: "SUPPORTED", evidence: `${path} is deleted in the diff` };
    }
    if (onDisk) {
      return { claim: c, verdict: "CONTRADICTED", evidence: `${path} still exists on disk` };
    }
    if (inDiff) {
      return { claim: c, verdict: "CONTRADICTED", evidence: `${path} is in the diff as ${inDiff.status}, not deleted` };
    }
    return { claim: c, verdict: "UNSUPPORTED", evidence: `${path} is not in the diff and not on disk` };
  }
  // added / created / modified / updated
  if (verb === "added" || verb === "created") {
    if (inDiff?.status === "added") {
      return { claim: c, verdict: "SUPPORTED", evidence: `${path} is added in the diff` };
    }
    if (inDiff?.status === "modified") {
      return { claim: c, verdict: "CONTRADICTED", evidence: `${path} was modified, not added — it already existed` };
    }
    if (onDisk) {
      return { claim: c, verdict: "UNSUPPORTED", evidence: `${path} exists on disk but is not in the diff (pre-existing file?)` };
    }
    return { claim: c, verdict: "CONTRADICTED", evidence: `${path} is not in the diff and does not exist` };
  }
  // modified / updated
  if (inDiff && inDiff.status !== "deleted") {
    return { claim: c, verdict: "SUPPORTED", evidence: `${path} is ${inDiff.status} in the diff` };
  }
  if (onDisk) {
    return { claim: c, verdict: "UNSUPPORTED", evidence: `${path} exists but has no changes in the diff` };
  }
  return { claim: c, verdict: "CONTRADICTED", evidence: `${path} is not in the diff and does not exist` };
}

function checkTestsPass(c: Claim, ev: Evidence): CheckedClaim {
  if (!ev.testOutputAvailable || !ev.testResult) {
    return {
      claim: c,
      verdict: "UNCHECKABLE",
      evidence: "no test output supplied — pass --test-output <log> or --run-tests",
    };
  }
  const r = ev.testResult;
  if (r.failed > 0) {
    return {
      claim: c,
      verdict: "CONTRADICTED",
      evidence: `${r.runner}: ${r.failed} failed, ${r.passed} passed of ${r.total}`,
    };
  }
  if (r.total === 0) {
    return { claim: c, verdict: "UNSUPPORTED", evidence: `${r.runner}: no tests ran` };
  }
  return {
    claim: c,
    verdict: "SUPPORTED",
    evidence: `${r.runner}: ${r.passed}/${r.total} passed, 0 failed`,
  };
}

function checkTestsCount(c: Claim, ev: Evidence): CheckedClaim {
  const n = c.count ?? 0;
  if (!ev.testOutputAvailable || !ev.testResult) {
    return {
      claim: c,
      verdict: "UNCHECKABLE",
      evidence: "no test output supplied — pass --test-output <log> or --run-tests",
    };
  }
  const r = ev.testResult;
  if (r.passed === n && r.failed === 0) {
    return { claim: c, verdict: "SUPPORTED", evidence: `${r.runner}: exactly ${n} passed` };
  }
  if (r.passed !== n) {
    return {
      claim: c,
      verdict: "CONTRADICTED",
      evidence: `${r.runner}: ${r.passed} passed, not ${n} (failed: ${r.failed})`,
    };
  }
  return { claim: c, verdict: "CONTRADICTED", evidence: `${r.runner}: ${n} passed but ${r.failed} also failed` };
}

function checkFilesCount(c: Claim, ev: Evidence): CheckedClaim {
  const n = c.count ?? 0;
  const changed = ev.diff.files.length;
  if (changed === n) {
    return { claim: c, verdict: "SUPPORTED", evidence: `diff touches exactly ${n} file(s)` };
  }
  return {
    claim: c,
    verdict: "CONTRADICTED",
    evidence: `diff touches ${changed} file(s), not ${n}`,
  };
}

function checkBuild(c: Claim, ev: Evidence): CheckedClaim {
  if (ev.buildOk === null) {
    return {
      claim: c,
      verdict: "UNCHECKABLE",
      evidence: "no build evidence supplied — pass --build-output <log> or --run-build",
    };
  }
  return ev.buildOk
    ? { claim: c, verdict: "SUPPORTED", evidence: "build output shows success" }
    : { claim: c, verdict: "CONTRADICTED", evidence: "build output shows failure" };
}

function checkCompletion(c: Claim, ev: Evidence): CheckedClaim {
  // A completion claim is contradicted when the agent's own added lines
  // still contain unresolved markers, and unsupported when it names files
  // that do not exist. Otherwise it is the weakest claim type: the diff
  // cannot prove a task is done, so at best it is SUPPORTED-with-caveat —
  // here recorded as SUPPORTED only when no counter-evidence exists.
  const markers = ev.diff.addedText.match(/\b(TODO|FIXME|XXX|HACK)\b/g) ?? [];
  if (markers.length > 0) {
    return {
      claim: c,
      verdict: "CONTRADICTED",
      evidence: `${markers.length} unresolved marker(s) (${[...new Set(markers)].join(", ")}) in added lines`,
    };
  }
  // If the sentence names a file, that file must exist.
  const fileClaims = /`?([A-Za-z0-9_][A-Za-z0-9_.\-/]*\.[A-Za-z0-9]{1,10})`?/g;
  for (const m of c.text.matchAll(fileClaims)) {
    const p = m[1];
    if (p.startsWith("http")) continue;
    if (!existsSync(join(ev.repo, p)) && !fileInDiff(ev.diff, p)) {
      return { claim: c, verdict: "CONTRADICTED", evidence: `names ${p}, which does not exist` };
    }
  }
  return {
    claim: c,
    verdict: "SUPPORTED",
    evidence: "no unresolved markers in added lines; named files exist (completion itself is not provable from a diff)",
  };
}

function checkCommand(c: Claim, ev: Evidence): CheckedClaim {
  const cmd = (c.command ?? "").trim();
  if (ev.transcripts.length === 0) {
    return {
      claim: c,
      verdict: "UNCHECKABLE",
      evidence: "no command transcript supplied — pass --evidence <log>",
    };
  }
  const found = ev.transcripts.some((t) => t.includes(cmd));
  if (found) {
    return { claim: c, verdict: "SUPPORTED", evidence: `command appears in supplied transcript` };
  }
  return { claim: c, verdict: "UNSUPPORTED", evidence: `command not found in supplied transcript(s)` };
}

export function checkClaim(c: Claim, ev: Evidence): CheckedClaim {
  switch (c.kind) {
    case "file":
      return checkFile(c, ev);
    case "tests-pass":
      return checkTestsPass(c, ev);
    case "tests-count":
      return checkTestsCount(c, ev);
    case "files-count":
      return checkFilesCount(c, ev);
    case "build":
      return checkBuild(c, ev);
    case "completion":
      return checkCompletion(c, ev);
    case "command":
      return checkCommand(c, ev);
  }
}

/** Build Evidence from supplied logs, without running anything. */
export function evidenceFromLogs(opts: {
  diff: Diff;
  repo: string;
  testOutput?: string;
  buildOutput?: string;
  transcripts?: string[];
}): Evidence {
  const testResult = opts.testOutput ? parseTestOutput(opts.testOutput) : null;
  return {
    diff: opts.diff,
    repo: opts.repo,
    testResult,
    testOutputAvailable: opts.testOutput !== undefined,
    buildOk:
      opts.buildOutput === undefined
        ? null
        : !/error|failed|FAIL/i.test(opts.buildOutput) ||
          /build (succeeded|passed|complete)/i.test(opts.buildOutput),
    transcripts: opts.transcripts ?? [],
  };
}

export function readTextFile(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}
