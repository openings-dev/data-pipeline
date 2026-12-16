import { resolve } from "node:path";

import { createPublishingSender } from "../src/modules/publishing/publishing-client.mjs";
import { dispatchPublishingOutbox } from "../src/modules/publishing/publishing-outbox.mjs";
import { loadProductionPublishingConfig } from "../src/modules/publishing/production-config.mjs";
import { readJsonIfExists } from "../src/modules/storage/read-json-if-exists.mjs";
import { writeJsonIfChanged } from "../src/modules/storage/write-json-if-changed.mjs";

const { endpoint, clientId, secret } = loadProductionPublishingConfig();

const outboxPath = resolve(process.cwd(), "snapshots", "publishing", "outbox.json");
const stored = await readJsonIfExists(outboxPath);
const publications = stored?.publications ?? [];
const send = createPublishingSender({ endpoint, clientId, secret });
// Cap the migration burst and leave remaining work in the existing outbox.
const limit = 25;
const result = await dispatchPublishingOutbox(publications.slice(0, limit), send);
result.remaining.push(...publications.slice(limit));
await writeJsonIfChanged(outboxPath, { schemaVersion: 1, publications: result.remaining });
console.log(`publishing-production: accepted=${result.accepted} pending=${result.remaining.length}`);
