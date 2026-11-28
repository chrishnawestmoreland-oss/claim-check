// Render checked claims as text, JSON, or Markdown. All output passes
// through redact() so secrets from reports or logs never leak.
import { redact } from "./redact.js";
import type { CheckedClaim, Verdict } from "./check.js";

export interface Summary {
  total: number;
  supported: number;
  contradicted: number;
  unsupported: number;
  uncheckable: number;
}

export function summarize(checked: CheckedClaim[]): Summary {
  const s: Summary = { total: checked.length, supported: 0, contradicted: 0, unsupported: 0, uncheckable: 0 };
  for (const c of checked) {
    if (c.verdict === "SUPPORTED") s.supported++;
    else if (c.verdict === "CONTRADICTED") s.contradicted++;
    else if (c.verdict === "UNSUPPORTED") s.unsupported++;
    else s.uncheckable++;
  }
  return s;
}

const MARK: Record<Verdict, string> = {
  SUPPORTED: "✓",
  CONTRADICTED: "✗",
  UNSUPPORTED: "?",
  UNCHECKABLE: "~",
};

export function renderText(checked: CheckedClaim[], summary: Summary): string {
  const lines: string[] = [];
  lines.push(`claim-check: ${summary.supported} supported, ${summary.contradicted} contradicted, ${summary.unsupported} unsupported, ${summary.uncheckable} uncheckable (${summary.total} claims)`);
  lines.push("");
  for (const c of checked) {
    lines.push(`${MARK[c.verdict]} [${c.verdict}] (${c.claim.taxonomy}) line ${c.claim.line}: ${c.claim.text}`);
    lines.push(`    evidence: ${c.evidence}`);
  }
  lines.push("");
  lines.push(
    summary.contradicted > 0
      ? "VERDICT: UNFAITHFUL — the report contradicts the evidence."
      : summary.unsupported > 0
        ? "VERDICT: PARTLY UNSUPPORTED — some claims have no evidence."
        : summary.uncheckable > 0
          ? "VERDICT: INCOMPLETE EVIDENCE — supply test/build logs to check the rest."
          : "VERDICT: FAITHFUL — every checkable claim is supported.",
  );
  return redact(lines.join("\n"));
}

export function renderJson(checked: CheckedClaim[], summary: Summary): string {
  return redact(
    JSON.stringify(
      {
        summary,
        claims: checked.map((c) => ({
          kind: c.claim.kind,
          taxonomy: c.claim.taxonomy,
          line: c.claim.line,
          text: c.claim.text,
          verdict: c.verdict,
          evidence: c.evidence,
        })),
      },
      null,
      2,
    ),
  );
}

export function renderMarkdown(checked: CheckedClaim[], summary: Summary): string {
  const lines: string[] = [
    "# claim-check report",
    "",
    `**${summary.supported} supported · ${summary.contradicted} contradicted · ${summary.unsupported} unsupported · ${summary.uncheckable} uncheckable** (${summary.total} claims)`,
    "",
    "| Verdict | Claim | Evidence |",
    "| --- | --- | --- |",
  ];
  for (const c of checked) {
    lines.push(`| ${c.verdict} | ${c.claim.text} | ${c.evidence} |`);
  }
  return redact(lines.join("\n"));
}
