import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import https, { request } from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough, Readable } from "node:stream";
import test from "node:test";
import { applicationHashForUrl } from "../src/modules/opportunities/application-links.mjs";
import { assessListing } from "../src/modules/opportunities/listing-policy.mjs";
import { createApplicationVerifier } from "../src/modules/opportunities/verify-application.mjs";

const now = new Date("2032-06-01T14:00:00Z");
const target = "https://careers.gupy.io/jobs/12345";
const notice = "<h1>Vaga encerrada</h1>";
const held = { publicationHold: true, holdReason: "unavailable" };
const listed = { applicationHash: applicationHashForUrl(target) };
const jsonLd = data => '<script type="application/ld+json">' + JSON.stringify(data) + "</script>";
const job = { "@type": "JobPosting", validThrough: "2032-05-31" };

function offline(t) {
  const sent = [];
  const replies = [];
  const fake = t.mock.method(https, "request", (options, receive) => {
    sent.push(options);
    const req = new EventEmitter();
    req.end = () => receive(replies.shift());
    return req;
  });
  syncBuiltinESMExports();
  assert.equal(request, fake);
  t.after(() => { fake.mock.restore(); syncBuiltinESMExports(); });

  function reply(content, headers = {}, statusCode = 200) {
    const stream = content instanceof Readable ? content : Readable.from([Buffer.from(content)]);
    stream.headers = { "content-type": "text/html; charset=UTF-8", ...headers };
    stream.statusCode = statusCode;
    replies.push(stream);
    return stream;
  }
  function scan(budget = 1) {
    const verifier = createApplicationVerifier({ resolve: async () => ["1.1.1.1"], budget });
    return (description = target) => assessListing({
      title: "Developer", description, issueState: "open", updatedAt: now.toISOString(),
    }, { now, verifier });
  }
  return { reply, scan, sent, check: (...args) => scan()(...args) };
}

test("an explicit closure in a page title or primary heading holds an otherwise valid issue", async t => {
  const { reply, check } = offline(t);
  for (const page of [
    notice, "<title>Applications closed | Example</title>", "<H1 class='notice'>Inscrições encerradas!</H1>",
    "<h1>This job is no longer available.</h1>", "<h1>Esta vaga foi encerrada.</h1>",
    "<h1>This position has been filled</h1>", "<title>This job posting has expired</title>",
    "<h1>This job is no longer accepting applications.</h1>", "<h1>Esta vaga não está mais disponível</h1>",
  ]) {
    reply(page);
    assert.deepEqual(await check(), held, page);
  }
});

test("ordinary copy, scripts, templates and secondary notices cannot close the current job", async t => {
  const { reply, check } = offline(t);
  for (const page of [
    "<p>Vaga encerrada</p>", "<h1>Our office is closed</h1>", "<h1>Applications close next week</h1>",
    "<h1>How to tell if a job is closed</h1>", "<h1>Engineer</h1>" + notice,
    notice + "<main><h1>Current opening</h1></main>", '<div aria-hidden="true">' + notice + "</div>",
    "<h2>Job closed</h2>", "<aside>" + notice + "</aside>", "<h1 hidden>Vaga encerrada</h1>",
    "<!-- " + notice + " -->", "<script>const message = '" + notice + "';</script>",
    "<template>" + notice + "</template>", "<svg><title>Job closed</title></svg>",
    '<div data-copy="' + notice + '"></div>', "<textarea>" + notice + "</textarea>",
  ]) {
    reply(page);
    assert.deepEqual(await check(), listed, page);
  }
});

test("one expired JobPosting uses the scan clock, calendar boundaries and explicit time zones", async t => {
  const { reply, check } = offline(t);
  for (const data of [
    job, { "@graph": [{ "@type": "WebSite" }, { ...job, url: target }] },
    [{ ...job, validThrough: "2032-06-01T10:59:59-03:00" }],
  ]) {
    reply(jsonLd(data));
    assert.deepEqual(await check(), held);
  }
  for (const validThrough of ["2032-06-01", "2032-06-02", "2032-06-01T14:00:00Z",
    "2032-06-01T12:59:59-03:00", "2032-05-01T10:30:00", "2032-02-31", "invalid", 1, null]) {
    reply(jsonLd({ ...job, validThrough }));
    assert.deepEqual(await check(), listed, String(validThrough));
  }
});

