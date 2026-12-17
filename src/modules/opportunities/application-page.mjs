import { closedPageHeading, expiredPosting } from "./application-status.mjs";

const excluded = new Set(["aside", "footer", "nav", "svg", "math", "template"]);
const rawText = new Set(["title", "script", "style", "noscript", "textarea", "iframe", "xmp", "noembed"]);
const voidTags = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

function attributes(text) {
  const values = new Map();
  const attribute = /([^\s="'<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/gu;
  for (const [, name, double, single, bare] of text.matchAll(attribute)) {
    if (values.has(name.toLowerCase())) continue;
    values.set(name.toLowerCase(), (double ?? single ?? bare ?? "").trim().toLowerCase());
  }
  return values;
}

// Only inspect a small subset of HTML. Consume quoted attributes and raw text as units
// so that markup in scripts, comments and UI templates cannot masquerade as headings.
function pageElements(html) {
  const elements = [];
  const tag = /<(\/?)(!?[a-z][\w:-]*)(?=[\s/>])((?:[^"'<>]|"[^"]*"|'[^']*')*)>/iy;
  const hidden = [];
  let cursor = 0;
  while ((cursor = html.indexOf("<", cursor)) !== -1) {
    if (html.startsWith("<!--", cursor)) {
      const end = html.indexOf("-->", cursor + 4);
      if (end < 0) return;
      cursor = end + 3;
      continue;
    }
    tag.lastIndex = cursor;
    const match = tag.exec(html);
    if (!match) return;
    cursor = tag.lastIndex;
    const name = match[2].toLowerCase();
    if (match[1]) {
      if (name === hidden.at(-1)) hidden.pop();
      continue;
    }
    if (voidTags.has(name)) continue;
    const attrs = attributes(match[3]);
    const invisible = attrs.has("hidden") || attrs.get("aria-hidden") === "true"
      || /(?:display\s*:\s*none|visibility\s*:\s*hidden)/u.test(attrs.get("style"));
    if (rawText.has(name)) {
      const end = new RegExp("</" + name + "\\s*>", "ig");
      end.lastIndex = cursor;
      const closing = end.exec(html);
      if (!closing) return;
      if (!hidden.length && !invisible && (name === "title" ||
          (name === "script" && attrs.get("type") === "application/ld+json"))) {
        elements.push([name, html.slice(cursor, closing.index)]);
      }
      cursor = end.lastIndex;
    } else if (excluded.has(name) || invisible || hidden.at(-1) === name) {
      hidden.push(name);
    } else if (name === "h1" && !hidden.length) {
      const heading = /^([^<]{1,250})<\/h1\s*>/iu.exec(html.slice(cursor, cursor + 260));
      elements.push([name, heading?.[1] ?? ""]);
    }
  }
  return elements;
}

export function pageAnnouncesClosure(html, url, now) {
  const headings = new Map();
  const postings = [];
  for (const [name, text] of pageElements(html) ?? []) {
    if (name === "script") {
      let data;
      try { data = JSON.parse(text); } catch { continue; }
      // Do not search nested recommendations or treat a list of roles as one vacancy.
      const entries = Array.isArray(data) ? data : data?.["@graph"] ?? [data];
      if (!Array.isArray(entries)) continue;
      for (const item of entries) {
        const types = [item?.["@type"]].flat();
        if (types.includes("JobPosting") || types.includes("https://schema.org/JobPosting")) postings.push(item);
      }
    } else {
      // Multiple h1s can be cards for related roles. Only a unique heading is evidence.
      headings.set(name, !headings.has(name) && text.length <= 250 && closedPageHeading(text));
    }
  }
  return headings.get("title") || headings.get("h1") || (postings.length === 1 && expiredPosting(postings[0], url, now));
}
