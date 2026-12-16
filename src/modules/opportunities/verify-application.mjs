import { Resolver } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIPv4 } from "node:net";
import { isCareerLink, isShortLink, publicLink } from "./application-links.mjs";

const denied = new BlockList();
for (const range of [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
  "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16",
  "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
]) {
  const [address, bits] = range.split("/");
  denied.addSubnet(address, Number(bits));
}

const publicIPv4 = address => isIPv4(address) && !denied.check(address);
const ambiguous = { holdReason: "ambiguous" };
const onlyPublicParams = /^(gh_jid|job|jobid|job_id|position|positionid|requisition|vacancy)$/i;

function head(url, address) {
  return new Promise((resolve, reject) => {
    const req = request({
      method: "HEAD", hostname: address, port: 443, servername: url.hostname, agent: false,
      rejectUnauthorized: true, path: url.pathname + url.search, maxHeaderSize: 8192,
      headers: { Host: url.hostname, "User-Agent": "Openings-Link-Check/1.0" },
      signal: AbortSignal.timeout(3500),
    }, response => {
      resolve({ status: response.statusCode, location: response.headers.location });
      response.destroy();
    });
    req.on("error", reject);
    req.end();
  });
}

// Never send a token, cookie or arbitrary query. Pin the TLS connection to the reviewed IP.
// HEAD says whether an endpoint responds, not whether the employer is still hiring.
export function createApplicationVerifier({
  resolve = hostname => new Resolver({ timeout: 1200, tries: 1 }).resolve4(hostname),
  probe = head, budget = 100,
} = {}) {
  const cache = new Map();
  return async function verify(initial, blocked) {
    let url = publicLink(initial);
    const seen = new Set();
    try {
      for (let hop = 0; hop <= 4; hop++) {
        if (!url) return ambiguous;
        if (blocked(url)) return { holdReason: "policy" };
        // Unrecognized direct links are never fetched. Unknown redirect destinations stay on hold.
        if (!isShortLink(url) && !isCareerLink(url)) return hop ? ambiguous : { url };
        if (url.protocol !== "https:" || /(?:token|password|reset|unsubscribe|logout|confirm)/iu.test(url.pathname)) {
          return ambiguous;
        }
        for (const key of [...url.searchParams.keys()]) {
          if (!onlyPublicParams.test(key)) url.searchParams.delete(key);
        }
        if (seen.has(url.href)) return ambiguous;
        seen.add(url.href);
        if (!cache.has(url.href)) {
          if (budget-- <= 0) return ambiguous;
          const answers = await resolve(url.hostname);
          if (!answers.length || !answers.every(publicIPv4)) return ambiguous;
          cache.set(url.href, await probe(url, answers[0]));
        }
        const { status, location } = cache.get(url.href);
        if (status === 410 || status === 404) return { holdReason: "unavailable" };
        if (status >= 200 && status < 300) return isShortLink(url) ? ambiguous : { url };
        if (![301, 302, 303, 307, 308].includes(status) || !location) return ambiguous;
        url = publicLink(new URL(location, url));
      }
    } catch {
      // Resolution failures, timeouts, invalid redirects and TLS errors are inconclusive.
    }
    return ambiguous;
  };
}
