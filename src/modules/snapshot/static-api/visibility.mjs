import { createHash } from "node:crypto";
import { toPublicOpportunityId } from "./opportunity-id.mjs";
import { collectRepositoryItems } from "./repository-items.mjs";

const validId = id => /^gh_[a-f0-9]{24}$/u.test(id);
const key = id => createHash("sha256").update(id).digest("hex");

// Consumers must distinguish a confirmed withdrawal from a collection gap.
export function buildVisibility(items, countrySnapshots, repositories) {
  const active = {};
  const gone = new Set();
  const aliases = {};
  for (const source of repositories) {
    for (const { number } of source.excludedIssues ?? []) {
      gone.add(key(toPublicOpportunityId({ sourceId: source.repository + "#" + number })));
    }
  }
  for (const record of collectRepositoryItems(countrySnapshots)) {
    if (validId(record.id) && record.issueState === "closed" && !record.publicationHold) {
      gone.add(key(record.id));
    }
  }
  for (const item of items) {
    if (!validId(item.id) || item.factualVersion !== 1 || item.publicationHold || item.issueState !== "open") continue;
    const ids = [item.id, ...(item.sources ?? []).map(source => source.id)].filter(validId);
    if (ids.some(id => gone.has(key(id)))) throw new Error("Withdrawn job found in public index.");
    active[item.id] = new Date(item.updatedAt ?? item.createdAt).toISOString();
    for (const id of ids) if (id !== item.id) aliases[id] = item.id;
  }
  return { version: 1, active, aliases, gone: [...gone].sort() };
}
