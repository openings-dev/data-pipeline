import assert from "node:assert/strict";
import test from "node:test";
import { mapIssueToOpportunity } from "../src/modules/opportunities/opportunity-mapper.mjs";
import { toFactualOpportunity } from "../src/modules/opportunities/factual-opportunity.mjs";
import { prepareSegmentedSnapshot } from "../src/modules/snapshot/prepare-segmented-snapshot.mjs";
import { sha256Json } from "../src/shared/utils/hash.mjs";

const repository = {
  repository: "board/jobs", owner: "board", country: "Brazil", countryCode: "BR",
  region: "South America", url: "https://github.com/board/jobs",
};
const marker = "privacy-marker@example.test";
const issue = {
  title: "Senior Backend Engineer · BRL 93218 · " + marker,
  body: "Use TypeScript. Company: Example\nLocation: Curitiba/PR\n" +
    "WhatsApp: +55 (11) 99773-2266. Apply at https://external.invalid/jobs/000?private=yes",
  user: { login: "poster", avatar_url: "https://external.invalid/portrait" },
  labels: [{ name: "remote" }, { name: marker }, { name: "salary: 93218" }],
  number: 43, state: "open", created_at: "2026-10-01T12:00:00Z",
  html_url: "https://external.invalid/untrusted-link",
};
const assertSanitized = object => assert.doesNotMatch(
  JSON.stringify(object), /privacy-marker|example\.test|93218|99773|external\.invalid|WhatsApp|untrusted-link|BRL|private=yes|unexpected/iu,
);

test("maps an issue to a factual card and a revision of the unchanged original", () => {
  const job = mapIssueToOpportunity(issue, repository);
  assertSanitized(job);
  assert.equal(job.title, "Senior Backend Engineer");
  assert.equal(job.companyName, "Example");
  assert.equal(job.author.handle, "poster");
  assert.equal(job.jobLocation.city, "Curitiba");
  assert.equal(job.url, "https://github.com/board/jobs/issues/43");
  assert.match(job.description, /TypeScript/u);
  assert.deepEqual(job.description, job.excerpt);
  assert.equal(job.contentHash, sha256Json({ title: issue.title, body: issue.body }));
  assert.equal(job.factualVersion, 1);
  assert.equal(Object.hasOwn(job, "salary"), false);
  assert.deepEqual(toFactualOpportunity(job), job);
  const edit = mapIssueToOpportunity({ ...issue, body: issue.body.replace("99773", "99222") }, repository);
  assert.equal(edit.id, job.id);
  assert.equal(edit.description, job.description);
  assert.notEqual(edit.contentHash, job.contentHash);
});

test("only revision metadata survives when a listing is closed or awaiting verification", () => {
  const closed = mapIssueToOpportunity({ ...issue, state: "closed" }, repository);
  const hold = mapIssueToOpportunity({ ...issue, publicationHold: true, holdReason: marker }, repository);
  assert.equal(closed.issueState, "closed");
  assert.equal(hold.issueState, "open");
  assert.equal(hold.publicationHold, true);
  assert.equal(hold.holdReason, "ambiguous");
  for (const item of [closed, hold]) {
    assertSanitized(item);
    assert.deepEqual(toFactualOpportunity(item), item);
    assert.equal(item.sourceId, "board/jobs#43");
    for (const key of ["description", "title", "author", "salary", "tags", "excerpt"]) {
      assert.equal(Object.hasOwn(item, key), false);
    }
  }
});

test("rebuild sanitizes nested legacy fields before both shard and API serialization", () => {
  const raw = {
    ...mapIssueToOpportunity(issue, repository), description: issue.body, excerpt: marker, sourceTitle: marker,
    sourceTags: [marker], author: { handle: marker }, companyName: marker, salary: { min: 93218 },
    jobLocation: { city: marker, displayText: marker, subdivision: "XX", workModel: marker },
    taxonomy: { technologies: ["python", marker], areas: ["backend"], unexpected: marker },
    contentLicenses: [{ notice: marker }], sources: [{ url: marker }], applicationHash: marker,
    unexpected: marker, tags: [marker], repositoryUrl: marker, dataProvenance: { location: marker },
  };
  const held = { ...raw, sourceId: "board/jobs#44", publicationHold: true, holdReason: "expired" };
  const closed = { ...raw, sourceId: "board/jobs#45", issueState: "closed" };
  const build = record => prepareSegmentedSnapshot({
    snapshotRootDir: "/tmp/never-written", generatedAt: "2026-10-02T12:00:00Z",
    countries: [{ ...repository, repositories: [{ ...repository, issues: 3, closedIssues: 1, openIssues: 2,
      items: [record, held, closed] }] }],
    catalogRepositories: [repository], repositoriesRequested: 1, repositoriesScanned: 1,
    failedRepositories: [], request: {},
  });
  const snapshot = build(raw);
  assertSanitized(snapshot);
  const file = (result, path) => result.staticApiFiles.find(entry => entry.relativePath === path).payload;
  assert.deepEqual(file(snapshot, "api/job-ids.json").ids, [raw.id]);
  assert.deepEqual(Object.keys(file(snapshot, "api/visibility.json").active), [raw.id]);
  assert.equal(file(snapshot, "api/visibility.json").gone.length, 1);
  const job = file(snapshot, "api/pages/page-0001.json").items[0];
  assert.deepEqual(job.taxonomy.technologies, ["python"]);
  assert.equal(job.dataProvenance.location, "unknown");
  const edited = build({ ...raw, contentHash: "a".repeat(64) });
  assert.notEqual(file(snapshot, "api/manifest.json").dataHash, file(edited, "api/manifest.json").dataHash);
});
