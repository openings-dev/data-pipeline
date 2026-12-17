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

test("explicit closure markers suspend an open issue without converting it to a closed issue", async () => {
  let requests = 0;
  const verifier = check(async () => { requests++; return { status: 200 }; });
  for (const edit of [
    { title: "[VAGA ENCERRADA] Backend developer" },
    { title: "Remote developer (closed)" },
    { title: "Designer — vagas preenchidas" },
    { description: "### Inscrições encerradas!\nApply: " + final },
    { description: "Apply: " + final + "\n**Status:** Applications closed." },
    { description: "We are no longer accepting applications." },
    { labels: [{ name: "Vaga fechada" }] },
  ]) {
    const input = { ...job, ...edit };
    assert.deepEqual(await assessListing(input, { now, policy, verifier }),
      { publicationHold: true, holdReason: "unavailable" });
    assert.equal(input.issueState, "open");
  }
  assert.equal(requests, 0);
  for (const text of ["The office is closed on Sundays.", "Experience with closed source software.",
    "Do not apply if the position is closed.", "Nossa última vaga foi encerrada.", "Applications close next week."]) {
    assert.deepEqual(await decision(text, verifier), {});
  }
  assert.deepEqual(await decision("Apply: " + final, verifier), { applicationHash: applicationHashForUrl(final) });
});

test("a redirect to a closed notice, generic board, sign-in or missing destination never validates a job", async () => {
  for (const [location, holdReason] of [
    ["/job-not-found", "unavailable"], ["/vagas/vaga-encerrada", "unavailable"],
    ["/jobs/12345/expired", "unavailable"], ["/jobs/12345?job_status=closed", "unavailable"],
    ["/", "ambiguous"], ["/jobs", "ambiguous"], ["/en/jobs/search", "ambiguous"],
    ["/login", "ambiguous"], ["/jobs/12345/login", "ambiguous"], ["/jobs/12345/reset%2Dpassword", "ambiguous"],
    ["/jobs/12345?job=one&job=two", "ambiguous"],
  ]) {
    const seen = [];
    const verify = check(async url => {
      seen.push(url.href);
      return url.href === final ? { status: 302, location } : { status: 200 };
    });
    assert.deepEqual(await decision(final, verify), { publicationHold: true, holdReason }, location);
    assert.deepEqual(seen, [final], location);
  }
  const verified = check(async url => url.href === final
    ? { status: 301, location: "/jobs/12345-engineer?utm_source=github" } : { status: 200 });
  assert.deepEqual(await decision(final, verified), {
    applicationHash: applicationHashForUrl(final + "-engineer"),
  });
});

test("a successful probe needs a meaningful status and cannot use arbitrary parameters", async () => {
  for (const status of [202, 204, 205, 206, 300, 304, 401, 451]) {
    assert.equal((await decision(final, check(async () => ({ status })))).holdReason, "ambiguous");
  }
  const seen = [];
  const verify = check(async url => { seen.push(url.href); return { status: 200 }; });
  assert.equal((await decision(final + "?job_id=user%40example.com", verify)).holdReason, "ambiguous");
  assert.equal((await decision(final + "/%74oken/abc", verify)).holdReason, "ambiguous");
  assert.equal((await decision(final + "/%252Fsecret", verify)).holdReason, "ambiguous");
  assert.equal((await decision(final + "?gh_jid=12345&utm_medium=mail", verify)).holdReason, undefined);
  assert.deepEqual(seen, [final + "?gh_jid=12345"]);
});

test("a service under rate limit is not retried during this scan, and other allowed hosts still work", async () => {
  const sent = [];
  const verify = check(async url => {
    sent.push(url.hostname);
    return { status: url.hostname === "careers.gupy.io" ? 429 : 200 };
  });
  for (const url of [final, final + "6"]) assert.equal((await decision(url, verify)).holdReason, "ambiguous");
  assert.equal((await decision("https://jobs.lever.co/example/123", verify)).holdReason, undefined);
  assert.deepEqual(sent, ["careers.gupy.io", "jobs.lever.co"]);
});

test("the probe budget cannot be overridden above its hard cap", async () => {
  for (const budget of [-1, 101, Infinity, NaN, 1.5]) assert.throws(() => check(async () => ({}), { budget }));
  let sent = 0;
  const verify = check(async () => { sent++; return { status: 200 }; });
  for (let i = 0; i < 100; i++) assert.equal((await decision(final + i, verify)).holdReason, undefined);
  assert.equal((await decision(final + "extra", verify)).holdReason, "ambiguous");
  assert.equal((await decision(final + 0, verify)).holdReason, undefined);
  assert.equal(sent, 100);
});
