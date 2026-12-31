// Export only the pinned writers. Never switch branches or load code from a receipt.
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkReceiptReplay } from "../tests/helpers/receipt-replay.js";

const cwd = fileURLToPath(new URL("../", import.meta.url));
for (const commit of [
  "7441b0ef72b69e0c9bb8e64e97a17129574c839e",
  "ce6b8c32ed5cb19459b859db6181604bf7f849ad",
  "8ca7489ea6172ead74fb433cf3558a2456c7327f",
  "ec7b73eaf4885b46c6b45ffb3d535048ce21645d",
  "abfa58f06d32c460fd18065108af4822537f62fd",
  "959ad08655c3b12d4408d6be76c79e0b5eebd691",
]) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-writer-"));
  try {
    const input = execFileSync("git", ["archive", "--format=tar", commit, "src", "package.json"],
      { cwd, maxBuffer: 8 * 1024 * 1024 });
    execFileSync("tar", ["-xf", "-"], { cwd: root, input });
    const writer = await import(pathToFileURL(path.join(root, "src/index.js")).href);
    const { version } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
    const cases = await checkReceiptReplay(writer, { legacyReportStatus: true });
    console.log(JSON.stringify({ version, commit, cases }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
