import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

// Local caps for a single published revision, including pending web deliveries.
const caps = { files: 1500, total: 32 * 1024 * 1024, perFile: 8 * 1024 * 1024 };

export async function measureSnapshot(root, limits = caps) {
  let files = 0;
  let bytes = 0;
  const todo = [root];
  while (todo.length) {
    const path = todo.pop();
    const metadata = await lstat(path);
    if (metadata.isDirectory()) {
      for (const name of await readdir(path)) todo.push(join(path, name));
      continue;
    }
    if (!metadata.isFile()) throw new Error("Expected a regular file in snapshots");
    files++;
    bytes += metadata.size;
    if (files > limits.files || bytes > limits.total || metadata.size > limits.perFile) {
      throw new Error("Snapshot storage budget reached. Last published revision preserved.");
    }
  }
  return { files, bytes };
}
