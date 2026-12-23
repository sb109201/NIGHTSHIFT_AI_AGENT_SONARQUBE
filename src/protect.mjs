// Tirion is asked to edit one source file. These folders are the shift's own memory and reports,
// and a restore of them mid-fix mixes tonight's run with an older shift id.
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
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

export function restoreShiftOutputs(snapshot, root = ROOT) {
  for (const name of PROTECTED_DIRS) {
    const dest = join(root, name);
    rmSync(dest, { recursive: true, force: true });
    const src = join(snapshot, name);
    if (existsSync(src)) cpSync(src, dest, { recursive: true });
  }
  rmSync(snapshot, { recursive: true, force: true });
}
