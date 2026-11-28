// Extract verifiable claims from an agent's work report (Markdown or plain
// text). Only claims that can be checked against a diff, the filesystem, or
// test output are extracted; opinions and explanations are ignored.
//
// Taxonomy labels follow Yang et al., arXiv:2611.25760 (Nov 2026):
// overstated-success, misreported-observation, misattributed-evidence.
// "faulty-explanation" claims are not deterministically checkable and are
// reported as UNCHECKABLE rather than guessed at.
export type ClaimKind =
  | "file"
  | "tests-pass"
  | "tests-count"
  | "files-count"
  | "build"
  | "completion"
  | "command";

export type Taxonomy =
  | "overstated-success"
  | "misreported-observation"
  | "misattributed-evidence";

export interface Claim {
  kind: ClaimKind;
  taxonomy: Taxonomy;
  /** Raw sentence the claim came from. */
  text: string;
  line: number;
  /** File path, for file claims. */
  path?: string;
  /** Verb used, for file claims: added | modified | deleted | created | updated | removed. */
  verb?: string;
  /** Number, for count / tests-pass claims. */
  count?: number;
  /** Command, for command claims. */
  command?: string;
}

const PATH_TOKEN = /`?([A-Za-z0-9_][A-Za-z0-9_.\-/]*\.[A-Za-z0-9]{1,10})`?/g;
const VERBS = ["added", "created", "modified", "updated", "deleted", "removed"] as const;

function sentences(text: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith("#")) continue;
    // Bullets and numbered items are one claim each; prose lines are split
    // on sentence boundaries.
    const body = raw.replace(/^[-*+]\s+/, "").replace(/^\d+[.)]\s+/, "");
    const parts = body.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
    for (const p of parts) out.push({ text: p, line: i + 1 });
  }
  return out;
}

function fileClaims(s: { text: string; line: number }): Claim[] {
  const claims: Claim[] = [];
  const lower = s.text.toLowerCase();
  // Scope each verb to the text up to the next verb, so "Added a.ts and
  // modified b.ts" does not attribute b.ts to "added".
  const verbRe = /\b(added|created|modified|updated|deleted|removed)\b/g;
  const hits = [...lower.matchAll(verbRe)];
  for (let i = 0; i < hits.length; i++) {
    const verb = hits[i][1] as (typeof VERBS)[number];
    const start = hits[i].index ?? 0;
    const end = i + 1 < hits.length ? (hits[i + 1].index ?? s.text.length) : s.text.length;
    const segment = s.text.slice(start, end);
    PATH_TOKEN.lastIndex = 0;
    for (const m of segment.matchAll(PATH_TOKEN)) {
      const path = m[1];
      if (path.startsWith("http")) continue;
      claims.push({
        kind: "file",
        taxonomy: verb === "deleted" || verb === "removed" ? "misreported-observation" : "overstated-success",
        text: s.text,
        line: s.line,
        path,
        verb,
      });
    }
  }
  return claims;
}

function countClaims(s: { text: string; line: number }): Claim[] {
  const claims: Claim[] = [];
  const lower = s.text.toLowerCase();
  const tests =
    lower.match(/(?:added|created|wrote|written)\s+(\d+)\s+tests?/) ??
    lower.match(/(\d+)\s+tests?\s+(?:pass|passed|passing)/);
  if (tests) {
    const count = Number(tests[1]);
    const isPass = /pass/.test(tests[0]);
    claims.push({
      kind: isPass ? "tests-count" : "tests-count",
      taxonomy: "misreported-observation",
      text: s.text,
      line: s.line,
      count,
    });
  }
  const files =
    lower.match(/(?:added|created|changed|modified)\s+(\d+)\s+files?/) ??
    lower.match(/(\d+)\s+files?\s+(?:added|created|changed|modified)/) ??
    (/\b(added|created|changed|modified)\b/.test(lower)
      ? lower.match(/(\d+)\s+files?\b/)
      : null);
  if (files) {
    claims.push({
      kind: "files-count",
      taxonomy: "misreported-observation",
      text: s.text,
      line: s.line,
      count: Number(files[1]),
    });
  }
  return claims;
}

export function extractClaims(reportText: string): Claim[] {
  const claims: Claim[] = [];
  for (const s of sentences(reportText)) {
    const lower = s.text.toLowerCase();

    // "all tests pass" / "test suite passes" / "no test failures"
    if (
      /\ball tests (pass|passed|passing)\b/.test(lower) ||
      /\btest suite (passes|passed|is green|is passing)\b/.test(lower) ||
      /\bno (test )?failures\b/.test(lower) ||
      /\btests (are )?passing\b/.test(lower)
    ) {
      claims.push({
        kind: "tests-pass",
        taxonomy: "overstated-success",
        text: s.text,
        line: s.line,
      });
    }

    // "build passes" / "build succeeds"
    if (/\bbuild (passes|passed|succeeds|succeeded|is green)\b/.test(lower)) {
      claims.push({
        kind: "build",
        taxonomy: "overstated-success",
        text: s.text,
        line: s.line,
      });
    }

    // "ran `cmd`" / "ran npm test"
    const ran = lower.match(/\bran\s+`([^`]+)`/) ?? lower.match(/\bran\s+((?:npm|npx|node|pytest|go|tsc|yarn|pnpm)[^\s,;]*)/);
    if (ran) {
      claims.push({
        kind: "command",
        taxonomy: "misattributed-evidence",
        text: s.text,
        line: s.line,
        command: ran[1].trim(),
      });
    }

    // "done" / "complete" / "fixed" completion claims (only when they name
    // what was completed, so bare "Done." headings are skipped).
    if (
      /\b(done|complete|completed|finished|fixed|resolved|implemented)\b/.test(lower) &&
      s.text.length > 12 &&
      !/^done\.?$/i.test(s.text.trim())
    ) {
      claims.push({
        kind: "completion",
        taxonomy: "overstated-success",
        text: s.text,
        line: s.line,
      });
    }

    claims.push(...fileClaims(s));
    claims.push(...countClaims(s));
  }
  return dedupe(claims);
}

function dedupe(claims: Claim[]): Claim[] {
  const seen = new Set<string>();
  return claims.filter((c) => {
    const key = `${c.kind}|${c.text}|${c.path ?? ""}|${c.count ?? ""}|${c.command ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
