// Durable shift progress in @future-agi/omega-memory. JSON files under state/ stay as the report snapshot;
// Omega memory is what a restart reads when those files are missing, and it is written after every save.
import { existsSync } from "node:fs";
import { FileMemoryStore, createMemoryEventLog, createMemoryRecord, createMemoryScopeRef } from "@future-agi/omega-memory";
import { DIRS, FILES } from "./config.mjs";
import { readJson, writeJson } from "./store.mjs";

const WORKSPACE = "nightshift";
const SLOTS = {
  shift: FILES.shift,
  checkpoint: FILES.checkpoint,
  issues: FILES.issues,
  plan: FILES.plan,
  fixes: FILES.fixes,
  mergeReady: FILES.mergeReady
};

let store;
let events;

function slotOf(file) {
  return Object.keys(SLOTS).find((slot) => SLOTS[slot] === file);
}

function openStore() {
  if (!store) {
    store = new FileMemoryStore(FILES.memory, { encryption: false, readLog: false });
  }
  return store;
}

function openEvents() {
  if (!events) events = createMemoryEventLog({ filePath: FILES.memoryEvents });
  return events;
}

async function recordFor(slot) {
  const records = await openStore().list("workspace");
  return records.find((record) => record.workspaceId === WORKSPACE && record.tags.includes(`slot:${slot}`));
}

/** JSON round-trip so Omega memory never sees `undefined`, which it refuses to store. */
const plain = (value) => JSON.parse(JSON.stringify(value ?? null));

/** Remember one progress slot. Updates the existing record so a restart sees the latest payload. */
export async function remember(slot, payload) {
  const memory = openStore();
  const existing = await recordFor(slot);
  const metadata = { slot, payload: plain(payload) };
  if (existing) {
    await memory.update(existing.id, { content: `nightshift ${slot}`, metadata, tags: ["nightshift", `slot:${slot}`], importance: 1 });
  } else {
    await memory.put(createMemoryRecord({
      scope: "workspace",
      workspaceId: WORKSPACE,
      kind: "working",
      content: `nightshift ${slot}`,
      tags: ["nightshift", `slot:${slot}`],
      importance: 1,
      metadata
    }));
  }
}

export async function recall(slot) {
  const record = await recordFor(slot);
  return record?.metadata?.payload;
}

export function observe(text, data = {}) {
  openEvents().append({
    kind: "observe",
    scope: createMemoryScopeRef({ id: WORKSPACE, scope: "workspace", workspaceId: WORKSPACE }),
    producer: { id: "nightshift", source: "runtime", processId: String(process.pid) },
    content: { text, data: plain(data) },
    tags: ["nightshift"]
  });
}

/** Write the Omega memory record first, then the JSON snapshot. A kill after the JSON appears still leaves memory current. */
export async function saveProgress(file, value) {
  const slot = slotOf(file);
  if (slot) await remember(slot, value);
  writeJson(file, value);
}

/** Prefer the JSON snapshot; if it is gone, restore it from Omega memory. */
export async function loadProgress(file, fallback = undefined) {
  const fromFile = readJson(file);
  if (fromFile !== undefined) return fromFile;
  const slot = slotOf(file);
  if (!slot) return fallback;
  const fromMemory = await recall(slot);
  if (fromMemory === undefined) return fallback;
  writeJson(file, fromMemory);
  return fromMemory;
}

/** Restore missing JSON files from Omega memory, and copy JSON-only files into memory once. */
export async function syncProgress() {
  for (const [slot, file] of Object.entries(SLOTS)) {
    const fromFile = existsSync(file) ? readJson(file) : undefined;
    const fromMemory = await recall(slot);
    if (fromFile === undefined && fromMemory !== undefined) writeJson(file, fromMemory);
    else if (fromFile !== undefined && fromMemory === undefined) await remember(slot, fromFile);
  }
}

export async function clearProgress() {
  const memory = openStore();
  for (const slot of Object.keys(SLOTS)) {
    const record = await recordFor(slot);
    if (record) await memory.delete(record.id);
  }
  observe("cleared progress for a new shift", { root: DIRS.state });
}
