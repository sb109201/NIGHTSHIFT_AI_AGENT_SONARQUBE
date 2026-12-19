// Persistent research threads. A thread remembers every development it has seen, so a later run reports only what is
// new and can connect it to what came before.
import { readJson, writeJson } from "../store.mjs";
import { PF } from "./paths.mjs";

export const listThreads = () => Object.values(readJson(PF.threads, {}));

/** Adds an entry once (by entry id). `connected` lists earlier entries with the same sentiment. */
export function addEntry(threadId, topic, entry) {
  const all = readJson(PF.threads, {});
  const thread = all[threadId] ?? { id: threadId, topic, createdAt: entry.at, entries: [] };
  if (thread.entries.some((e) => e.id === entry.id)) return { added: false, connected: [], thread };
  const connected = thread.entries.filter((e) => e.sentiment === entry.sentiment).map((e) => e.id);
  thread.entries.push({ ...entry, connected });
  thread.updatedAt = entry.at;
  writeJson(PF.threads, { ...all, [threadId]: thread });
  return { added: true, connected, thread };
}
