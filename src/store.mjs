// Disk helpers: atomic JSON writes (a kill mid-write leaves the previous file intact) and the run log.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DIRS } from "./config.mjs";

export function ensureDirs() {
  for (const dir of Object.values(DIRS)) mkdirSync(dir, { recursive: true });
}

export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, file);
}

export function readJson(file, fallback = undefined) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback; // a corrupt file is treated as missing; writes are atomic so this should not happen
  }
}

export const remove = (file) => rmSync(file, { force: true });

let logFile;
export function openLog(runId) {
  ensureDirs();
  logFile = join(DIRS.runs, `shift-${runId}.log`);
  return logFile;
}

/** One timestamped line per step event: `2026-01-01T02:00:00.000Z [planner] message`. */
export function log(agent, message) {
  const line = `${new Date().toISOString()} [${agent}] ${message}`;
  if (logFile) appendFileSync(logFile, `${line}\n`);
  console.log(line);
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
