import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createGitHubClient, IncompleteScan, SourceHold } from "../src/modules/github/github-client.mjs";
import { reviewedLicense } from "../src/modules/catalog/source-rights.mjs";
import { RateLimitError } from "../src/shared/errors/rate-limit-error.mjs";
import { repositoryShardRelativePath } from "../src/modules/snapshot/snapshot-paths.mjs";
import { processRepository } from "../src/modules/build/process-repository.mjs";
import { processCountry } from "../src/modules/build/process-country.mjs";

const repository = { repository: "backend-br/vagas", countryCode: "BR", country: "Brazil", region: "South America" };
const board = repository.repository;
const now = new Date("2026-12-16T12:00:00Z");
const logger = { info() {}, warn() {} };
const response = (data, headers = {}, status = 200) => new Response(JSON.stringify(data), { headers, status });
const issue = (number, state = "open") => ({
  number, title: "Developer", state, user: { login: "example" },
  body: "Apply via GitHub. Private text deleted before persistence.",
  created_at: "2026-11-01T12:00:00Z", updated_at: "2026-12-02T12:00:00Z",
});
const source = () => response({ full_name: board, private: false });
const license = () => response({ sha: reviewedLicense(board).sha });

function mock(...calls) {
  const history = [];
  const client = createGitHubClient({ token: "test", now, logger, verifier: null,
    fetcher: async (url, options) => {
      history.push({ url, options });
      if (!calls.length) throw new Error("Unexpected request");
      return calls.shift();
    },
  });
  return { history, client };
}

test("scan paginates the whole 90 day window, ignores pull requests and never follows supplied next URLs", async () => {
  const first = Array.from({ length: 100 }, (_, i) => issue(i + 1));
  const { history, client } = mock(source(), license(),
    response(first, { link: '<https://unknown.example/>; rel="next"' }),
    response([issue(100), issue(101), { ...issue(103), pull_request: {} }]), response(issue(102, "closed")));
  const jobs = await client.fetchRecentIssues(board, [1, 102]);
  assert.equal(jobs.length, 102);
  assert.equal(jobs.at(-1).state, "closed");
  assert.equal(history.length, 5);
  const query = history[2].url.searchParams;
  assert.equal(query.get("state"), "all");
  assert.equal(query.get("per_page"), "100");
  assert.equal(query.get("since"), "2026-09-17T12:00:00.000Z");
  assert.equal(history[3].url.searchParams.get("page"), "2");
  assert.ok(history.every(({ url, options }) => url.origin === "https://api.github.com"
    && options.redirect === "error" && options.headers.Authorization === "Bearer test"));
});

test("unapproved source, private/deleted board and modified license cannot produce fresh listings", async () => {
  const unknown = mock();
  await assert.rejects(unknown.client.fetchRecentIssues("not-approved/board"), SourceHold);
  assert.equal(unknown.history.length, 0);
  const unavailable = mock(response(null, {}, 404));
  await assert.rejects(unavailable.client.fetchRecentIssues(board), SourceHold);
  const restricted = mock(response({ private: true, full_name: board }));
  await assert.rejects(restricted.client.fetchRecentIssues(board), SourceHold);
  const changed = mock(source(), response({ sha: "unexpected" }));
  await assert.rejects(changed.client.fetchRecentIssues(board), SourceHold);
  assert.equal(changed.history.length, 2);
});

test("errors, exhausted budgets and incomplete pages abort the build instead of wiping a board", async () => {
  const limited = mock(response({}, { "x-ratelimit-remaining": "2" }));
  await assert.rejects(limited.client.fetchRecentIssues(board), RateLimitError);
  const partial = mock(source(), license(), response([issue(1)], { link: '<x>; rel="next"' }), response(null, {}, 503));
  await assert.rejects(processCountry({ countryGroup: { repositories: [repository] },
    githubClient: { ...partial.client, snapshotRoot: undefined }, logger }), IncompleteScan);
  const invalid = mock(source(), license(), response({}));
  await assert.rejects(invalid.client.fetchRecentIssues(board), IncompleteScan);
});

