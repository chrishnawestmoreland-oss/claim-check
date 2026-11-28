// Minimal git access: diff vs a ref, worktree status, and file listing.
// Everything runs through `git -C <repo>`; no network, no writes.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export interface DiffFile {
  path: string;
  status: "added" | "modified" | "deleted" | "renamed";
  addedLines: string[];
  deletedLines: string[];
}

export interface Diff {
  files: DiffFile[];
  /** Added lines across all files (content only, no diff headers). */
  addedText: string;
}

export function runGit(repo: string, args: string[]): { ok: boolean; out: string } {
  try {
    const out = execFileSync("git", ["-C", repo, ...args], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 30_000,
    });
    return { ok: true, out };
  } catch (err) {
    const e = err as { stdout?: unknown; stderr?: unknown };
    const out =
      typeof e.stdout === "string" ? e.stdout : typeof e.stderr === "string" ? e.stderr : "";
    return { ok: false, out };
  }
}

export function isGitRepo(repo: string): boolean {
  return runGit(repo, ["rev-parse", "--git-dir"]).ok;
}

/** Parse a unified diff into per-file added/deleted lines. */
export function parseDiff(diffText: string): Diff {
  const files: DiffFile[] = [];
  let current: DiffFile | null = null;
  for (const line of diffText.split("\n")) {
    const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (m) {
      current = {
        path: m[2],
        status: "modified",
        addedLines: [],
        deletedLines: [],
      };
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith("new file mode")) current.status = "added";
    else if (line.startsWith("deleted file mode")) current.status = "deleted";
    else if (line.startsWith("rename from")) current.status = "renamed";
    else if (line.startsWith("+++ ") || line.startsWith("--- ")) continue;
    else if (line.startsWith("+")) current.addedLines.push(line.slice(1));
    else if (line.startsWith("-")) current.deletedLines.push(line.slice(1));
  }
  return {
    files,
    addedText: files.flatMap((f) => f.addedLines).join("\n"),
  };
}

/**
 * Diff of the agent's work: `since` ref vs HEAD plus uncommitted changes,
 * so both committed and dirty-tree work count as evidence.
 */
export function workDiff(repo: string, since?: string): Diff | null {
  const ref = since ?? "HEAD";
  // If `since` is given, diff since..HEAD; otherwise diff HEAD (uncommitted only).
  const committed = since ? runGit(repo, ["diff", `${since}..HEAD`, "--"]) : { ok: true, out: "" };
  const uncommitted = runGit(repo, ["diff", "HEAD", "--"]);
  const untracked = runGit(repo, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (!committed.ok && since) return null;
  if (!uncommitted.ok) return null;
  const diff = parseDiff((committed.out ?? "") + (uncommitted.out ?? ""));
  // Untracked files are new files: read them as added lines.
  if (untracked.ok && untracked.out) {
    for (const path of untracked.out.split("\0").filter(Boolean)) {
      // Untracked files are not in the index; read from disk instead.
      try {
        const text = readFileSync(`${repo}/${path}`, "utf8");
        diff.files.push({
          path,
          status: "added",
          addedLines: text.split("\n"),
          deletedLines: [],
        });
      } catch {
        // Binary or unreadable: record the file, skip its lines.
        diff.files.push({ path, status: "added", addedLines: [], deletedLines: [] });
      }
    }
  }
  diff.addedText = diff.files.flatMap((f) => f.addedLines).join("\n");
  return diff;
}

/** Run a command and capture combined output (used for --run-tests / --run-build). */
export function runCommand(
  repo: string,
  command: string,
  timeoutMs = 120_000,
): { ok: boolean; exitCode: number | null; out: string } {
  const isWin = process.platform === "win32";
  const res = spawnSync(isWin ? "cmd.exe" : "/bin/sh", [isWin ? "/c" : "-c", command], {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: timeoutMs,
    env: { ...process.env, NODE_TEST_RUNNER: undefined },
  });
  const out = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  return { ok: res.status === 0, exitCode: res.status, out };
}
