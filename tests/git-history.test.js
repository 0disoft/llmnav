import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { getFileHistory } from "../src/git-history.js";
import { fingerprintFile } from "../src/evidence-files.js";

async function temporary(context) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-history-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
function git(root, ...args) {
  const result = spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=.no-hooks", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd: root, encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
test("file history handles unborn repositories, same-HEAD changes, staging, renames and deletion", async context => {
  const root = await temporary(context);
  git(root, "init", "-q");
  const file = "한글[1].ts";
  await writeFile(path.join(root, file), "one\n");
  const unborn = await getFileHistory(root, file);
  assert.equal(unborn.head, null);
  assert.equal(unborn.lastChange, null);
  assert.equal(unborn.dirty.untracked, true);
  git(root, "add", "."); git(root, "commit", "-qm", "first");
  const committed = await getFileHistory(root, file);
  assert.equal(committed.lastChange.commit, git(root, "rev-parse", "HEAD"));
  assert.deepEqual(committed.dirty, { staged: false, unstaged: false, untracked: false });
  await writeFile(path.join(root, file), "two\n");
  const edited = await getFileHistory(root, file);
  assert.equal(edited.head, committed.head);
  assert.equal(edited.dirty.unstaged, true);
  assert.notEqual(edited.worktreeHash, committed.worktreeHash);
  git(root, "add", ".");
  const staged = await getFileHistory(root, file);
  assert.equal(staged.dirty.staged, true);
  assert.notEqual(staged.indexHash, committed.indexHash);
  assert.equal(staged.dirty.unstaged, false);
  git(root, "commit", "-qm", "second");
  git(root, "mv", file, "renamed.ts"); git(root, "commit", "-qm", "rename");
  assert.equal((await getFileHistory(root, "renamed.ts")).lastChange.commit, git(root, "rev-parse", "HEAD"));
  await rm(path.join(root, "renamed.ts"));
  assert.equal((await getFileHistory(root, "renamed.ts")).worktreeHash, null);
});
test("deepening a shallow clone refreshes file history without moving HEAD", async t => {
  const origin = await temporary(t);
  const clone = await temporary(t);
  git(origin, "init", "-q");
  for (const file of ["base.ts", "target.ts", "other.ts"]) {
    await writeFile(path.join(origin, file), file);
    git(origin, "add", file);
    git(origin, "commit", "-qm", file);
  }
  git(origin, "clone", "-q", "--depth=1", pathToFileURL(origin).href, clone);
  const first = await getFileHistory(clone, "target.ts");
  assert.equal(first.historyComplete, false);
  assert.equal(first.lastChange.commit, first.head);
  git(clone, "fetch", "-q", "--deepen=1");
  const deeper = await getFileHistory(clone, "target.ts");
  assert.equal(deeper.head, first.head);
  assert.equal(deeper.historyComplete, false);
  assert.equal(deeper.lastChange.commit, git(origin, "rev-parse", "HEAD~1"));
});

test("history does not mistake cancellation or a missing executable for a non-Git folder", async t => {
  const root = await temporary(t);
  const gitCommand = path.join(root, "not a git repository", "git");
  await assert.rejects(getFileHistory(root, "a.ts", { gitCommand }), { code: "ENOENT" });
  const reason = Object.assign(new Error("fatal: not a git repository"), { exitCode: 128 });
  const controller = new AbortController();
  const pending = getFileHistory(root, "a.ts", { signal: controller.signal });
  controller.abort(reason);
  await assert.rejects(pending, error => error === reason);
  await assert.rejects(getFileHistory(root, "a.ts", { signal: controller.signal }), error => error === reason);
});

test("non-Git history is unknown and file evidence rejects escapes, symlinks and cancellation", async context => {
  const root = await temporary(context);
  await writeFile(path.join(root, "a.ts"), "ok");
  assert.equal((await getFileHistory(root, "a.ts")).reason, "not-a-git-repository");
  await assert.rejects(getFileHistory(root, "../outside"), /relative|inside/u);
  const controller = new AbortController(); controller.abort(new Error("cancel evidence"));
  await assert.rejects(fingerprintFile(root, "a.ts", { signal: controller.signal }), /cancel evidence/u);
  const outside = await temporary(context);
  await symlink(outside, path.join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(fingerprintFile(root, "linked/file"), /symbolic link|junction/u);
});
