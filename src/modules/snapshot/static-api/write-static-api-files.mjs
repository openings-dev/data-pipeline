import { readFile } from "node:fs/promises";
import { writeJsonIfChanged } from "../../storage/write-json-if-changed.mjs";
import { staticApiManifestPath } from "./paths.mjs";

async function writeManifest(manifest, changedFiles, options) {
  if (await writeJsonIfChanged(manifest.filePath, manifest.payload, options)) {
    changedFiles.push(manifest.relativePath);
    return manifest.payload.generatedAt;
  }
  // A no-op keeps the published generation, including when repairing a stale page.
  const published = JSON.parse(await readFile(manifest.filePath, "utf8"));
  return published.generatedAt;
}

export async function writeStaticApiFiles(files, changedFiles, options) {
  const manifest = files.find(file => file.relativePath === staticApiManifestPath());
  const pages = new Set(manifest?.payload.pages.map(page => page.file));
  const generatedAt = manifest && await writeManifest(manifest, changedFiles, options);

  for (const file of files) {
    if (file === manifest) continue;
    // Mobile rejects the entire catalog if even one page has a different generation.
    // Unrelated artifacts can still keep their own timestamps when unchanged.
    const isPage = pages.has(file.relativePath);
    const changed = await writeJsonIfChanged(
      file.filePath,
      isPage ? { ...file.payload, generatedAt } : file.payload,
      isPage ? { maxLines: options.maxLines } : options,
    );
    if (changed) changedFiles.push(file.relativePath);
  }
}
