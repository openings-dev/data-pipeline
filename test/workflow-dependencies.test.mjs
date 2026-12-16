import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const WORKFLOWS = [
  ".github/workflows/validate.yml",
  ".github/workflows/update-opportunities.yml",
  ".github/workflows/discover-communities.yml",
];

test("Node.js workflows install locked dependencies before running project scripts", async () => {
  for (const workflowPath of WORKFLOWS) {
    const workflow = await readFile(workflowPath, "utf8");
    const installIndex = workflow.indexOf("run: npm ci");
    const firstProjectCommandIndex = Math.min(
      ...[workflow.indexOf("run: npm run"), workflow.indexOf("run: node scripts/")].filter(
        (index) => index >= 0,
      ),
    );

    assert.notEqual(installIndex, -1, `${workflowPath} must run npm ci`);
    assert.ok(
      installIndex < firstProjectCommandIndex,
      `${workflowPath} must install dependencies before project commands`,
    );
  }
});

test("all jobs run with bounded time on standard Linux runners", async () => {
  const { readdir } = await import("node:fs/promises");
  for (const file of await readdir(".github/workflows")) {
    if (!/\.ya?ml$/u.test(file)) continue;
    const workflow = await readFile(".github/workflows/" + file, "utf8");
    const runners = [...workflow.matchAll(/^    runs-on: (.+)$/gmu)];
    const timeouts = [...workflow.matchAll(/^    timeout-minutes: (\d+)$/gmu)];
    assert.ok(runners.length > 0 && runners.every(([, runner]) => runner === "ubuntu-latest"), file);
    assert.equal(timeouts.length, runners.length, file);
    assert.ok(timeouts.every(([, minutes]) => Number(minutes) > 0 && Number(minutes) <= 45), file);
    assert.doesNotMatch(workflow, /^\s+matrix:/mu, file);
  }
});

test("optional discovery limits the report size, upload scope and storage lifetime", async () => {
  const discovery = await readFile(".github/workflows/discover-communities.yml", "utf8");
  assert.match(discovery, /github\.event\.repository\.private == false/u);
  assert.match(discovery, /report_size <= 1048576[\s\S]*if: steps\.report\.outputs\.artifact == 'true'/u);
  assert.match(discovery, /summary_size <= 60000[\s\S]*if: steps\.report\.outputs\.share == 'true'/u);
  assert.match(discovery, /retention-days: 1\n/u);
  assert.match(discovery, /community-discovery\/report\.json\n.*community-discovery\/report\.md/u);
});

test("the public index and monthly report must be validated before publishing", async () => {
  const read = name => readFile(".github/workflows/" + name + ".yml", "utf8");
  assert.match(await read("validate"), /contents: read[\s\S]*run: npm run audit:index/u);
  assert.match(await read("update-opportunities"), /run: npm run audit:index[\s\S]*run: npm run publish:production/u);
  assert.match(await read("publish-monthly-report"),
    /run: npm run report:monthly[\s\S]*node --test test\/monthly-report\.test\.mjs[\s\S]*git commit/u);
});
