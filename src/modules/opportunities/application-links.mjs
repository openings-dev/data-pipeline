import { createHash } from "node:crypto";
import { isIP } from "node:net";

const shortening = new Set([
  "bit.ly", "tinyurl.com", "lnkd.in", "t.co", "shorturl.at", "rb.gy", "goo.gl", "grnh.se",
  "s.gy", "rebrand.ly", "tiny.cc", "is.gd", "cutt.ly", "ow.ly", "linktr.ee", "buff.ly",
]);
const careerDomains = new Set([
  "gupy.io", "greenhouse.io", "jobs.lever.co", "jobs.ashbyhq.com", "jobs.quickin.io",
  "inhire.app", "teamtailor.com", "workable.com", "coodesh.com", "smartrecruiters.com",
  "myworkdayjobs.com", "talent.rdstation-tm.com", "jobs.github.com",
]);
const applyPath = /\/(?:apply|careers?|jobs?|openings?|opportunities|positions?|requisitions?|vagas?|vacancies)\/[^/]+/i;
const excludedSegments = new Set([
  "about", "benefits", "blog", "contact", "culture", "events", "faq", "faqs", "insights", "life",
  "locations", "news", "offices", "press", "privacy", "resources", "stories", "story", "team",
  "teams", "terms", "values", "articles", "posts", "search",
]);
const applyField = /(?:candidat|inscri[cç]|aplic[ae]|apply\b|application\b|job (?:posting|link)|vaga:|link:)/iu;
const jobParam = /^(?:gh_jid|job|jobid|job_id|position|positionid|requisition|vacancy)$/i;

export function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function domainsOf(hostname) {
  const parts = hostname.toLowerCase().replace(/\.+$/u, "").split(".");
  return parts.slice(1).map((_, i) => parts.slice(i).join("."));
}

export function isShortLink(url) {
  return domainsOf(url.hostname).some(domain => shortening.has(domain));
}

export function isCareerLink(url) {
  return domainsOf(url.hostname).some(domain => careerDomains.has(domain));
}

export function publicLink(value) {
  if (String(value).length > 2048) return null;
  try {
    const url = new URL(value);
    if (!/^https?:$/u.test(url.protocol) || url.username || url.password || url.port) return null;
    const host = url.hostname.replace(/\.+$/u, "");
    if (isIP(host) || !/^(?:[a-z\d-]+\.)+[a-z]{2,63}$/u.test(host)) return null;
    url.hostname = host;
    url.hash = "";
    return url;
  } catch { return null; }
}

// Stable per-job identity. Never identify an entire board, homepage or tracking URL as a job.
export function applicationHashForUrl(value) {
  const url = publicLink(value);
  if (!url || isShortLink(url) || domainsOf(url.hostname).includes("github.com")) return undefined;
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname.replace(/\/+$/, "");
  if (path.toLowerCase().split("/").some(segment => excludedSegments.has(segment))) return undefined;
  const id = [...url.searchParams].find(([name, val]) => jobParam.test(name) && val);
  if (id) return digest(host + path + "?" + id[0].toLowerCase() + "=" + id[1]);
  if (!applyPath.test(path) && !(isCareerLink(url) && /\/[^/]+\/[^/]+/u.test(path))) return undefined;
  if (/\/(?:all|apply|about|faq|contact|blog|search|list|terms|privacy)$/iu.test(path)) return undefined;
  return digest(host + path);
}

export function extractLinks(text) {
  const links = new Map();
  for (const match of text.matchAll(/https?:\/\/[^\s<>\]"'()]+/giu)) {
    const prefix = text.slice(Math.max(0, match.index - 120), match.index);
    const value = match[0].replace(/[,.;:*]+$/gu, "");
    const url = publicLink(value);
    const candidate = applyField.test(prefix) || (url && (isShortLink(url)
      || isCareerLink(url) || applyPath.test(url.pathname))) || text.trim() === value;
    const key = url?.href ?? value;
    if (!links.has(key) || candidate) links.set(key, { url, candidate });
    if (links.size > 32) return null;
  }
  return [...links.values()];
}
