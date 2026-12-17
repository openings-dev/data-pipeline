import { announcesClosure } from "./application-status.mjs";
import { readFileSync } from "node:fs";
import { applicationHashForUrl, digest, domainsOf, extractLinks, isShortLink } from "./application-links.mjs";

export const activeWindowMs = 90 * 24 * 60 * 60 * 1000;
export const defaultPolicy = JSON.parse(readFileSync(new URL("../catalog/listing-policy.json", import.meta.url)));
for (const key of ["domains", "authors", "repositories", "companies", "sourceIds", "applicationHashes"]) {
  if (!Array.isArray(defaultPolicy[key]) || !defaultPolicy[key].every(value => /^[a-f0-9]{64}$/u.test(value))) {
    throw new Error("Invalid listing policy: " + key);
  }
}
const hold = holdReason => ({ publicationHold: true, holdReason });
const normalized = value => String(value ?? "").toLowerCase().normalize("NFKC").replace(/\s+/gu, " ").trim();

// Policy entries are SHA-256 fingerprints, not the underlying names or URLs.
export function policyKey(value) {
  return digest(normalized(value));
}

function isBlocked(policy, key, value) {
  return Boolean(value && policy[key]?.includes(policyKey(value)));
}

function blockedTarget(url, policy) {
  return domainsOf(url.hostname).some(host => isBlocked(policy, "domains", host))
    || policy.applicationHashes?.includes(applicationHashForUrl(url));
}

export function blockedListing(item, policy = defaultPolicy) {
  const supported = [item.companyName, item.title?.split(/\s(?:-|—|\||@|at|na|no)\s/iu).at(-1)];
  return isBlocked(policy, "repositories", item.repository)
    || isBlocked(policy, "authors", item.author?.handle ?? item.author?.id)
    || isBlocked(policy, "sourceIds", item.sourceId)
    || supported.some(company => isBlocked(policy, "companies", company))
    || (item.applicationHash && policy.applicationHashes?.includes(item.applicationHash));
}

export function expired(item, now) {
  const updated = Date.parse(item.updatedAt ?? item.createdAt);
  return !Number.isFinite(updated) || new Date(now).getTime() - updated > activeWindowMs;
}

export async function assessListing(item, { now = new Date(), verifier = null, policy = defaultPolicy } = {}) {
  if (item.issueState === "closed") return {};
  if (blockedListing(item, policy)) return hold("policy");
  if (expired(item, now)) return hold("expired");
  const text = String(item.description ?? "");
  if (!/[\p{L}\p{N}]/u.test(item.title ?? "") || !/[\p{L}\p{N}]/u.test(text)) return hold("unavailable");
  const references = item.title + " " + text;
  for (const match of references.matchAll(/\b(?:[a-z\d-]{1,63}\.){1,15}[a-z]{2,63}\b/giu)) {
    if (domainsOf(match[0]).some(host => isBlocked(policy, "domains", host))) return hold("policy");
  }
  if (announcesClosure(item)) return hold("unavailable");
  const links = extractLinks(text);
  const titleLinks = extractLinks(item.title);
  if (!links || !titleLinks) return hold("ambiguous");
  links.push(...titleLinks);
  if (links.filter(link => link.candidate).length > 6) return hold("ambiguous");
  const blocked = url => blockedTarget(url, policy);
  if (links.some(({ url }) => url && blocked(url))) return hold("policy");
  const hashes = new Set();
  for (const { url, candidate } of links) {
    if (!candidate) continue;
    if (!url) return hold("ambiguous");
    if (!verifier && isShortLink(url)) return hold("ambiguous");
    const result = verifier ? await verifier(url, blocked, now) : { url };
    if (result.holdReason) return hold(result.holdReason);
    if (!result.url || isShortLink(result.url)) return hold("ambiguous");
    if (blocked(result.url)) return hold("policy");
    const hash = applicationHashForUrl(result.url);
    if (hash) hashes.add(hash);
  }
  // Multiple distinct offers in one issue do not prove identity with a single offer.
  return hashes.size === 1 ? { applicationHash: [...hashes][0] } : {};
}