test("malformed, conflicting and unrelated structured data are inconclusive", async t => {
  const { reply, check } = offline(t);
  for (const page of [
    jsonLd({ ...job, "@type": "Event" }), jsonLd({ ...job, url: target + "6" }),
    jsonLd({ "@type": "ItemList", itemListElement: [job] }),
    jsonLd({ "@graph": [job, { ...job, validThrough: "2033-01-01" }] }),
    jsonLd(job) + jsonLd({ ...job, validThrough: "2032-07-15" }),
    jsonLd(job).replace("application/ld+json", "application/json"),
    jsonLd(job).replace('type="', 'type="application/json" type="'),
    jsonLd(job) + jsonLd({ ...job, "@type": ["JobPosting"], validThrough: "2033-01-01" }),
    jsonLd(job) + "<script>unfinished",
    jsonLd(job).replace('type="', 'data-type="'), jsonLd(job).replace("{", "{,"),
    "<!-- " + jsonLd(job) + " -->",
  ]) {
    reply(page);
    assert.deepEqual(await check(), listed, page);
  }
});

test("one pinned GET replaces HEAD for the specific job and caches only its decision", async t => {
  const { sent, reply, scan, check } = offline(t);
  const short = "https://bit.ly/test";
  reply("", { location: target + "?utm_source=secret", "set-cookie": "private=123" }, 302);
  reply(notice + "<p>private text</p>");
  const follow = scan(2);
  assert.deepEqual(await follow(short + "?token=secret"), held);
  assert.deepEqual(await follow(target), held);
  assert.equal((await follow(target + "6")).holdReason, "ambiguous");
  assert.deepEqual(sent.map(r => [r.method, r.path]), [["HEAD", "/test"], ["GET", "/jobs/12345"]]);
  const { hostname, port, servername, agent, rejectUnauthorized, maxHeaderSize, headers } = sent[1];
  assert.deepEqual([hostname, port, servername, agent, rejectUnauthorized, maxHeaderSize],
    ["1.1.1.1", 443, "careers.gupy.io", false, true, 8192]);
  assert.equal(headers.Host, servername);
  assert.equal(headers["Accept-Encoding"], "identity");
  assert.doesNotMatch(JSON.stringify(sent), /secret|private|cookie|authorization/iu);
  reply(notice);
  assert.deepEqual(await check("https://careers.gupy.io/"), {});
  assert.equal(sent[2].method, "HEAD");
  assert.deepEqual(await check("https://example.com/jobs/12345"),
    { applicationHash: applicationHashForUrl("https://example.com/jobs/12345") });
  assert.equal(sent.length, 3);
});

test("only complete, uncompressed UTF-8 HTML within the byte cap is examined", async t => {
  const { reply, check } = offline(t);
  const cap = 128 * 1024;
  for (const headers of [
    { "content-type": "text/plain" }, { "content-type": "text/html-not-really" },
    { "content-type": "text/html; charset=UTF-16" }, { "content-type": "" },
    { "content-encoding": "gzip" }, { "content-length": String(cap + 1) },
  ]) {
    const response = reply(notice, headers);
    assert.deepEqual(await check(), listed);
    assert.ok(response.destroyed);
    assert.equal(response.readableDidRead, false);
  }
  const exact = Buffer.from(notice.padEnd(cap, " "));
  const split = [exact.subarray(0, 4), exact.subarray(4)];
  reply(Readable.from(split));
  assert.deepEqual(await check(), held);
  const oversized = reply(Readable.from([...split, Buffer.from("x")]), { "content-length": "10" });
  assert.deepEqual(await check(), listed);
  assert.ok(oversized.destroyed);
  const truncated = reply(notice);
  truncated.complete = false;
  assert.deepEqual(await check(), { publicationHold: true, holdReason: "ambiguous" });
});

test("the request deadline also stops a hanging response body without trusting partial HTML", async t => {
  const { reply, check, sent } = offline(t);
  const controller = new AbortController();
  const timeout = t.mock.method(AbortSignal, "timeout", () => controller.signal);
  const body = reply(new PassThrough());
  body.write(notice);
  const result = check();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(timeout.mock.calls[0].arguments[0], 3500);
  assert.equal(sent[0].signal, controller.signal);
  controller.abort();
  assert.deepEqual(await result, { publicationHold: true, holdReason: "ambiguous" });
  assert.ok(body.destroyed);
});
