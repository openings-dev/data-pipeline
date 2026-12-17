import { createHash } from "node:crypto";
import { toPublicOpportunityId } from "../snapshot/static-api/opportunity-id.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");

// Derive the probe from the existing exclusion registry, never a hardcoded case.
// Only request headers from this site's own origin. Never log paths or content.
export async function checkServing(visibility, repositories, fetcher = fetch, previous = visibility.active) {
  const { active, aliases, gone } = visibility;
  const excluded = repositories.flatMap(source => (source.excludedIssues ?? [])
    .map(issue => toPublicOpportunityId({ sourceId: source.repository + "#" + issue.number })));
  const withdrawn = excluded.find(id => gone.includes(hash(id)));
  if (!withdrawn || active[withdrawn] || aliases[withdrawn]) throw new Error("No valid withdrawal control");
  const live = Object.keys(active).find(id => Object.hasOwn(previous, id)) ?? Object.keys(active)[0];
  if (live && !/^gh_[a-f0-9]{24}$/u.test(live)) throw new Error("Invalid control identifier");
  const probe = async id => {
    try {
      return await fetcher("https://openings.dev/jobs/" + id + "/", {
        method: "HEAD", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new Error("Listing probe unavailable");
    }
  };
  const negative = await probe(withdrawn);
  if (negative.status !== 404 || !/\bno-store\b/iu.test(negative.headers.get("cache-control") ?? "")
    || !/\bnoindex\b/iu.test(negative.headers.get("x-robots-tag") ?? "")) {
    throw new Error("Withdrawn listing probe failed");
  }
  if (live && (await probe(live)).status !== 200) throw new Error("Active listing probe failed");
  return { active: live ? 200 : null, withdrawn: 404 };
}
