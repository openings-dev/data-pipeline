import { resolve } from "node:path";
import { RateLimitError } from "../../shared/errors/rate-limit-error.mjs";
import { reviewedLicense } from "../catalog/source-rights.mjs";
import { activeWindowMs } from "../opportunities/listing-policy.mjs";
import { createApplicationVerifier } from "../opportunities/verify-application.mjs";
import { createJsonBudget } from "./json-budget.mjs";

export class SourceHold extends Error {}
export class IncompleteScan extends Error {}

function validIssue(issue) {
  return Number.isSafeInteger(issue?.number) && issue.number > 0 && ["open", "closed"].includes(issue.state);
}

export function createGitHubClient({
  token, maxIssuesPerRepository = 100, logger, fetcher = fetch, now = new Date(),
  snapshotRoot = resolve("snapshots/opportunities"), verifier = createApplicationVerifier(),
}) {
  const since = new Date(now.getTime() - activeWindowMs).toISOString();
  const perPage = Math.min(Math.max(maxIssuesPerRepository, 1), 100);
  let budget = token ? 650 : 50;
  const readJson = createJsonBudget(64 * 1024 * 1024);
  async function get(repository, path = "") {
    if (budget-- <= 0) throw new IncompleteScan("GitHub request budget reached.");
    const response = await fetcher(new URL("https://api.github.com/repos/" + repository + path), {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "openings-data-pipeline-bot",
        ...(token ? { Authorization: "Bearer " + token } : {}) },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000),
    });
    if ([429, 403].includes(response.status) ||
        (response.headers.has("x-ratelimit-remaining") && Number(response.headers.get("x-ratelimit-remaining")) < 5)) {
      throw RateLimitError.fromResponse(response);
    }
    if ([404, 410, 451].includes(response.status)) return null;
    if (!response.ok) throw new IncompleteScan("GitHub provider unavailable.");
    return { data: await readJson(response), next: /rel="next"/u.test(response.headers.get("link") ?? "") };
  }

  return { now, snapshotRoot, verifier,
    async fetchRecentIssues(repository, missing = []) {
      const evidence = reviewedLicense(repository);
      if (!evidence) throw new SourceHold("policy");
      try {
        const repo = (await get(repository))?.data;
        if (!repo || repo.private !== false || repo.archived || repo.disabled ||
            repo.full_name?.toLowerCase() !== repository.toLowerCase()) throw new SourceHold("unavailable");
        const license = (await get(repository, "/contents/" + evidence.file))?.data;
        if (license?.sha !== evidence.sha) throw new SourceHold("policy");
        const issues = new Map();
        for (let page = 1; ; page++) {
          const query = new URLSearchParams({ state: "all", sort: "updated", direction: "asc", since,
            per_page: String(perPage), page: String(page) });
          const response = await get(repository, "/issues?" + query);
          if (!response && page === 1) throw new SourceHold("unavailable");
          if (!Array.isArray(response?.data) || !response.data.every(validIssue)) {
            throw new IncompleteScan("Invalid GitHub issue page.");
          }
          for (const issue of response.data) if (!issue.pull_request) issues.set(issue.number, issue);
          if (!response.next) break;
        }
        // Existing active ids missing from a moving page boundary need a direct confirmation.
        for (const number of missing) {
          if (issues.has(number)) continue;
          const result = await get(repository, "/issues/" + number);
          if (!result) continue;
          if (!validIssue(result.data) || result.data.number !== number || result.data.pull_request) {
            throw new IncompleteScan("Invalid issue lookup.");
          }
          issues.set(number, result.data);
        }
        logger.info("github-fetch-ok", { repository, fetched: issues.size });
        return [...issues.values()];
      } catch (error) {
        if (error instanceof SourceHold) logger.warn("source-on-hold", { repository, reason: error.message });
        if (error instanceof RateLimitError || error instanceof SourceHold || error instanceof IncompleteScan) throw error;
        throw new IncompleteScan("Incomplete GitHub scan.");
      }
    },
  };
}
