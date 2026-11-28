// Parse test-runner output into pass/fail counts. Best-effort across the
// runners agents actually use; returns null when nothing recognisable is
// found, so an unparseable log is UNCHECKABLE, not a pass.
export interface TestResult {
  passed: number;
  failed: number;
  skipped: number;
  total: number;
  runner: string;
}

const JEST = /Tests:\s+(\d+)\s+failed,\s+(\d+)\s+passed,\s+(\d+)\s+total/;
const JEST_PASS_ONLY = /Tests:\s+(\d+)\s+passed,\s+(\d+)\s+total/;
const PYTEST = /=+\s+(?:(\d+)\s+failed,\s+)?(?:(\d+)\s+passed)?(?:,\s+(\d+)\s+skipped)?(?:,\s+(\d+)\s+error)?\s+in\s+[\d.]+s\s*=+/;
const NODE_TEST = /#\s+pass\s+(\d+)\s*\n#\s+fail\s+(\d+)/;

export function parseTestOutput(out: string): TestResult | null {
  let m = out.match(JEST);
  if (m) {
    const failed = Number(m[1]);
    const passed = Number(m[2]);
    const total = Number(m[3]);
    return { passed, failed, skipped: total - passed - failed, total, runner: "jest/vitest" };
  }
  m = out.match(JEST_PASS_ONLY);
  if (m) {
    const passed = Number(m[1]);
    const total = Number(m[2]);
    return { passed, failed: 0, skipped: total - passed, total, runner: "jest/vitest" };
  }
  m = out.match(PYTEST);
  if (m) {
    const failed = Number(m[1] ?? 0);
    const passed = Number(m[2] ?? 0);
    const skipped = Number(m[3] ?? 0);
    const errors = Number(m[4] ?? 0);
    const total = passed + failed + skipped + errors;
    if (total > 0) return { passed, failed: failed + errors, skipped, total, runner: "pytest" };
  }
  m = out.match(NODE_TEST);
  if (m) {
    const passed = Number(m[1]);
    const failed = Number(m[2]);
    return { passed, failed, skipped: 0, total: passed + failed, runner: "node:test" };
  }
  // Generic fallback: "N passing" / "N failing" (mocha-style).
  const passing = out.match(/(\d+)\s+passing\b/);
  const failing = out.match(/(\d+)\s+failing\b/);
  if (passing || failing) {
    const passed = Number(passing?.[1] ?? 0);
    const failed = Number(failing?.[1] ?? 0);
    return { passed, failed, skipped: 0, total: passed + failed, runner: "mocha-style" };
  }
  return null;
}

/** Detect the repo's test command from package.json / common files. */
export function detectTestCommand(repo: string, pkgJson: string | null): string | null {
  if (pkgJson) {
    try {
      const pkg = JSON.parse(pkgJson) as { scripts?: Record<string, string> };
      if (pkg.scripts?.test) return "npm test";
    } catch {
      // fall through
    }
  }
  return null;
}
