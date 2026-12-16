/**
 * @param {string | null | undefined} text
 */
export function normalizeText(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}
