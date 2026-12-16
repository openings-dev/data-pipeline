import { applicationHashForUrl } from "./application-links.mjs";

const closedPhrase = /^(?:vagas? (?:encerradas?|fechadas?|preenchidas?|expiradas?)|(?:inscricoes|candidaturas) encerradas|(?:job|position|vacancy) (?:closed|filled|expired)|applications closed|(?:we are )?no longer accepting applications)$/u;
const closedTag = /^(?:encerrad[ao]|fechad[ao]|preenchida|closed|filled|expired)$/u;
const normalize = text => String(text ?? "").normalize("NFKD").replace(/\p{M}/gu, "")
  .toLowerCase().replace(/[*_#]/gu, "").replace(/\s+/gu, " ").trim().replace(/[.!]+$/u, "");
const marker = value => closedTag.test(value) || closedPhrase.test(value);

// Labels and standalone status lines can justify a temporary hold, never issue closure.
export function announcesClosure({ title, description, labels }) {
  const heading = normalize(title);
  if (closedPhrase.test(heading) || heading.split(/\s+[-–—|]\s+/u).some(part => closedPhrase.test(part))) return true;
  for (const match of heading.matchAll(/\[([^\]\n]{1,60})\]|\(([^)\n]{1,60})\)/gu)) {
    if (marker((match[1] ?? match[2]).trim())) return true;
  }
  for (const label of Array.isArray(labels) ? labels : []) {
    if (marker(normalize(typeof label === "string" ? label : label?.name))) return true;
  }
  return String(description ?? "").split(/\r?\n/u).some(line => {
    if (line.length > 120) return false;
    const value = normalize(line);
    return closedPhrase.test(value) || (value.startsWith("status:") && marker(value.slice(7).trim()));
  });
}

const jobParameter = /^(?:gh_jid|job|jobid|job_id|position|positionid|requisition|vacancy)$/iu;
const closedDestination = /^(?:job-not-found|job-closed|job-expired|position-closed|vaga-encerrada|vaga-expirada|vaga-indisponivel|vaga-nao-encontrada)$/u;
const unsafe = /(?:token|password|reset|unsubscribe|logout|confirm|secret|login|sign[-_]?in|oauth|authorize|senha)/iu;

// Called only for supported HTTPS hosts. Inspect the path locally, then strip
// all query parameters except a single simple vacancy identifier before HEAD.
export function destinationHold(url, redirected) {
  if (url.protocol !== "https:") return "ambiguous";
  const path = decodeURIComponent(url.pathname).normalize("NFKC").toLowerCase();
  if (unsafe.test(path) || /[%?#\\@\p{C}]/u.test(path) || /%2f/iu.test(url.pathname)) return "ambiguous";
  const segments = path.split("/").filter(Boolean);
  const last = segments.at(-1)?.replaceAll("_", "-");
  if (closedDestination.test(last) ||
      (segments.length > 2 && /^(?:closed|expired|unavailable|encerrada|expirada)$/u.test(last))) return "unavailable";

  let hasId = false;
  for (const [key, value] of [...url.searchParams]) {
    if (/^(?:job_status|position_status)$/iu.test(key) && /^(?:closed|expired|filled|unavailable)$/iu.test(value)) {
      return "unavailable";
    }
    if (!jobParameter.test(key)) url.searchParams.delete(key);
    else if (hasId || !/^[\w-]{1,80}$/u.test(value)) return "ambiguous";
    else hasId = true;
  }
  if (redirected && !applicationHashForUrl(url)) return "ambiguous";
}
