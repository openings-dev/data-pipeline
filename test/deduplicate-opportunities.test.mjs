import assert from "node:assert/strict";
import test from "node:test";
import { mapIssueToOpportunity } from "../src/modules/opportunities/opportunity-mapper.mjs";
import { applicationHashForUrl } from "../src/modules/opportunities/application-links.mjs";
import { deduplicateOpportunities } from "../src/modules/opportunities/deduplicate-opportunities.mjs";

function opening(number, body, link) {
  return mapIssueToOpportunity({
    number, title: "Senior React Engineer", state: "open",
    body: "Company: Example\nLocation: Brazil\n" + body,
    applicationHash: link && applicationHashForUrl(link),
    created_at: "2026-08-0" + number + "T00:00:00Z",
  }, { repository: "community/jobs-" + number, country: "Brazil" });
}

test("matches a single normalized application and preserves IDs, dates and hashes per source", () => {
  const first = opening(1, "Apply here.", "https://jobs.example.com/jobs/42?utm_source=a");
  const second = opening(2, "Other instructions.", "https://jobs.example.com/jobs/42/?ref=b");
  const group = deduplicateOpportunities([second, first]);
  assert.equal(group.length, 1);
  const [canonical] = group;
  assert.equal(canonical.id, first.id);
  assert.equal(canonical.updatedAt, second.updatedAt);
  assert.equal(canonical.applicationHash, first.applicationHash);
  assert.deepEqual(canonical.deduplication, { sourceCount: 2 });
  for (const [index, source] of [first, second].entries()) {
    for (const key of ["id", "sourceId", "contentHash", "updatedAt"]) {
      assert.equal(canonical.sources[index][key], source[key]);
    }
  }
  assert.doesNotMatch(JSON.stringify(group), /jobs\.example|utm_source|Apply here|Other instructions/u);
});

test("identical normalized role, company, location and generated summaries cannot merge unrelated jobs", () => {
  const a = opening(1, "Team alpha.");
  const b = opening(2, "Team beta.");
  assert.equal(a.description, b.description);
  assert.equal(a.title, b.title);
  assert.equal(deduplicateOpportunities([a, b]).length, 2);
  const same = opening(3, "Team alpha.");
  assert.equal(deduplicateOpportunities([a, same]).length, 1);
});

test("distinct application IDs override coincident revisions", () => {
  const a = opening(1, "Apply via the form", "https://jobs.example.com/jobs/1");
  const b = opening(2, "Apply via the form", "https://jobs.example.com/jobs/2");
  assert.equal(a.contentHash, b.contentHash);
  assert.equal(deduplicateOpportunities([a, b]).length, 2);
});

test("articles, homepages, careers indexes and GitHub docs are not application identities", () => {
  for (const link of [
    "https://example.com", "https://example.com/careers",
    "https://news.example.com/content/a23", "https://careers.example.com/blog/our-history",
    "https://www.github.com/community/jobs/blob/main/README.md",
    "https://example.com/careers/blog/our-history",
  ]) {
    assert.equal(applicationHashForUrl(link), undefined);
    assert.equal(deduplicateOpportunities([opening(1, "First", link), opening(2, "Second", link)]).length, 2);
  }
});
