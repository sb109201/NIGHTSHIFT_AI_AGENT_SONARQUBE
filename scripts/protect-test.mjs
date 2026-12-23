// Checks that a Tirion-style restore of runs/, state/, and reports/ is undone before the shift continues.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restoreShiftOutputs, snapshotShiftOutputs } from "../src/protect.mjs";

const root = mkdtempSync(join(tmpdir(), "nightshift-protect-test-"));
const check = (ok, message) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${message}`);
  if (!ok) process.exitCode = 1;
};

for (const dir of ["state", "runs", "reports", "src"]) mkdirSync(join(root, dir), { recursive: true });
writeFileSync(join(root, "state", "shift.json"), '{"runId":"tonight"}\n');
writeFileSync(join(root, "runs", "overnight.log"), "tonight started\n");
writeFileSync(join(root, "reports", "morning-report.md"), "tonight report\n");
writeFileSync(join(root, "src", "dashboard.mjs"), "fixed\n");

const snapshot = snapshotShiftOutputs(root);
writeFileSync(join(root, "state", "shift.json"), '{"runId":"yesterday"}\n');
writeFileSync(join(root, "runs", "overnight.log"), "yesterday started\n");
rmSync(join(root, "reports", "morning-report.md"));
writeFileSync(join(root, "src", "dashboard.mjs"), "fixed again\n");
restoreShiftOutputs(snapshot, root);

check(readFileSync(join(root, "state", "shift.json"), "utf8").includes("tonight"), "state restored to the shift that was running");
check(readFileSync(join(root, "runs", "overnight.log"), "utf8").includes("tonight started"), "overnight log kept tonight's lines");
check(readFileSync(join(root, "reports", "morning-report.md"), "utf8").includes("tonight report"), "reports restored after Tirion removed them");
check(readFileSync(join(root, "src", "dashboard.mjs"), "utf8").includes("fixed again"), "the source edit itself is left in place");

rmSync(root, { recursive: true, force: true });
