import { readFile } from "node:fs/promises";
import { IncompleteScan, SourceHold } from "../github/github-client.mjs";
import { parseCompanyName } from "../opportunities/company-name.mjs";
import { toFactualOpportunity } from "../opportunities/factual-opportunity.mjs";
import { admitIssue } from "../opportunities/issue-admission.mjs";
import { assessListing, expired } from "../opportunities/listing-policy.mjs";
import { mapIssueToOpportunity, sortOpportunitiesByDate } from "../opportunities/opportunity-mapper.mjs";
import { repositoryShardRelativePath, toSnapshotPath } from "../snapshot/snapshot-paths.mjs";

async function previousRecords(root, repository) {
  const records = new Map();
  if (!root) return records;
  const relativePath = repositoryShardRelativePath(repository.countryCode, repository.repository);
  try {
    const shard = JSON.parse(await readFile(toSnapshotPath(root, relativePath), "utf8"));
    if (shard.repository !== repository.repository) throw new IncompleteScan("Unexpected repository.");
    for (const item of shard.items) {
      const number = Number(item.sourceId.split("#")[1]);
      if (!Number.isSafeInteger(number) || number < 1 || records.has(number)
          || item.sourceId !== repository.repository + "#" + number) throw new IncompleteScan("Invalid issue id.");
      records.set(number, item);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw new IncompleteScan("Unreadable prior repository snapshot.");
  }
  return records;
}

function checkIssue(issue, repository, now, verifier) {
  return assessListing({
    sourceId: repository + "#" + issue.number, repository, issueState: issue.state,
    title: issue.title, description: issue.body, labels: issue.labels, companyName: parseCompanyName(issue.title, issue.body),
    author: { handle: issue.user?.login }, createdAt: issue.created_at, updatedAt: issue.updated_at,
  }, { now, verifier });
}

export async function processRepository({ repository, githubClient }) {
  const { now = new Date(), snapshotRoot, verifier } = githubClient;
  const prior = await previousRecords(snapshotRoot, repository);
  const excluded = new Set((repository.excludedIssues ?? []).map(item => item.number));
  const active = [...prior].filter(([number, item]) =>
    !excluded.has(number) && item.issueState === "open" && !expired(item, now));
  const records = [];
  let issues = [];
  let sourceHold;
  try {
    issues = await githubClient.fetchRecentIssues(repository.repository, active.map(([number]) => number));
  } catch (error) {
    if (!(error instanceof SourceHold)) throw error;
    sourceHold = error.message;
  }

  for (const issue of issues) {
    if (excluded.has(issue.number)) continue;
    // Never import a backlog of closed submissions that were not in our index.
    if (snapshotRoot && issue.state === "closed" && !prior.has(issue.number)) continue;
    const admitted = issue.state === "closed" ? issue : admitIssue(issue, repository);
    if (!admitted) continue;
    const decision = await checkIssue(admitted, repository.repository, now, verifier);
    records.push(mapIssueToOpportunity({ ...admitted, ...decision }, repository));
    prior.delete(issue.number);
  }

  // An absent issue is not evidence of closure. Never copy text from the previous version.
  for (const [number, item] of prior) {
    if (excluded.has(number)) continue;
    const holdReason = sourceHold ?? (expired(item, now) ? "expired" : "unavailable");
    records.push(toFactualOpportunity({ ...item, publicationHold: true, holdReason }));
  }
  const items = sortOpportunitiesByDate(records);
  const openIssues = items.filter(item => item.issueState === "open").length;
  return {
    repository: repository.repository,
    country: repository.country,
    countryCode: repository.countryCode,
    region: repository.region,
    items,
    issues: items.length,
    openIssues,
    closedIssues: items.length - openIssues,
  };
}
