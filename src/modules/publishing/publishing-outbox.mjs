export function mergePublishingOutbox(existing, additions) {
  const byKey = new Map();
  for (const envelope of [...existing, ...additions]) {
    const key = envelope?.identity?.idempotencyKey;
    if (typeof key !== "string" || key.length === 0) throw new Error("Publication idempotency key is required.");
    if (!byKey.has(key)) byKey.set(key, envelope);
  }
  return [...byKey.values()];
}

export async function dispatchPublishingOutbox(outbox, send) {
  const remaining = [];
  let accepted = 0;
  let bytesLeft = 512 * 1024;
  let stopped = false;
  for (const [index, envelope] of outbox.entries()) {
    if (stopped || index >= 25) {
      remaining.push(envelope);
      continue;
    }
    const size = Buffer.byteLength(JSON.stringify(envelope));
    if (size > bytesLeft) {
      remaining.push(envelope);
      continue;
    }
    bytesLeft -= size;
    try {
      const { status, retryAfter } = await send(envelope);
      if (status === 202) accepted += 1;
      else remaining.push(envelope);
      stopped = Boolean(retryAfter) || [401, 402, 403, 429].includes(status) || status >= 500;
    } catch {
      remaining.push(envelope);
      stopped = true;
    }
  }
  return { accepted, remaining };
}
