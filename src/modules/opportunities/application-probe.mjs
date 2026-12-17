import { request } from "node:https";
import { addAbortSignal } from "node:stream";
import { applicationHashForUrl, isCareerLink } from "./application-links.mjs";
import { pageAnnouncesClosure } from "./application-page.mjs";

const maxBytes = 128 * 1024;
const htmlType = /^text\/html(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?\s*$/iu;

async function inspectPage(response, url, now, signal) {
  const headers = response.headers;
  if (!htmlType.test(headers["content-type"]) || !/^identity$/iu.test(headers["content-encoding"] ?? "identity")
      || Number(headers["content-length"]) > maxBytes) return false;

  // Never infer closure from a partial document, even if the first bytes look conclusive.
  const chunks = [];
  let size = 0;
  for await (const chunk of addAbortSignal(signal, response)) {
    size += chunk.length;
    if (size > maxBytes) return false;
    chunks.push(chunk);
  }
  if (response.complete === false || (headers["content-length"] !== undefined && Number(headers["content-length"]) !== size)) {
    throw new Error("Incomplete application page");
  }
  const html = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size));
  return pageAnnouncesClosure(html, url, now);
}

// A single request pinned to the approved IP. Keep the original host for TLS and HTTP only.
export async function probeApplication(url, address, now) {
  const inspect = isCareerLink(url) && Boolean(applicationHashForUrl(url));
  const signal = AbortSignal.timeout(3500);
  const response = await new Promise((resolve, reject) => {
    const req = request({
      method: inspect ? "GET" : "HEAD", hostname: address, port: 443, servername: url.hostname, agent: false,
      rejectUnauthorized: true, path: url.pathname + url.search, maxHeaderSize: 8192, signal,
      headers: { Host: url.hostname, "User-Agent": "Openings-Link-Check/1.0", "Accept-Encoding": "identity" },
    }, resolve);
    req.on("error", reject);
    req.end();
  });
  try {
    const status = response.statusCode;
    if (status === 200 && inspect) return { status, closed: await inspectPage(response, url, now, signal) };
    return { status, location: response.headers.location };
  } finally {
    response.destroy();
  }
}
