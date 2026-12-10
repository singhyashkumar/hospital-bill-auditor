# Benchmark-data ingestion pipeline

The benchmark database is the product's core evidence layer. Do not bulk-import a schedule and assume row labels, units, tiers and applicability are consistent.

## Target row schema

Each benchmark item should have:

- stable service code and exact source label;
- display label, service category and reviewed aliases;
- rate values with currency, billing unit, quantity basis, city tier, provider accreditation/type and ward applicability;
- issuing authority, document title/number, source URL, source page/table/sheet and extraction date;
- issue date, effective start and end dates, and any superseded/corrigendum relationship;
- package inclusion/exclusion notes and cross-references;
- reviewer, review status and change history.

## Ingestion steps

1. Download the original public source and preserve an immutable copy with a checksum.
2. Extract tables to a staging file; retain original page and row context.
3. Normalise labels and units without replacing the source wording.
4. Resolve duplicate codes, inconsistent units, blank rates and variant spellings.
5. Create candidate aliases using OCR/text similarity; do not auto-approve aliases from similarity alone.
6. Validate each rate against the source page image and a second review pass.
7. Run completeness, uniqueness, range and cross-tier checks. Missing values remain missing.
8. Link effective dates and supersession relationships. Never apply a newer schedule to earlier treatment dates by default.
9. Publish a versioned dataset with a change log and automated tests.

## Matching rules

- Exact code or curated alias is preferred.
- Fuzzy matching must expose its match score and matched source label.
- Weak/ambiguous matches are presented as possible matches and require user confirmation.
- Do not merge services merely because their names share common words.
- Maintain original bill text alongside normalised text and selected match.

## Release gates

A dataset release requires source traceability, human verification of every imported row, tests for missing/duplicate/invalid values, and review of applicability conditions. If there is no suitable source, return “No reference found”; do not infer a rate.