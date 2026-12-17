import assert from "node:assert/strict";
import test from "node:test";
import { readFile, mkdtemp, writeFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createJsonBudget } from "../src/modules/github/json-budget.mjs";
import { measureSnapshot } from "../src/modules/validation/snapshot-budget.mjs";
import { checkServing } from "../src/modules/observability/check-serving.mjs";
import { toPublicOpportunityId } from "../src/modules/snapshot/static-api/opportunity-id.mjs";

test("decoded GitHub bytes share one allowance across all requests, including chunked responses", async () => {
  const read = createJsonBudget(8, 5);
  assert.equal(await read(new Response('"é"')), "é");
  assert.deepEqual(await read(new Response("null")), null);
  await assert.rejects(read(new Response("0")), /budget/u);
  await assert.rejects(createJsonBudget(12, 4)(new Response("12345")), /budget/u);
  const inflated = new Response("123456", { headers: { "content-length": "1" } });
  await assert.rejects(createJsonBudget(12, 5)(inflated), /budget/u);
  const declared = new Response("0", { headers: { "content-length": "10" } });
  await assert.rejects(createJsonBudget(9, 9)(declared), /budget/u);
  await assert.rejects(createJsonBudget(100, 50)(new Response("private fixture")), /^Error: Invalid GitHub JSON$/u);
});

test("snapshot budget accounts for the web queue and rejects excessive storage and links", async t => {
  const dir = await mkdtemp(join(tmpdir(), "op-budget-"));
  t.after(() => rm(dir, { force: true, recursive: true }));
  await writeFile(join(dir, "outbox.json"), "abcdef");
  await writeFile(join(dir, "index.json"), "é");
  const caps = { files: 2, total: 8, perFile: 6 };
  assert.deepEqual(await measureSnapshot(dir, caps), { files: 2, bytes: 8 });
  for (const limits of [{ files: 1 }, { total: 7 }, { perFile: 5 }]) {
    await assert.rejects(measureSnapshot(dir, { ...caps, ...limits }), /budget/u);
  }
  await symlink(join(dir, "index.json"), join(dir, "link"));
  await assert.rejects(measureSnapshot(dir), /regular file/u);
});

const repository = "demo/jobs";
const blocked = toPublicOpportunityId({ sourceId: repository + "#7" });
const live = "gh_" + "a".repeat(24);
const active = { [live]: "2026-12-17T03:00:00Z" };
const sources = [{ repository, excludedIssues: [{ number: 7 }] }];
const gone = [createHash("sha256").update(blocked).digest("hex")];
const visibility = { version: 1, active, gone, aliases: {} };
const removed = () => new Response(null, { status: 404, headers: {
  "cache-control": "no-store", "x-robots-tag": "noindex, nofollow",
} });

test("probe requires both an active route and an actual withdrawn listing with no-store, noindex", async () => {
  const requests = [];
  const result = await checkServing(visibility, sources, async (url, options) => {
    requests.push(url);
    assert.equal(options.method, "HEAD");
    assert.equal(options.redirect, "manual");
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.headers, undefined);
    return url.endsWith("/" + live + "/") ? new Response(null) : removed();
  });
  assert.deepEqual(result, { active: 200, withdrawn: 404 });
  assert.deepEqual(requests.sort(), [live, blocked].map(id => "https://openings.dev/jobs/" + id + "/").sort());
});

test("probe rejects redirects, outages, cached errors and invalid ids without disclosing ids or responses", async () => {
  for (const status of [200, 302, 404, 503]) {
    await assert.rejects(checkServing(visibility, sources, async () => new Response(null, { status })),
      /^Error: (Active|Withdrawn) listing probe failed/u);
  }
  await assert.rejects(checkServing(visibility, sources, async () => { throw Error("private"); }),
    /^Error: Listing probe unavailable$/u);
  let requests = 0;
  await assert.rejects(checkServing({ ...visibility, active: { "../elsewhere": 1 } }, sources, () => requests++));
  assert.equal(requests, 0);
});

test("scheduled monitoring covers validation, persistence, dispatch and serving on public main only", async () => {
  const yml = await readFile(".github/workflows/update-opportunities.yml", "utf8");
  assert.match(yml, /github.repository == 'openings-dev\/data-pipeline'.*github.ref == 'refs\/heads\/main'.*repository.private == false/u);
  assert.match(yml, /snapshot-monitor.mjs start[\s\S]*npm run audit:index[\s\S]*if git push; then[\s\S]*gh api[\s\S]*check-live-index.mjs[\s\S]*if: always\(\)[\s\S]*job.status[\s\S]*snapshot-monitor.mjs finish/u);
  assert.doesNotMatch(yml.split("Build opportunities snapshot")[1].split("Check public records")[0], /SENTRY_DSN/u);
});
