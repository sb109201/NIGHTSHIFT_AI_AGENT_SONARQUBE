// Tirion is asked to edit one source file. These folders are the shift's own memory and reports,
// and a restore of them mid-fix mixes tonight's run with an older shift id.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "./config.mjs";

export const PROTECTED_DIRS = ["state", "runs", "reports"];

export function snapshotShiftOutputs(root = ROOT) {
  const dir = mkdtempSync(join(tmpdir(), "nightshift-protect-"));
  for (const name of PROTECTED_DIRS) {
    const src = join(root, name);
    if (existsSync(src)) cpSync(src, join(dir, name), { recursive: true });
  }
  return dir;
}

/** Put the snapshot back without replacing the folder itself, so an open Omega memory store can keep writing. */
function replaceDirContents(src, dest) {
  mkdirSync(dest, { recursive: true });
  for (const name of readdirSync(dest)) rmSync(join(dest, name), { recursive: true, force: true });
  if (!existsSync(src)) return;
  for (const name of readdirSync(src)) cpSync(join(src, name), join(dest, name), { recursive: true });
}

export function restoreShiftOutputs(snapshot, root = ROOT) {
  for (const name of PROTECTED_DIRS) replaceDirContents(join(snapshot, name), join(root, name));
  rmSync(snapshot, { recursive: true, force: true });
}
