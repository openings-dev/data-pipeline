import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildVisibility } from "../src/modules/snapshot/static-api/visibility.mjs";
import { reconcilePublications } from "../src/modules/publishing/prepare-outbox.mjs";
import { checkRecord } from "../src/modules/validation/validate-factual-index.mjs";
import { toFactualOpportunity } from "../src/modules/opportunities/factual-opportunity.mjs";

const source = { repository: "example/jobs", contentLicense: { spdx: "MIT" } };
const job = toFactualOpportunity({
  sourceId: "example/jobs#35", repository: source.repository, createdAt: "2026-11-01T06:00:00Z",
  title: "Frontend Developer", description: "React", issueState: "open",
});
const closed = toFactualOpportunity({ ...job, issueState: "closed", sourceId: "example/jobs#36" });
const held = toFactualOpportunity({ ...job, publicationHold: true, sourceId: "example/jobs#37" });

test("visibility grants 410 only for positive evidence and redirects live duplicates", () => {
  const duplicate = "gh_" + "a".repeat(24);
  const items = [{ ...job, sources: [{ id: duplicate }] }];
  const countries = [{ repositoryShards: [{ payload: { items: [closed, held] } }] }];
  const view = buildVisibility(items, countries, [source]);
  assert.deepEqual(view.aliases, { [duplicate]: job.id });
  assert.deepEqual(Object.keys(view.active), [job.id]);
  assert.deepEqual(view.gone, [createHash("sha256").update(closed.id).digest("hex")]);
  assert.throws(() => buildVisibility(items, countries, [{ ...source, excludedIssues: [{ number: 35 }] }]));
});

test("validate each stored field instead of trusting a publisher's version flag", () => {
  const record = { ...job, contentLicenses: [source.contentLicense] };
  checkRecord(record, source);
  for (const unsafe of [{ body: "unapproved" }, { salary: 42 }, { excerpt: "private@example.invalid" },
    { description: "application details" }, { url: "https://example.invalid" }]) {
    assert.throws(() => checkRecord({ ...record, ...unsafe }, source), /source fields/u);
  }
});

test("same-id corrections replace pending versions and stale retries cannot restore a withdrawn vacancy", () => {
  const state = { publications: [], previous: new Map() };
  const created = reconcilePublications(state, [job]);
  const previous = new Map([[job.id, job]]);
  const current = { ...job, freshness: { ageDays: 9 } };
  assert.equal(reconcilePublications({ previous, publications: [] }, [current]).added, 0);
  const correction = { ...current, title: "Backend Developer", contentHash: "c".repeat(64) };
  const updated = reconcilePublications({ previous, publications: created.publications }, [correction]);
  assert.equal(updated.publications[0].canonical.title, correction.title);
  assert.notEqual(created.publications[0].identity.revision, updated.publications[0].identity.revision);
  assert.deepEqual(reconcilePublications({ ...state, publications: updated.publications }, []).publications, []);
  assert.throws(() => reconcilePublications(state, [held]));
  assert.throws(() => reconcilePublications(state, [closed]));
});
