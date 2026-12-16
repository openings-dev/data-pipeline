import { sha256Json } from "../../shared/utils/hash.mjs";
import { extractTags } from "./tags-extractor.mjs";
import { extractJobLocation } from "./job-location.mjs";
import { extractStructuredTaxonomy } from "./structured-taxonomy.mjs";
import { parseCompanyName } from "./company-name.mjs";
import { addIssueDataProvenance } from "./data-provenance.mjs";
import { toFactualOpportunity } from "./factual-opportunity.mjs";

export function mapIssueToOpportunity(issue, repository) {
  const title = issue.title ?? "";
  const body = issue.body ?? "";
  const createdAt = issue.created_at ?? new Date().toISOString();
  const meta = {
    repository: repository.repository,
    sourceId: repository.repository + "#" + issue.number,
    issueState: issue.state === "closed" ? "closed" : "open",
    contentHash: sha256Json({ title: issue.source_title ?? title, body }),
    createdAt, updatedAt: issue.updated_at ?? createdAt,
    publicationHold: issue.publicationHold, holdReason: issue.holdReason,
  };
  if (meta.issueState === "closed" || meta.publicationHold) return toFactualOpportunity(meta);
  const sourceLocation = {
    country: repository.country, countryCode: repository.countryCode, region: repository.region,
  };
  const facts = addIssueDataProvenance({
    ...meta, title, sourceLocation, applicationHash: issue.applicationHash,
    companyName: parseCompanyName(title, body),
    author: { handle: issue.user?.login },
    jobLocation: extractJobLocation({ title, body, sourceLocation }),
    taxonomy: extractStructuredTaxonomy({ title, body, labels: extractTags(issue) }),
  }, { title, body });
  return toFactualOpportunity(facts);
}

export function sortOpportunitiesByDate(opportunities) {
  return [...opportunities].sort(
    (left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime(),
  );
}
