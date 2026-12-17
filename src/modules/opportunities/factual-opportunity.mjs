import { sha256Json } from "../../shared/utils/hash.mjs";
import { toPublicOpportunityId } from "../snapshot/static-api/opportunity-id.mjs";
import { canonicalCountry } from "./location-country.mjs";
import { factualCompanyName, factualLocation, factualTaxonomy } from "./factual-fields.mjs";
import { factualText, factualTitle } from "./factual-text.mjs";
import { blockedListing } from "./listing-policy.mjs";
import { normalizeDiscoveryOpportunity } from "./normalize-discovery-opportunity.mjs";

const HOLD_REASONS = new Set(["expired", "unavailable", "policy", "ambiguous"]);
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);

function timestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/u.test(value)
    || !Number.isFinite(Date.parse(value))) throw new Error("Invalid issue timestamp");
  return value;
}

function revision(item) {
  const { repository, sourceId } = item;
  if (typeof repository !== "string" || !/^[\w-]{1,100}\/[\w.-]{1,100}$/u.test(repository)
    || typeof sourceId !== "string" || !sourceId.startsWith(repository + "#")
    || !/^[1-9]\d{0,14}$/u.test(sourceId.slice(repository.length + 1))) {
    throw new Error("Invalid issue identity");
  }
  const contentHash = digest(item.contentHash) ? item.contentHash :
    sha256Json({ title: item.title ?? "", body: item.description ?? "" });
  return {
    id: toPublicOpportunityId({ sourceId }), sourceId, repository, factualVersion: 1,
    issueState: item.issueState, contentHash, createdAt: timestamp(item.createdAt),
    updatedAt: timestamp(item.updatedAt ?? item.createdAt),
  };
}

function attribution(user) {
  const login = user?.handle ?? user?.id;
  const handle = typeof login === "string" && /^[a-z\d][a-z\d-]{0,38}$/iu.test(login)
    && !/\d{7}/u.test(login) ? login : "unknown";
  const avatarUrl = handle === "unknown" ? "" : "https://github.com/" + handle + ".png?size=80";
  return { id: handle, name: handle, handle, avatarUrl };
}

// Rebuild every public field. Never spread raw issue fields, legacy aliases,
// arbitrary labels or licence text from a stored item into a new publication.
export function toFactualOpportunity(input) {
  const meta = revision(input);
  if (meta.issueState === "closed") return meta;
  if (meta.issueState !== "open") throw new Error("Unrecognized issue state");
  if (input.publicationHold) {
    const holdReason = HOLD_REASONS.has(input.holdReason) ? input.holdReason : "ambiguous";
    return { ...meta, publicationHold: true, holdReason };
  }
  // Offline rebuilds retain identifiers but do not have the original issue body.
  if (blockedListing(input)) return { ...meta, publicationHold: true, holdReason: "policy" };
  const item = normalizeDiscoveryOpportunity(input);
  const sourceLocation = canonicalCountry(item.sourceLocation?.country ?? item.country)
    ?? canonicalCountry("Global");
  const { repository, sourceId } = meta;
  const owner = repository.split("/")[0];
  const repositoryUrl = "https://github.com/" + repository;
  const taxonomy = factualTaxonomy(item.taxonomy);
  const tags = [...new Set(Object.values(taxonomy).flat())].sort();
  const jobLocation = factualLocation(item.jobLocation);
  const companyName = factualCompanyName(item.companyName);
  const facts = {
    title: factualTitle(item.title), jobLocation, taxonomy,
    ...(companyName && { companyName }),
  };
  const evidence = key => ["declared", "inferred"].includes(item.dataProvenance?.[key])
    ? item.dataProvenance[key] : "unknown";
  return {
    ...meta, ...facts, ...factualText(facts), sourceLocation, tags, sourceTags: tags,
    sourceType: "github-issue", region: sourceLocation.region, country: sourceLocation.country,
    repositoryUrl, url: repositoryUrl + "/issues/" + sourceId.split("#")[1],
    author: attribution(item.author),
    community: {
      id: owner, name: owner, repository, url: repositoryUrl,
      avatarUrl: "https://github.com/" + owner + ".png?size=80",
    },
    dataProvenance: {
      location: jobLocation.country || jobLocation.city ? evidence("location") : "unknown",
      salary: "unknown", seniority: taxonomy.seniority.length ? evidence("seniority") : "unknown",
      workModel: jobLocation.workModel || taxonomy.workModels.length ? evidence("workModel") : "unknown",
    },
    ...(digest(item.applicationHash) && { applicationHash: item.applicationHash }),
  };
}
