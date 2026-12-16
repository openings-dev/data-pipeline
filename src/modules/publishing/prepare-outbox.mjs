import { resolve } from "node:path";
import { readJsonIfExists } from "../storage/read-json-if-exists.mjs";
import { writeJsonIfChanged } from "../storage/write-json-if-changed.mjs";
import { buildNewJobPublications } from "./job-publications.mjs";
import { staticApiJobBucketPath } from "../snapshot/static-api/paths.mjs";

export async function loadPublishingState(paths) {
  const outboxPath = resolve(paths.rootDir, "snapshots", "publishing", "outbox.json");
  const [index, outbox] = await Promise.all([
    readJsonIfExists(resolve(paths.snapshotRootDir, "api", "job-ids.json")),
    readJsonIfExists(outboxPath),
  ]);
  const previous = new Map();
  const buckets = new Set((index?.ids ?? []).map(staticApiJobBucketPath));
  for (const bucket of buckets) {
    const stored = await readJsonIfExists(resolve(paths.snapshotRootDir, bucket));
    for (const job of Object.values(stored?.items ?? {})) {
      if (job.factualVersion === 1) previous.set(job.id, job);
    }
  }
  return { outboxPath, previous, publications: outbox?.publications ?? [] };
}

const key = entry => entry.identity.sourceType + ":" + entry.identity.sourceId;

// Rebuild pending envelopes from the latest approved facts. Never replay a
// stale outbox entry, including after a failed request or a policy change.
export function reconcilePublications(state, jobs) {
  if (jobs.some(job => job.factualVersion !== 1 || job.issueState !== "open" || job.publicationHold)) {
    throw new Error("Unexpected job in publishing index.");
  }
  const pending = new Set(state.publications.map(key));
  const before = buildNewJobPublications({ previousIds: [], jobs: [...state.previous.values()] });
  const prior = new Map(before.map(entry => [key(entry), entry.identity.revision]));
  const current = buildNewJobPublications({ previousIds: [], jobs });
  const publications = current.filter(entry =>
    pending.has(key(entry)) || prior.get(key(entry)) !== entry.identity.revision);
  return { publications, added: publications.filter(entry => !pending.has(key(entry))).length };
}

export async function updatePublishingOutbox(state, snapshot) {
  const jobs = snapshot.staticApiFiles
    .filter(file => file.relativePath.startsWith("api/jobs/"))
    .flatMap(file => Object.values(file.payload.items));
  const { publications, added } = reconcilePublications(state, jobs);
  await writeJsonIfChanged(state.outboxPath, { schemaVersion: 1, publications });
  return { added, pending: publications.length };
}
