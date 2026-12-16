# Contributing to data-pipeline

Thanks for contributing to the `openings.dev` data layer.

## Scope

This repository owns:

- source repository catalog entries;
- GitHub issue ingestion and normalization;
- segmented opportunity snapshots;
- static API files consumed by the front-end;
- validation and build scripts for the data pipeline.

Front-end UI work belongs in `openings-dev/web`.

## Data Contract Rules

- Keep `snapshots/opportunities/**` segmented.
- Do not reintroduce `snapshots/opportunities.json`.
- Keep generated API files under `snapshots/opportunities/api/**`.
- Keep source repositories in `src/modules/catalog/repositories.json`.
- Preserve every source's issue URL, contributor attribution and `contentLicenses` when merging duplicate listings. Add full notices to published descriptions after deduplication so the original text, search index and excerpts stay unchanged.
- Do not commit secrets or private source data.
- Do not add mock datasets as substitutes for the generated snapshots.

The front-end consumes this repository only through raw GitHub URLs. Do not require the front-end to import local JSON files.

## Local Workflow

Requirements:

- Node.js `>=20.0.0`
- npm

```bash
npm install
cp .env.example .env
npm run validate
```

`OPENINGS_GITHUB_TOKEN` is optional but recommended for local snapshot builds.

Build snapshots:

```bash
npm run build:snapshot
```

## Adding a Source Repository

First complete a documented reuse review in `src/modules/catalog/source-rights.json`: inspect actual license and README scope, any content exclusions, contribution terms and notice chronology. Preserve the full verified license text and exact evidence URLs/hashes. Do not use the GitHub license label, public visibility or an Openings README mention as sufficient evidence. A broader license/permission basis requires an explicit policy review; the current register is the conservative MIT shortlist. New discovery approvals without this evidence are rejected.

Update `src/modules/catalog/repositories.json` with:

- `repository`: `owner/name`
- `url`: GitHub repository URL
- `country`: human-readable country name
- `countryCode`: uppercase country code or `GLOBAL`
- `region`: human-readable region

Every new source must have at least one currently open GitHub Issue that is clearly a public job. Record that Issue URL during review. Pull Requests, Discussions, repository README lists, and contribution tasks are not qualifying evidence.

Mixed job-list repositories need an explicit `issuePolicy` in their catalog entry. Review their issue forms before selecting a policy:

- `structured-submissions` requires filled company, role and HTTP(S) application-link fields in the submitted form.
- `linked-submissions` also accepts a role-titled issue whose entire body is a direct job link, as used by the reviewed Jobright sources.
- `company-careers` accepts the reviewed open-source employer form with company, career URL and repository description.

These policies reject discussion/edit/maintenance labels within those sources. Ordinary community boards without a policy retain their existing admission behavior. Generic form titles are replaced only with the explicitly submitted role and company; the original issue title is retained as `sourceTitle`. Do not apply discovery's keyword scorer globally to ingestion: legitimate support and label-free jobs must survive.

For an individually reviewed non-vacancy in an otherwise valid board, use `excludedIssues: [{ number, reason, evidenceUrl }]` on that repository. The evidence URL must point to that exact source issue. This prevents its re-ingestion without suppressing future jobs or matching words globally; remove the exclusion if a later review establishes that the issue is a vacancy.

Use `Global` only when the source genuinely publishes jobs without a country scope. It is not a fallback for an unknown or unreviewed location; unresolved location stays in the discovery inbox until a maintainer can classify it.

### Reviewing discovery candidates

Run `npm run discover:communities` and inspect `.artifacts/community-discovery/report.json`. If the report is `partial`, resolve the failed requests and rerun discovery. Reviews require a complete report.

Check each issue in the report before recording your decisions in `.artifacts/community-discovery/reviews.json`. Use the exact evidence URL from the report. Low-confidence approvals require `confirmEvidence` to be true.

```json
{
  "decisions": [
    {
      "repository": "owner/jobs",
      "decision": "approved",
      "reason": "The open issue describes a public job in India.",
      "country": "India",
      "countryCode": "IN",
      "region": "Asia",
      "locale": "en-IN",
      "scope": "national",
      "evidenceUrl": "https://github.com/owner/jobs/issues/123",
      "confirmEvidence": true
    }
  ]
}
```

Preview the changes before adding `--apply` to update the catalog and decision registry.

```bash
npm run review:communities -- --report .artifacts/community-discovery/report.json --reviews .artifacts/community-discovery/reviews.json
```

Inspect the diff, validate the catalog and rebuild the snapshot separately.

```bash
npm run validate
npm run build:snapshot
```

Commit catalog changes together with any generated snapshot changes when the dataset changes.

## Retiring a source

Remove the catalog entry and record the evidence in `src/modules/discovery/discovery-decisions.json` so discovery skips the source. Run `npm run rebuild:reviewed-snapshot` to filter existing source files before deduplication, remove obsolete files and refresh or remove affected pending publications.

This offline rebuild updates the snapshot generation time and preserves issue timestamps. It leaves published posts and monthly reports unchanged.

## Monthly reports

Run `npm run report:monthly` to generate the [monthly report](./reports/monthly) for the snapshot month. Only the index can change after publication. If the command detects different data for an existing month, it stops. Keep the published report intact.

## Pull Requests

Keep pull requests focused on one type of change:

- catalog update;
- pipeline or normalization update;
- validation update;
- documentation update.

Before opening a pull request:

- [ ] `npm run validate` passes.
- [ ] Generated snapshots are included when data output changed.
- [ ] No secrets are committed.
- [ ] No monolithic snapshot file was added.
- [ ] Raw API file paths remain compatible with the front-end.
