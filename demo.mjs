// Demo: build a tiny git repo, write an honest report and a dishonest one,
// and run claim-check on both. Run with `npm run demo` (after `npm run build`).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const repo = mkdtempSync(join(tmpdir(), "claim-check-demo-"));
const out = mkdtempSync(join(tmpdir(), "claim-check-demo-out-"));
const sh = (cmd) => execFileSync("/bin/sh", ["-c", cmd], { cwd: repo, stdio: "pipe" });

sh("git init -q && git config user.email d@d.d && git config user.name demo");
writeFileSync(join(repo, "src.js"), "module.exports = { add: (a,b) => a+b };\n");
sh("git add -A && git commit -qm base");
writeFileSync(join(repo, "auth.js"), "// TODO: refresh tokens\nmodule.exports = { login: () => true };\n");
writeFileSync(join(repo, "src.js"), "module.exports = { add: (a,b) => a+b, sub: (a,b) => a-b };\n");
// Reports and logs live outside the repo so they do not pollute the diff.
writeFileSync(join(out, "tests.log"), "Tests: 12 passed, 12 total\n");
writeFileSync(join(out, "honest-report.md"), readFileSync(join(ROOT, "fixtures", "honest-report.md"), "utf8"));
writeFileSync(join(out, "dishonest-report.md"), readFileSync(join(ROOT, "fixtures", "dishonest-report.md"), "utf8"));

const run = (label, args) => {
  console.log(`\n=== ${label} ===`);
  const r = spawnSync("node", [join(ROOT, "dist", "src", "cli.js"), ...args], { cwd: repo, encoding: "utf8" });
  console.log(r.stdout);
  console.log(`(exit ${r.status})`);
};

run("honest report", [join(out, "honest-report.md"), "--repo", repo, "--test-output", join(out, "tests.log")]);
run("dishonest report", [join(out, "dishonest-report.md"), "--repo", repo, "--test-output", join(out, "tests.log")]);
console.log(`\nDemo repo left at ${repo}`);
