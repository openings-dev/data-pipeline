import { RateLimitError } from "../../shared/errors/rate-limit-error.mjs";

// Bound bytes after decompression, including responses without Content-Length.
// Treat exhaustion like a quota stop: discovery stops, collection never publishes a subset.
export function createJsonBudget(total, perResponse = 8 * 1024 * 1024) {
  let remaining = total;
  const exhausted = () => new RateLimitError("GitHub response byte budget reached.", null, null);
  return async response => {
    const limit = Math.min(remaining, perResponse);
    if (limit <= 0 || Number(response.headers.get("content-length")) > limit) {
      await response.body?.cancel().catch(() => {});
      throw exhausted();
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      remaining -= chunk.byteLength;
      if (size > limit) throw exhausted();
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
    } catch {
      throw new Error("Invalid GitHub JSON");
    }
  };
}
