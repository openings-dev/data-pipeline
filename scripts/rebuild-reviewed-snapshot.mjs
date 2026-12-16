import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { readRepositoryCatalog } from '../src/modules/catalog/catalog-repository.mjs';
import { prepareSegmentedSnapshot } from '../src/modules/snapshot/prepare-segmented-snapshot.mjs';
import { writeSegmentedSnapshot } from '../src/modules/snapshot/write-segmented-snapshot.mjs';
import { loadPublishingState, updatePublishingOutbox } from '../src/modules/publishing/prepare-outbox.mjs';
import { assessListing, expired } from '../src/modules/opportunities/listing-policy.mjs';
import { toFactualOpportunity } from '../src/modules/opportunities/factual-opportunity.mjs';
// Reprocess existing source shards without fetching or publishing externally.
const root = resolve('snapshots/opportunities');
const read = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const catalog = await readRepositoryCatalog(resolve('src/modules/catalog/repositories.json'));
const allowed = new Set(catalog.repositories.map(source => source.repository));
const index = await read('index.json');
const countries = [];
const state = await loadPublishingState({ rootDir: process.cwd(), snapshotRootDir: root });
const now = new Date();
const previousStatusHistory = await read("api/status-history.json");
const reasons = new Map();
for (const entry of index.countries) {
  const country = await read(entry.indexFile);
  const repositories = [];
  for (const source of country.byRepository) {
    if (!allowed.has(source.repository)) continue;
    const shard = await read(source.file);
    const rule = catalog.repositories.find(rule => rule.repository === source.repository);
    const exclusions = new Set((rule.excludedIssues ?? []).map(entry => source.repository + '#' + entry.number));
    const items = [];
    for (const item of shard.items) {
      if (exclusions.has(item.sourceId)) continue;
      // A factual cache cannot prove an older, unresolved link now works.
      const assessment = item.publicationHold || (item.factualVersion === 1 && !expired(item, now))
        ? {} : await assessListing(item, { now });
      const clean = toFactualOpportunity({ ...item, ...assessment });
      if (clean.publicationHold) reasons.set(clean.holdReason, (reasons.get(clean.holdReason) ?? 0) + 1);
      items.push(clean);
    }
    repositories.push({ repository: source.repository, items,
      issues: items.length, openIssues: items.filter(item => item.issueState === 'open').length,
      closedIssues: items.filter(item => item.issueState === 'closed').length });
  }
  if (repositories.length) countries.push({ ...country, repositories,
    failedRepositories: (country.failedRepositories ?? []).filter(source => allowed.has(source.repository)) });
}
const snapshot = prepareSegmentedSnapshot({ snapshotRootDir: root,
  startedAt: previousStatusHistory.runs.find(run => run.completedAt === index.generatedAt)?.startedAt,
  generatedAt: index.generatedAt, catalogGeneratedAt: catalog.generatedAt,
  request: { ...index.request, contentRightsPolicy: catalog.contentRightsPolicy },
  repositoriesRequested: allowed.size,
  repositoriesScanned: countries.reduce((total, country) => total + country.repositories.length, 0),
  failedRepositories: (index.failedRepositories ?? []).filter(source => allowed.has(source.repository)),
  countries, catalogRepositories: catalog.repositories,
  previousStatus: await read('api/status.json'), previousStatusHistory });
const result = await writeSegmentedSnapshot(snapshot);
const outbox = await updatePublishingOutbox(state, snapshot);
const visible = snapshot.staticApiFiles.find(file => file.relativePath === 'api/visibility.json').payload;
console.log({ sources: allowed.size, jobs: Object.keys(visible.active).length,
  held: Object.fromEntries(reasons), changedFiles: result.changedFiles.length, ...outbox });
