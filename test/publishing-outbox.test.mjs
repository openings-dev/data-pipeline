import assert from "node:assert/strict";
import test from "node:test";

import { dispatchPublishingOutbox, mergePublishingOutbox } from "../src/modules/publishing/publishing-outbox.mjs";

const envelope = (key) => ({ identity: { idempotencyKey: key } });

test("durable outbox merge is idempotent", () => {
  assert.deepEqual(
    mergePublishingOutbox([envelope("one")], [envelope("one"), envelope("two")]).map((item) => item.identity.idempotencyKey),
    ["one", "two"],
  );
});

test("removes only publications durably accepted by the platform", async () => {
  const send = async (item) => item.identity.idempotencyKey === "one"
    ? { status: 202 }
    : { status: 429, retryAfter: "300" };
  const result = await dispatchPublishingOutbox([envelope("one"), envelope("two")], send);
  assert.deepEqual(result.remaining.map((item) => item.identity.idempotencyKey), ["two"]);
  assert.deepEqual(result, { accepted: 1, remaining: [envelope("two")] });
});

test("a transport failure retains the envelope for a later retry", async () => {
  const result = await dispatchPublishingOutbox([envelope("one")], async () => {
    throw new Error("lost response");
  });
  assert.deepEqual(result, { accepted: 0, remaining: [envelope("one")] });
});

test("the web outbox caps requests and UTF-8 bytes while retaining unsent items", async () => {
  const queue = Array.from({ length: 32 }, (_, i) => envelope(String(i)));
  const send = async () => ({ status: 202 });
  assert.deepEqual(await dispatchPublishingOutbox(queue, send), { accepted: 25, remaining: queue.slice(25) });
  const large = [envelope("á".repeat(140000)), envelope("à".repeat(140000))];
  assert.deepEqual(await dispatchPublishingOutbox(large, send), { accepted: 1, remaining: [large[1]] });
});

test("quota, provider and transport failures stop optional deliveries and keep the queue intact", async () => {
  for (const response of [{ status: 401 }, { status: 402 }, { status: 403 }, { status: 429 },
    { status: 503 }, { status: 400, retryAfter: "60" }, null]) {
    const queue = [envelope("one"), envelope("two"), envelope("three")];
    let calls = 0;
    const result = await dispatchPublishingOutbox(queue, async () => {
      calls++;
      if (calls === 1) return { status: 202 };
      if (response === null) throw new Error("timeout");
      return response;
    });
    assert.equal(calls, 2);
    assert.deepEqual(result, { accepted: 1, remaining: queue.slice(1) });
  }
});
