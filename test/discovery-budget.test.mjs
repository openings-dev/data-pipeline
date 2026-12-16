import assert from "node:assert/strict";
import test from "node:test";
import { createGitHubDiscoveryClient } from "../src/modules/github/github-discovery-client.mjs";
import { RateLimitError } from "../src/shared/errors/rate-limit-error.mjs";
import { aggregateMatch } from "../src/modules/discovery/discovery-groups.mjs";
import { buildCandidate } from "../src/modules/discovery/build-candidate.mjs";
import { renderDiscoveryReport } from "../src/modules/discovery/render-discovery-report.mjs";

const logger = { info() {}, warn() {} };
const board = "example/jobs";

test("discovery limits the entire run even without quota headers", async () => {
  for (const [token, cap] of [["", 40], ["test", 250]]) {
    let calls = 0;
    const client = createGitHubDiscoveryClient({ token, logger, fetcher: async (url, options) => {
      calls++;
      assert.equal(url.origin, "https://api.github.com");
      assert.equal(options.redirect, "error");
      assert.ok(options.signal instanceof AbortSignal);
      return Response.json({ full_name: board });
    } });
    for (let i = 0; i < cap; i++) await client.fetchRepository(board);
    await assert.rejects(client.fetchOpenIssues(board), RateLimitError);
    assert.equal(calls, cap);
  }
});

test("low remaining quota halts discovery even on a successful response or a missing board", async () => {
  for (const status of [200, 404, 429]) {
    const client = createGitHubDiscoveryClient({ logger,
      fetcher: async () => new Response("{}", { status, headers: { "x-ratelimit-remaining": "4" } }),
    });
    await assert.rejects(client.fetchRepository(board), RateLimitError);
  }
  const client = createGitHubDiscoveryClient({ logger,
    fetcher: async () => Response.json({ items: [] }, { headers: { "x-ratelimit-remaining": "0" } }),
  });
  await assert.rejects(client.searchOpenIssues("hiring"), RateLimitError);
});

test("discovery keeps source links for review without copying titles, labels or descriptions", () => {
  const issue = { number: 42, state: "open", title: "Hiring ExampleConfidential",
    body: "Remote. Apply here. ConfidentialBody", labels: ["job", "ConfidentialLabel"],
    html_url: "https://github.com/example/jobs/issues/42", updated_at: "2026-12-16T00:00:00Z" };
  const groups = new Map();
  for (const row of [{ ...issue, state: "closed" }, issue]) aggregateMatch(groups, board, { id: "a" }, row);
  const group = groups.get(board);
  assert.equal(group.eligible, true);
  assert.equal(group.queryMatches.length, 1);
  assert.doesNotMatch(JSON.stringify(group), /confidential/iu);
  const repository = { full_name: board, name: "jobs", html_url: "https://github.com/example/jobs" };
  const candidate = buildCandidate({ repository, issues: [issue], queryMatches: group.queryMatches });
  assert.deepEqual(candidate.evidence, [{ number: 42, url: issue.html_url, updatedAt: issue.updated_at }]);
  const markdown = renderDiscoveryReport({ candidates: [candidate], lowConfidence: [], failures: [],
    status: "complete", summary: {}, rateLimit: {} });
  assert.ok(markdown.includes(issue.html_url));
  assert.doesNotMatch(markdown, /confidential|undefined\]\(/iu);
});
