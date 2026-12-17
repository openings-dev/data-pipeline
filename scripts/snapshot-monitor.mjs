import { appendFile } from "node:fs/promises";
import { loadBuildConfig } from "../src/config/env.mjs";
import { initializePipelineSentry, startSyncCheckIn, finishSyncCheckIn,
  capturePipelineException, flushPipelineSentry } from "../src/modules/observability/sentry.mjs";

const phase = process.argv[2];
const env = process.env;
const enabled = initializePipelineSentry(loadBuildConfig().observability);
if (phase === "finish" && env.RUN_STATUS !== "success") {
  console.log("::error::Snapshot delivery did not complete. Check the failed workflow step.");
}
if (!enabled) {
  console.log("::warning::Sentry unavailable. Monitoring is limited to GitHub Actions.");
} else if (phase === "start") {
  const startedAt = Date.now();
  const id = startSyncCheckIn();
  if (typeof id === "string" && /^[a-f0-9]{32}$/iu.test(id)) {
    await appendFile(env.GITHUB_OUTPUT, "check_id=" + id + "\nstarted_at=" + startedAt + "\n");
  } else console.log("::warning::Could not start the snapshot monitor.");
} else if (phase === "finish") {
  const ok = env.RUN_STATUS === "success";
  if (!ok) capturePipelineException(null, { outcome: "error" });
  const check = finishSyncCheckIn(ok ? "ok" : "error",
    { id: env.CHECK_ID, startedAt: Number(env.STARTED_AT) });
  if (!check) console.log("::warning::Could not resume the snapshot monitor.");
} else throw new Error("Unknown monitor phase");
if (enabled && !await flushPipelineSentry()) console.log("::warning::Snapshot monitor flush timed out.");
