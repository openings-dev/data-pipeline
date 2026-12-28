import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

import { writeSegmentedSnapshot } from "../src/modules/snapshot/write-segmented-snapshot.mjs";
import { staticApiManifestPath, staticApiPagePath, toFile } from "../src/modules/snapshot/static-api/paths.mjs";
import { writeJsonIfChanged } from "../src/modules/storage/write-json-if-changed.mjs";

async function withTempDir(callback) {
  const directory = await mkdtemp(join(tmpdir(), "openings-data-pipeline-"));

  try {
    return await callback(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function writeJson(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

test("writeJsonIfChanged does not rewrite when only ignored fields changed", async () => {
  await withTempDir(async (directory) => {
    const filePath = join(directory, "snapshot.json");
    const currentContent = `${JSON.stringify({
      generatedAt: "2026-04-29T10:49:31.510Z",
      dataHash: "same",
      items: [{ id: "job-1" }],
    }, null, 2)}\n`;
    await writeFile(filePath, currentContent, "utf8");

    const changed = await writeJsonIfChanged(
      filePath,
      {
        generatedAt: "2026-04-29T13:29:01.811Z",
        dataHash: "same",
        items: [{ id: "job-1" }],
      },
      { ignoredComparisonFields: ["generatedAt"] },
    );

    assert.equal(changed, false);
    assert.equal(await readFile(filePath, "utf8"), currentContent);
  });
});

test("writeJsonIfChanged rewrites when non-ignored fields changed", async () => {
  await withTempDir(async (directory) => {
    const filePath = join(directory, "snapshot.json");
    await writeJson(filePath, {
      generatedAt: "2026-04-29T10:49:31.510Z",
      dataHash: "old",
      items: [{ id: "job-1" }],
    });

    const nextValue = {
      generatedAt: "2026-04-29T13:29:01.811Z",
      dataHash: "new",
      items: [{ id: "job-1" }],
    };

    const changed = await writeJsonIfChanged(
      filePath,
      nextValue,
      { ignoredComparisonFields: ["generatedAt"] },
    );

    assert.equal(changed, true);
    assert.equal(await readFile(filePath, "utf8"), `${JSON.stringify(nextValue, null, 2)}\n`);
  });
});

test("writeSegmentedSnapshot ignores generatedAt-only snapshot changes", async () => {
  await withTempDir(async (snapshotRootDir) => {
    const repositoryRelativePath = "countries/br/repositories/example-jobs.json";
    const countryIndexRelativePath = "countries/br/index.json";
    const globalIndexPath = join(snapshotRootDir, "index.json");
    const countryIndexPath = join(snapshotRootDir, countryIndexRelativePath);
    const repositoryPath = join(snapshotRootDir, repositoryRelativePath);

    const oldGeneratedAt = "2026-04-29T10:49:31.510Z";
    const newGeneratedAt = "2026-04-29T13:29:01.811Z";

    const repositoryPayload = {
      generatedAt: oldGeneratedAt,
      country: "Brazil",
      countryCode: "BR",
      region: "Americas",
      repository: "example/jobs",
      totals: { opportunities: 1, openIssues: 1, closedIssues: 0 },
      dataHash: "repo-hash",
      items: [{ id: "job-1" }],
    };
    const countryIndexPayload = {
      generatedAt: oldGeneratedAt,
      country: "Brazil",
      countryCode: "BR",
      region: "Americas",
      totals: { opportunities: 1, repositories: 1, openIssues: 1, closedIssues: 0 },
      failedRepositories: [],
      byRepository: [{
        repository: "example/jobs",
        issues: 1,
        openIssues: 1,
        closedIssues: 0,
        file: repositoryRelativePath,
        hash: "repo-hash",
      }],
    };
    const globalIndexPayload = {
      generatedAt: oldGeneratedAt,
      schemaVersion: 2,
      dataHash: "global-hash",
      catalogGeneratedAt: "2026-04-24",
      request: {},
      repositoriesRequested: 1,
      repositoriesScanned: 1,
      totals: {
        opportunities: 1,
        uniqueRepositories: 1,
        uniqueCountries: 1,
        uniqueRegions: 1,
        failedRepositories: 0,
      },
      failedRepositories: [],
      staticApi: { manifestFile: "api/manifest.json", files: [] },
      countries: [{
        country: "Brazil",
        countryCode: "BR",
        region: "Americas",
        opportunities: 1,
        repositories: 1,
        openIssues: 1,
        closedIssues: 0,
        indexFile: countryIndexRelativePath,
      }],
    };

    await writeJson(repositoryPath, repositoryPayload);
    await writeJson(countryIndexPath, countryIndexPayload);
    await writeJson(globalIndexPath, globalIndexPayload);

    const result = await writeSegmentedSnapshot({
      snapshotRootDir,
      globalIndex: {
        relativePath: "index.json",
        filePath: globalIndexPath,
        payload: { ...globalIndexPayload, generatedAt: newGeneratedAt },
      },
      countrySnapshots: [{
        index: {
          relativePath: countryIndexRelativePath,
          filePath: countryIndexPath,
          payload: { ...countryIndexPayload, generatedAt: newGeneratedAt },
        },
        repositoryShards: [{
          relativePath: repositoryRelativePath,
          filePath: repositoryPath,
          payload: { ...repositoryPayload, generatedAt: newGeneratedAt },
        }],
      }],
    });

    const globalIndexContent = await readFile(globalIndexPath, "utf8");
    const countryIndexContent = await readFile(countryIndexPath, "utf8");
    const repositoryContent = await readFile(repositoryPath, "utf8");

    assert.deepEqual(result, { updated: false, changedFiles: [] });
    assert.equal(globalIndexContent, `${JSON.stringify(globalIndexPayload, null, 2)}\n`);
    assert.equal(countryIndexContent, `${JSON.stringify(countryIndexPayload, null, 2)}\n`);
    assert.equal(repositoryContent, `${JSON.stringify(repositoryPayload, null, 2)}\n`);
  });
});

test("mobile pages share the published manifest clock even when only one listing changes", async () => {
  await withTempDir(async (root) => {
    const first = "2026-12-28T00:27:59.405Z";
    const second = "2026-12-28T10:40:46.318Z";
    const third = "2026-12-28T12:00:00.000Z";
    const read = async path => JSON.parse(await readFile(join(root, path), "utf8"));
    const publish = (generatedAt, title) => {
      const pages = [1, 2, 3].map(page => ({ page, file: staticApiPagePath(page), count: 1 }));
      const staticApiFiles = [
        ...pages.map(({ page, file }) => toFile(root, file, {
          generatedAt, page, items: [{ id: page, title: page === 1 ? title : "unchanged" }],
        })),
        toFile(root, "api/communities.json", { generatedAt, items: [] }),
        toFile(root, staticApiManifestPath(), { generatedAt, dataHash: title, pages }),
      ];
      return writeSegmentedSnapshot({
        snapshotRootDir: root, countrySnapshots: [], staticApiFiles,
        globalIndex: toFile(root, "index.json", {
          generatedAt, countries: [], staticApi: { files: staticApiFiles.map(f => f.relativePath) },
        }),
      });
    };

    await publish(first, "original");
    const { changedFiles } = await publish(second, "updated");
    const manifest = await read(staticApiManifestPath());
    assert.equal(manifest.generatedAt, second);
    for (const { file } of manifest.pages) {
      assert.equal((await read(file)).generatedAt, manifest.generatedAt);
      assert.ok(changedFiles.includes(file));
    }
    assert.equal((await read("api/communities.json")).generatedAt, first);
    assert.deepEqual(await publish(third, "updated"), { updated: false, changedFiles: [] });

    // Repair an existing mixed generation without inventing a new manifest.
    const last = staticApiPagePath(3);
    const current = await read(last);
    await writeJson(join(root, last), { ...current, generatedAt: first });
    await publish(third, "updated");
    assert.deepEqual(await read(last), current);
    assert.deepEqual(await read(staticApiManifestPath()), manifest);
  });
});

test("writeSegmentedSnapshot removes retired author artifacts", async () => {
  await withTempDir(async (snapshotRootDir) => {
    const retiredRelativePath = "api/authors/retired.json";
    const retiredPath = join(snapshotRootDir, retiredRelativePath);
    const globalIndexPath = join(snapshotRootDir, "index.json");
    await writeJson(retiredPath, { schemaVersion: 1, author: { handle: "retired" } });
    await writeJson(globalIndexPath, {
      schemaVersion: 2,
      countries: [],
      staticApi: { manifestFile: "api/manifest.json", files: [retiredRelativePath] },
    });

    const nextGlobalIndex = {
      schemaVersion: 2,
      countries: [],
      staticApi: { manifestFile: "api/manifest.json", files: [] },
    };
    const result = await writeSegmentedSnapshot({
      snapshotRootDir,
      globalIndex: {
        relativePath: "index.json",
        filePath: globalIndexPath,
        payload: nextGlobalIndex,
      },
      countrySnapshots: [],
      staticApiFiles: [],
    });

    assert.equal(result.changedFiles.includes(retiredRelativePath), true);
    await assert.rejects(readFile(retiredPath, "utf8"), { code: "ENOENT" });
  });
});

test("oversized snapshot shards switch to compact JSON while preserving all records", async () => {
  await withTempDir(async snapshotRootDir => {
    const relativePath = "countries/br/repositories/example-jobs.json";
    const filePath = join(snapshotRootDir, relativePath);
    const payload = { generatedAt: "2026-12-16T12:00:00Z",
      items: Array.from({ length: 1500 }, (_, id) => ({ id, status: "open" })) };
    const snapshot = {
      snapshotRootDir,
      globalIndex: { relativePath: "index.json", filePath: join(snapshotRootDir, "index.json"),
        payload: { countries: [], staticApi: { files: [] } } },
      countrySnapshots: [{
        index: { relativePath: "countries/br/index.json", filePath: join(snapshotRootDir, "countries/br/index.json"),
          payload: { byRepository: [{ file: relativePath }] } },
        repositoryShards: [{ relativePath, filePath, payload }],
      }],
    };
    await writeJson(filePath, payload);
    assert.ok((await readFile(filePath, "utf8")).split("\n").length > 4000);
    await writeSegmentedSnapshot(snapshot);
    const compact = await readFile(filePath, "utf8");
    assert.equal(compact.split("\n").length, 2);
    assert.deepEqual(JSON.parse(compact), payload);
    payload.generatedAt = "2026-12-16T15:00:00Z";
    assert.equal((await writeSegmentedSnapshot(snapshot)).updated, false);
    assert.equal(await readFile(filePath, "utf8"), compact);
  });
});
