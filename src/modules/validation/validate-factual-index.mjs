import { readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readRepositoryCatalog } from "../catalog/catalog-repository.mjs";
import { toFactualOpportunity } from "../opportunities/factual-opportunity.mjs";
import { buildNewJobPublications } from "../publishing/job-publications.mjs";
import { buildStaticApiFiles } from "../snapshot/static-api/build-static-api-files.mjs";
import { walkFiles } from "./walk-files.mjs";
import { measureSnapshot } from "./snapshot-budget.mjs";

// Fail closed without printing any field values, contacts or job text to public logs.
function verify(ok, surface) {
  if (!ok) throw new Error("Factual index mismatch: " + surface);
}

export function checkRecord(item, source) {
  const { contentLicenses, ...value } = item;
  verify(source && value.repository === source.repository &&
    isDeepStrictEqual(contentLicenses, [source.contentLicense]), "attribution");
  verify(!(source.excludedIssues ?? []).some(entry =>
    value.sourceId === source.repository + "#" + entry.number), "excluded source");
  verify(isDeepStrictEqual(value, toFactualOpportunity(value)), "source fields");
}

export async function validateFactualIndex(rootDir) {
  const { files: count, bytes } = await measureSnapshot(resolve(rootDir, "snapshots"));
  console.log("Checked snapshot budget: " + count + " files, " + bytes + " bytes");
  const root = resolve(rootDir, "snapshots/opportunities");
  const read = async path => JSON.parse(await readFile(resolve(root, path), "utf8"));
  const catalog = await readRepositoryCatalog(resolve(rootDir, "src/modules/catalog/repositories.json"));
  const sources = new Map(catalog.repositories.map(source => [source.repository, source]));
  const countries = [];
  const files = new Set(["index.json"]);
  const index = await read("index.json");
  for (const { indexFile } of index.countries) {
    const country = await read(indexFile);
    files.add(indexFile);
    const repositoryShards = [];
    for (const { file, repository } of country.byRepository) {
      files.add(file);
      const payload = await read(file);
      verify(payload.repository === repository, "repository");
      for (const item of payload.items) checkRecord(item, sources.get(repository));
      repositoryShards.push({ payload });
    }
    countries.push({ countryCode: country.countryCode, repositoryShards });
  }

  const expected = buildStaticApiFiles({ snapshotRootDir: root, generatedAt: index.generatedAt,
    countrySnapshots: countries, repositories: catalog.repositories,
    failedRepositories: index.failedRepositories, previousStatus: await read("api/status.json"),
    previousStatusHistory: await read("api/status-history.json") });
  const jobs = [];
  const manifest = await read("api/manifest.json");
  verify(Number.isFinite(Date.parse(manifest.generatedAt)), "manifest generation");
  for (const { relativePath, payload } of expected) {
    files.add(relativePath);
    if (relativePath.startsWith("api/jobs/")) jobs.push(...Object.values(payload.items));
    if (relativePath === "api/manifest.json") {
      verify(isDeepStrictEqual(manifest.pages, payload.pages), "manifest pages");
      continue;
    }
    if (["api/status.json", "api/status-history.json"].includes(relativePath)) continue;
    const actual = await read(relativePath);
    if (relativePath.startsWith("api/pages/")) {
      verify(actual.generatedAt === manifest.generatedAt, "page generation");
    }
    if ("generatedAt" in payload && "generatedAt" in actual) actual.generatedAt = payload.generatedAt;
    verify(isDeepStrictEqual(actual, JSON.parse(JSON.stringify(payload))), "public API " + relativePath.split("/")[1]);
  }
  for (const path of await walkFiles(root)) verify(files.has(relative(root, path)), "unreferenced artifact");
  const envelopes = buildNewJobPublications({ previousIds: [], jobs });
  const allowed = new Map(envelopes.map(entry => [entry.identity.idempotencyKey, entry]));
  const outbox = await read("../publishing/outbox.json");
  for (const entry of outbox.publications) {
    const id = entry.identity.idempotencyKey;
    verify(JSON.stringify(allowed.get(id)) === JSON.stringify(entry), "publication");
    allowed.delete(id);
  }
  console.log("Checked factual index and outgoing publications. Active jobs: " + jobs.length);
}
