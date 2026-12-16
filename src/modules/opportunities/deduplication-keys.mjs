// A shared title, employer or generated summary does not identify one vacancy.
// Require a unique application destination or an exact original revision.
export function duplicateKeys(item) {
  if (item.issueState !== "open" || item.publicationHold) return [];
  if (/^[a-f0-9]{64}$/u.test(item.applicationHash)) return ["application:" + item.applicationHash];
  if (/^[a-f0-9]{64}$/u.test(item.contentHash)) return ["revision:" + item.contentHash];
  return [];
}
