import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { readRepositoryCatalog } from "../src/modules/catalog/catalog-repository.mjs";
import { defaultPolicy, policyKey } from "../src/modules/opportunities/listing-policy.mjs";
import { toFactualOpportunity } from "../src/modules/opportunities/factual-opportunity.mjs";
import { prepareSegmentedSnapshot } from "../src/modules/snapshot/prepare-segmented-snapshot.mjs";
import { buildStaticApiFiles } from "../src/modules/snapshot/static-api/build-static-api-files.mjs";
import { writeSegmentedSnapshot } from "../src/modules/snapshot/write-segmented-snapshot.mjs";
import { checkRecord, validateFactualIndex } from "../src/modules/validation/validate-factual-index.mjs";

const first = "2026-12-16T23:00:00.000Z";
const second = "2026-12-17T04:00:00.000Z";
const sample = repository => toFactualOpportunity({
  sourceId: repository + "#9999991", repository, createdAt: "2026-12-16T02:00:00.000Z",
  title: "Frontend Developer", description: "React", issueState: "open",
  author: { handle: "demo-author" }, applicationHash: "a".repeat(64),
});

test("audit uses the current snapshot clock when only freshness changes, and still detects altered pages", async t => {
  const root = await mkdtemp(join(tmpdir(), "index-refresh-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const snapshotRootDir = join(root, "snapshots/opportunities");
  const catalogPath = "src/modules/catalog/repositories.json";
  const [source] = (await readRepositoryCatalog(resolve(catalogPath))).repositories;
  await mkdir(join(root, "src/modules/catalog"), { recursive: true });
  await writeFile(join(root, catalogPath), JSON.stringify({ repositories: [source] }));
  await mkdir(join(root, "snapshots/publishing"), { recursive: true });
  await writeFile(join(root, "snapshots/publishing/outbox.json"), '{"publications":[]}');
  const { country, countryCode, region, repository } = source;
  const build = generatedAt => prepareSegmentedSnapshot({
    snapshotRootDir, generatedAt, catalogRepositories: [source], repositoriesRequested: 1,
    repositoriesScanned: 1, failedRepositories: [], request: {}, catalogGeneratedAt: null,
    countries: [{ country, countryCode, region, failedRepositories: [], repositories: [
      { repository, issues: 1, openIssues: 1, closedIssues: 0, items: [sample(repository)] },
    ] }],
  });
  await writeSegmentedSnapshot(build(first));
  await validateFactualIndex(root);
  const next = build(second);
  const result = await writeSegmentedSnapshot(next);
  assert.ok(result.changedFiles.includes("api/pages/page-0001.json"));
  assert.ok(!result.changedFiles.includes(next.countrySnapshots[0].repositoryShards[0].relativePath));
  await validateFactualIndex(root);
  const page = join(snapshotRootDir, "api/pages/page-0001.json");
  const content = JSON.parse(await readFile(page, "utf8"));
  assert.equal(content.items[0].freshness.ageDays, 1);
  content.items[0].freshness.ageDays = 0;
  await writeFile(page, JSON.stringify(content));
  await assert.rejects(validateFactualIndex(root), /mismatch: public API pages/u);
});

test("a new policy blocks cached records in offline rebuilds, static exports and the audit", t => {
  const repository = "example/jobs";
  const source = { repository, contentLicense: { spdx: "MIT" } };
  const item = { ...sample(repository), contentLicenses: [source.contentLicense] };
  const original = structuredClone(defaultPolicy);
  t.after(() => Object.assign(defaultPolicy, original));
  for (const [field, hash] of Object.entries({
    sourceIds: policyKey(item.sourceId), authors: policyKey("demo-author"),
    repositories: policyKey(repository), applicationHashes: item.applicationHash,
  })) {
    defaultPolicy[field] = [hash];
    assert.equal(toFactualOpportunity(item).holdReason, "policy", field);
    assert.equal(toFactualOpportunity({ ...item, publicationHold: true, holdReason: "expired" }).holdReason, "expired");
    assert.throws(() => checkRecord(item, source), /source fields/u);
    const files = buildStaticApiFiles({ snapshotRootDir: "/unused", generatedAt: second,
      countrySnapshots: [{ repositoryShards: [{ payload: { repository, items: [item] } }] }],
      repositories: [source] });
    assert.deepEqual(files.find(file => file.relativePath === "api/visibility.json").payload.active, {});
    assert.equal(files.some(file => file.relativePath.startsWith("api/jobs/")), false);
    defaultPolicy[field] = original[field];
  }
});
