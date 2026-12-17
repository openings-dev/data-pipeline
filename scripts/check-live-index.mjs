import { appendFile, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { checkServing } from "../src/modules/observability/check-serving.mjs";
import { readRepositoryCatalog } from "../src/modules/catalog/catalog-repository.mjs";
import { measureSnapshot } from "../src/modules/validation/snapshot-budget.mjs";

const read = async path => JSON.parse(await readFile(path, "utf8"));
const catalog = await readRepositoryCatalog("src/modules/catalog/repositories.json");
const index = await read("snapshots/opportunities/index.json");
const path = "snapshots/opportunities/api/visibility.json";
const visibility = await read(path);
const { publications } = await read("snapshots/publishing/outbox.json");
const revision = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/u.test(revision)) throw new Error("Missing source revision");
const previous = JSON.parse(execFileSync("git", ["show", revision + ":" + path],
  { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }));
const { files, bytes } = await measureSnapshot("snapshots");
const count = Object.keys(visibility.active).length;
const stats = [
  "### Index delivery",
  "Sources scanned: " + index.repositoriesScanned,
  "Active jobs: " + count,
  "Pending web deliveries: " + publications.length,
  "Snapshot: " + files + " files, " + bytes + " bytes",
];
const report = async lines => {
  console.log(lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join("\n\n") + "\n");
};
await report(stats);
if (!Number.isFinite(Date.parse(index.generatedAt)) || Math.abs(Date.now() - Date.parse(index.generatedAt)) > 30 * 60000) {
  throw new Error("Stale snapshot timestamp");
}
const probe = await checkServing(visibility, catalog.repositories, fetch, previous.active);
await report(["Withdrawn route: HTTP " + probe.withdrawn,
  probe.active ? "Active route: HTTP " + probe.active : "No active route available"]);
if (!count && Object.keys(previous.active).length) throw new Error("All active jobs disappeared");
if (process.env.PUBLISH_ENABLED === "true" && publications.length && process.env.ACCEPTED === "0") {
  throw new Error("No pending web publication was accepted. Queue preserved.");
}
if (process.env.DISPATCH_FAILED === "true") throw new Error("Dispatch failed. Scheduled fallback remains active.");
