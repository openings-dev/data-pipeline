import { canonicalCountry } from "./location-country.mjs";
import { displayLocation } from "./location-display.mjs";
import {
  AREA_PATTERNS, EMPLOYMENT_PATTERNS, LANGUAGE_PATTERNS, SENIORITY_PATTERNS,
  TECHNOLOGY_PATTERNS, WORK_MODEL_PATTERNS,
} from "./taxonomy-patterns.mjs";

const dimensions = {
  areas: AREA_PATTERNS, technologies: TECHNOLOGY_PATTERNS, seniority: SENIORITY_PATTERNS,
  employmentTypes: EMPLOYMENT_PATTERNS, workModels: WORK_MODEL_PATTERNS, languages: LANGUAGE_PATTERNS,
};

export function factualTaxonomy(input) {
  return Object.fromEntries(Object.entries(dimensions).map(([key, options]) => [
    key, Object.keys(options).filter(option => Array.isArray(input?.[key]) && input[key].includes(option)).sort(),
  ]));
}

const businessToken = /^(?:\p{Lu}[\p{L}&'-]{0,24}|&|do|da|de|e)$/u;
const excluded = /^(?:salary|pay|compensation|remunera[cç][aã]o|sal[aá]rio|confidencial|confidential|email|telefone|whatsapp|contato|contact|BRL|USD|EUR|reais|apply|gmail|at|com|dot|arroba)$/iu;

export function factualCompanyName(raw) {
  if (typeof raw !== "string") return undefined;
  const name = raw.normalize("NFC").trim();
  const tokens = name.split(/\s+/u);
  if (name.length < 2 || name.length > 52 || tokens.length > 4 || !/^\p{Lu}/u.test(name)) return undefined;
  if (tokens.some(token => !businessToken.test(token) || excluded.test(token))) return undefined;
  return tokens.join(" ");
}

// Free-text location details can contain street addresses or instructions.
// Omit unrecognised places instead of passing the location line through.
const cities = new Set([
  "São Paulo", "Rio de Janeiro", "Belo Horizonte", "Curitiba", "Florianópolis", "Recife", "Salvador",
  "Porto Alegre", "Brasília", "Goiânia", "Manaus", "Fortaleza", "Natal", "Vitória", "Campinas",
  "João Pessoa", "Valinhos", "Joinville", "Nova Lima", "Chapecó", "São Leopoldo", "São José dos Campos",
  "São José", "São Luís", "Londrina", "Santos", "Guarulhos", "Osasco", "Maringá", "Blumenau",
  "Lisboa", "Porto", "Braga", "Coimbra", "London", "New York", "San Francisco", "Berlin", "Paris",
]);

export function factualLocation(input) {
  const country = canonicalCountry(input?.country);
  const candidate = String(input?.city ?? "").trim().replace(/^em\s+/iu, "");
  const city = cities.has(candidate) ? candidate : undefined;
  const subdivision = city && /^[A-Z]{2}$/u.test(input?.subdivision) ? input.subdivision : undefined;
  const workModel = Object.keys(WORK_MODEL_PATTERNS).find(key => key === input?.workModel);
  const remoteScope = ["global", "country"].includes(input?.remoteScope) ? input.remoteScope : "unspecified";
  if (!country && !city && !workModel) return { confidence: "unknown" };
  const displayText = displayLocation({ city, subdivision, country, workModel, remoteScope });
  return {
    ...country, ...(city && { city }), ...(subdivision && { subdivision }),
    ...(workModel && { workModel, remoteScope }), displayText, confidence: "explicit",
  };
}
