import assert from "node:assert/strict";
import test from "node:test";
import { assessListing, policyKey, expired } from "../src/modules/opportunities/listing-policy.mjs";
import { applicationHashForUrl, publicLink } from "../src/modules/opportunities/application-links.mjs";
import { createApplicationVerifier } from "../src/modules/opportunities/verify-application.mjs";

const now = new Date("2026-12-16T14:00:00Z");
const job = {
  sourceId: "example/jobs#15", repository: "example/jobs", title: "Engineer — Acme", issueState: "open",
  author: { handle: "Author" }, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  description: "Apply: https://jobs.example.com/jobs/12345",
};
const policy = { domains: [policyKey("example.net")] };
const resolve = async () => ["1.1.1.1"];
const decision = (description, verifier) => assessListing({ ...job, description }, { now, verifier, policy });
const check = (probe, opts = {}) => createApplicationVerifier({ resolve, probe, ...opts });
const short = "https://bit.ly/test";
const final = "https://careers.gupy.io/jobs/12345";

test("domain, author, company, source id, repository and application identity rules work offline", async () => {
  for (const [key, value] of Object.entries({
    companies: "ACME", repositories: "Example/JOBS", authors: "Author",
    sourceIds: "Example/Jobs#15", domains: "example.com",
  })) {
    const rule = { [key]: [policyKey(value)] };
    assert.equal((await assessListing(job, { now, policy: rule })).holdReason, "policy", key);
  }
  const hash = applicationHashForUrl("https://jobs.example.com/jobs/12345?utm_medium=social#apply");
  const rule = { applicationHashes: [hash] };
  assert.equal((await assessListing(job, { now, policy: rule })).holdReason, "policy");
  assert.equal(await decision("Apply: https://notexample.net/jobs/1").then(v => v.holdReason), undefined);
  assert.equal((await decision("Apply: https://WWW.EXAMPLE.NET./jobs/1")).holdReason, "policy");
  assert.equal((await decision("Candidatar em example.net")).holdReason, "policy");
  assert.equal((await assessListing({ ...job, title: "Engineer at jobs.example.net" }, { now, policy })).holdReason, "policy");
  assert.equal((await decision(short)).holdReason, "ambiguous");
});

test("the 90 day window uses last update and treats missing content as unavailable", async () => {
  assert.equal(expired({ updatedAt: "2026-09-17T14:00:00Z" }, now), false);
  assert.equal(expired({ updatedAt: "2026-09-17T13:59:59Z" }, now), true);
  assert.equal((await decision("...")).holdReason, "unavailable");
  assert.equal((await assessListing({ ...job, title: "." }, { now })).holdReason, "unavailable");
  assert.equal((await assessListing({ ...job, updatedAt: undefined }, { now })).holdReason, "expired");
  assert.deepEqual(await assessListing({ ...job, issueState: "closed", description: "" }, { now }), {});
});

test("only stable job-specific destinations produce an opaque fingerprint", async () => {
  const destinations = [final + "?utm_source=github", final + "/#foo", final];
  const hash = applicationHashForUrl(final);
  assert.match(hash, /^[\da-f]{64}$/u);
  for (const url of destinations) assert.equal(applicationHashForUrl(url), hash);
  for (const url of ["https://jobs.example.com", "https://example.com/careers", "https://example.com/jobs/search",
    "https://example.com/careers/blog/day-in-the-life", "https://careers.gupy.io/about/team",
    "https://github.com/example/issues/5", short]) assert.equal(applicationHashForUrl(url), undefined);
  assert.notEqual(hash, applicationHashForUrl(final + "9"));
  assert.deepEqual(await decision("Apply: " + final + " and " + final + "9"), {});
});

test("allowed redirect paths yield only the final hash; tokens and URLs are not in the output", async () => {
  const sent = [];
  const verifier = check(async (url, ip) => {
    sent.push([url.href, ip]);
    return url.href === short ? { status: 302, location: final + "?utm_source=other" } : { status: 200 };
  });
  assert.deepEqual(await decision(short + "?secret=user", verifier), { applicationHash: applicationHashForUrl(final) });
  assert.deepEqual(await decision(final, verifier), { applicationHash: applicationHashForUrl(final) });
  assert.deepEqual(sent, [[short, "1.1.1.1"], [final, "1.1.1.1"]]);
});

test("blocked, unknown, malformed or circular redirects are never followed", async () => {
  for (const [location, expected] of [
    ["https://jobs.example.net/jobs/12345", "policy"], [short, "ambiguous"],
    ["http://careers.gupy.io/jobs/5", "ambiguous"], ["https://another.example/jobs/5", "ambiguous"],
    ["https://[::1]/", "ambiguous"], ["https://foo@careers.gupy.io/jobs/5", "ambiguous"],
  ]) {
    let count = 0;
    const verifier = check(async () => { count++; return { status: 302, location }; });
    assert.equal((await decision(short, verifier)).holdReason, expected);
    assert.equal(count, 1);
  }
});

test("untrusted hosts never receive requests, and a single private DNS answer blocks the connection", async () => {
  const blocked = ["127.0.0.1", "169.254.169.254", "192.168.1.1", "::1", "10.0.0.1", "172.16.4.5", "100.64.0.1"];
  for (const ip of blocked) {
    let called = false;
    const verifier = check(() => { called = true; }, { resolve: async () => ["1.1.1.1", ip] });
    assert.equal((await decision(short, verifier)).holdReason, "ambiguous");
    assert.equal(called, false);
  }
  for (const url of ["file:///etc", "https://127.0.0.1", "https://u:p@bit.ly", "https://bit.ly:8080",
    "https://[::1]/jobs/4", "https://localhost"]) assert.equal(publicLink(url), null);
  let resolutions = 0;
  const custom = check(() => {}, { resolve: async () => { resolutions++; return []; } });
  assert.deepEqual(await decision(job.description, custom), { applicationHash: applicationHashForUrl(job.description.slice(7)) });
  assert.equal(resolutions, 0);
});

test("errors, timeouts, non-authoritative 200 on shorteners and quota exhaustion do not simulate closure", async () => {
  for (const status of [403, 405, 429, 500, 404, 410]) {
    const result = await decision(final, check(async () => ({ status })));
    assert.deepEqual(result, { publicationHold: true, holdReason: [404, 410].includes(status) ? "unavailable" : "ambiguous" });
  }
  assert.equal((await decision(short, check(async () => ({ status: 200 })))).holdReason, "ambiguous");
  assert.equal((await decision(short, check(async () => { throw new Error("private-url"); }))).holdReason, "ambiguous");
  let count = 0;
  const verifier = check(async () => { count++; return { status: 302, location: final }; }, { budget: 1 });
  assert.equal((await decision(short, verifier)).holdReason, "ambiguous");
  assert.equal(count, 1);
});
