// Secret redaction for anything claim-check prints. Report files and test
// output can contain keys; never echo them back verbatim.
const PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{8,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /gho_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  /(?<=api[_-]?key["'\s:=]+)["'][^"'\s]{8,}["']/gi,
  /(?<=token["'\s:=]+)["'][^"'\s]{8,}["']/gi,
  /(?<=password["'\s:=]+)["'][^"'\s]{4,}["']/gi,
];

export function redact(text: string): string {
  let out = text;
  for (const p of PATTERNS) {
    p.lastIndex = 0;
    out = out.replace(p, "[REDACTED]");
  }
  return out;
}
