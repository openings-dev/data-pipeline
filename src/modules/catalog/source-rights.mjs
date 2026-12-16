import { readFileSync } from 'node:fs';

const registry = JSON.parse(readFileSync(new URL('./source-rights.json', import.meta.url), 'utf8'));
const sources = new Map(registry.sources.map(source => [source.repository.toLowerCase(), source]));

export function documentedSources(repositories) {
  return repositories.flatMap(repository => {
    const evidence = sources.get(repository.repository.toLowerCase());
    if (!evidence) return [];
    if (!evidence.notice || !evidence.readmeExplicitMit || !evidence.licensePredatesAllCurrentIssues) {
      throw new Error(`Incomplete source rights review: ${repository.repository}`);
    }
    const contentLicense = {
      repository: evidence.repository, spdx: evidence.spdx,
      licenseUrl: evidence.licenseAtLastChangeUrl, readmeUrl: evidence.readmeUrl,
      reviewedAt: registry.reviewedAt, basis: registry.basis, notice: evidence.notice,
    };
    return [{ ...repository, contentLicense }];
  });
}

// Compare the exact approved licence file on the current default branch before each collection.
export function reviewedLicense(repository) {
  const evidence = sources.get(repository.toLowerCase());
  if (!evidence?.readmeExplicitMit || !evidence.licensePredatesAllCurrentIssues ||
      !/^[a-f0-9]{40}$/u.test(evidence.licenseBlobSha)) return null;
  const file = evidence.licenseUrl.split("/").at(-1);
  return /^LICENSE(?:\.md)?$/iu.test(file) ? { file, sha: evidence.licenseBlobSha } : null;
}
