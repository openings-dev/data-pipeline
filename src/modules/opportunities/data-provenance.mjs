import {
  labeledLocation,
  titleCity,
  titleCountryHint,
  workModelFrom,
} from "./job-location-text.mjs";

function isPresent(value) {
  return Array.isArray(value) ? value.length > 0 : Boolean(value);
}

function provenanceFor(present, declared) {
  if (!present) return "unknown";
  return declared ? "declared" : "inferred";
}

export function buildDataProvenance({
  jobLocation,
  taxonomy,
  declaredFields = new Set(),
}) {
  const declared = declaredFields instanceof Set
    ? declaredFields
    : new Set(declaredFields);
  const hasLocation = isPresent(jobLocation?.country) ||
    isPresent(jobLocation?.city) || isPresent(jobLocation?.subdivision);
  const hasWorkModel = isPresent(jobLocation?.workModel) ||
    isPresent(taxonomy?.workModels);

  return {
    location: provenanceFor(hasLocation, declared.has("location")),
    salary: "unknown", // Schema v6 clients still read this property.
    seniority: provenanceFor(
      isPresent(taxonomy?.seniority),
      declared.has("seniority"),
    ),
    workModel: provenanceFor(hasWorkModel, declared.has("workModel")),
  };
}

export function addIssueDataProvenance(
  opportunity,
  { title, body, structured = {} },
) {
  const combinedText = `${title ?? ""}\n${body ?? ""}`;
  const labeled = labeledLocation(combinedText);
  const locationDetails = structured.locationDetails ?? labeled;
  const declaredFields = new Set([
    ...(structured.country || structured.locationDetails || titleCity(title) ||
      titleCountryHint(title) || labeled ? ["location"] : []),
    ...(structured.seniority ? ["seniority"] : []),
    ...(structured.workModel || workModelFrom(title) || workModelFrom(locationDetails)
      ? ["workModel"] : []),
  ]);
  return {
    ...opportunity,
    dataProvenance: buildDataProvenance({
      jobLocation: opportunity.jobLocation,
      taxonomy: opportunity.taxonomy,
      declaredFields,
    }),
  };
}
