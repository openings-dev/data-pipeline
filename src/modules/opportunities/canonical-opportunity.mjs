import { opportunitySource } from "./opportunity-sources.mjs";

function timestamp(value) {
  const parsed = Date.parse(value ?? "");
  return Number.isNaN(parsed) ? 0 : parsed;
}

// Keep the oldest public ID stable. Never restore a removed field from a
// secondary listing, even when the copy is newer or carries more information.
export function canonicalOpportunity(group) {
  const sorted = [...group].sort((left, right) =>
    timestamp(left.createdAt) - timestamp(right.createdAt) || left.id.localeCompare(right.id));
  const [primary] = sorted;
  const latest = sorted.reduce((a, b) => timestamp(a.updatedAt) >= timestamp(b.updatedAt) ? a : b);
  const licenses = sorted.flatMap(item => item.contentLicenses ?? []);
  const contentLicenses = [...new Map(licenses.map(license => [license.repository, license])).values()];
  const { salary, sourceTitle, ...facts } = primary;
  return {
    ...facts,
    ...(contentLicenses.length && { contentLicenses }),
    updatedAt: latest.updatedAt ?? primary.updatedAt,
    dataProvenance: { ...primary.dataProvenance, salary: "unknown" },
    sources: sorted.map(opportunitySource),
    deduplication: { sourceCount: sorted.length },
  };
}