test("only confirmed closures produce closed records; missing, empty and expired sources stay on hold", async t => {
  const snapshotRoot = await mkdtemp(join(tmpdir(), "openings-scan-"));
  t.after(() => rm(snapshotRoot, { recursive: true, force: true }));
  const shard = join(snapshotRoot, repositoryShardRelativePath(repository.countryCode, board));
  await mkdir(dirname(shard), { recursive: true });
  const previous = [1, 2, 3, 4, 5, 6].map(number => ({
    sourceId: board + "#" + number, repository: board, issueState: "open",
    createdAt: number === 4 ? "2025-12-01T12:00:00Z" : "2026-12-04T12:00:00Z",
    title: "Previous content", description: "Old description",
  }));
  previous.push({ ...previous[3], sourceId: board + "#7", issueState: "closed" });
  await writeFile(shard, JSON.stringify({ repository: board, items: previous }));
  const repo = { ...repository, excludedIssues: [{ number: 6 }] };
  const { client, history } = mock(source(), license(), response([
    issue(1), issue(2, "closed"), { ...issue(3), body: "" }, issue(6), issue(8, "closed"),
    { ...issue(9), updated_at: "2025-01-01T00:00:00Z", created_at: "2025-01-01T00:00:00Z" },
  ]), response(null, {}, 404));
  const result = await processRepository({ repository: repo, githubClient: { ...client, snapshotRoot } });
  const get = number => result.items.find(item => item.sourceId === board + "#" + number);
  assert.equal(history.length, 4);
  assert.ok(history.at(-1).url.pathname.endsWith("/issues/5"));
  assert.equal(get(1).publicationHold, undefined);
  assert.equal(get(2).issueState, "closed");
  assert.equal(get(2).description, undefined);
  assert.equal(get(3).holdReason, "unavailable");
  assert.equal(get(4).holdReason, "expired");
  assert.equal(get(5).holdReason, "unavailable");
  assert.equal(get(5).issueState, "open");
  assert.equal(get(6), undefined);
  assert.equal(get(7).issueState, "closed");
  assert.equal(get(7).publicationHold, undefined);
  assert.equal(get(7).description, undefined);
  assert.equal(get(8), undefined);
  assert.equal(get(9).holdReason, "expired");
  assert.doesNotMatch(JSON.stringify(result), /Old description|Previous content|Private text/);
  const blocked = mock(source(), response({ sha: "changed" }));
  const held = await processRepository({ repository: repo, githubClient: { ...blocked.client, snapshotRoot } });
  assert.equal(held.items.length, 6);
  assert.ok(held.items.every(item => (item.issueState === "closed" || item.holdReason === "policy") && !item.description));
});

test("source status holds are rechecked and never persist raw labels or descriptions", async () => {
  for (const [labels, reason] of [[[{ name: "Vaga encerrada" }], "unavailable"], [[], undefined]]) {
    const { client } = mock(source(), license(), response([{ ...issue(42), labels }]));
    const { items } = await processRepository({ repository, githubClient: { ...client, snapshotRoot: undefined } });
    assert.equal(items[0].issueState, "open");
    assert.equal(items[0].holdReason, reason);
    assert.doesNotMatch(JSON.stringify(items), /Vaga encerrada|Private text/);
  }
});

test("a scan stops before the anonymous request budget can be exceeded", async () => {
  let calls = 0;
  const client = createGitHubClient({ token: "", now, logger,
    fetcher: async () => { calls++; return response(null, {}, 404); },
  });
  for (let i = 0; i < 50; i++) await assert.rejects(client.fetchRecentIssues(board), SourceHold);
  await assert.rejects(client.fetchRecentIssues(board), IncompleteScan);
  assert.equal(calls, 50);
});
