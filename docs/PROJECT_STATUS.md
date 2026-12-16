# Project status — 17 December 2026

## Built in the current MVP

- Responsive, image-led landing page and bill-review workspace, with custom SVG illustrations.
- Browser-only digital PDF extraction and scanned-PDF/image OCR fallback.
- Editable OCR text and manual bill line items.
- Conservative line parser for common quantity/rate/total and amount-only rows.
- Fuzzy item matching with curated aliases and visible uncertainty bands.
- 129 selected CGHS Tier I/Tier III consultation and laboratory rows with source dates and page references.
- CGHS context gates for beneficiary eligibility, empanelment, treatment date, city tier and provider category.
- Possible repeated-description and selected CBC-component-overlap prompts.
- Patient-facing findings, questions-to-ask sheet, editable clarification letter, printable report and CSV export.
- CSV formula-injection protection for text values exported from bill descriptions.
- Privacy, source, disclaimer, data dictionary, benchmark pipeline and project status documentation.
- TypeScript application source for the browser workflow, parser, audit engine and benchmark data.
- Shared domain types for bill rows, matching, benchmark entries, audit flags and reports.
- GitHub Actions workflows for TypeScript type-checking, tests, production build and GitHub Pages deployment.
- Production output is compiled into `dist/`; the existing HTML, CSS and image assets are staged without visual redesign.

## Intentionally not claimed as finished

1. Complete national benchmark database: only 129 selected CGHS rows are loaded. The app does not yet include full CGHS tables, Tier II values, most investigations, procedures, inpatient packages, surgery, devices/consumables, medicines, state schemes or hospital tariffs.
2. AB-PMJAY/Ayushman Bharat: not implemented. A state-/authority-specific package source and applicable HBP version must be normalised before comparison. CGHS is never used as a substitute.
3. Full data verification: the seeded source rows have page provenance, but all rows need a separate human transcription review and ongoing corrigendum checks before high-stakes comparisons.
4. Clinical/billing/legal sign-off: package inclusions, possible duplicates, patient-rights wording and dispute letters need qualified review. A bill alone cannot establish clinical necessity or actual service delivery.
5. OCR validation against a representative corpus: browser OCR is implemented, but the project still needs tests against permissioned, redacted, multilingual and low-quality sample invoices, including tables, GST, discounts, subtotals, negative adjustments and multi-page bills.
6. Production assurance: conduct browser compatibility, mobile, keyboard/screen-reader accessibility, privacy threat-model, dependency/CSP and security review before presenting the tool as suitable for sensitive real-world reliance.
7. GitHub Pages setting: the deployment workflow exists. The repository must have Pages configured to use GitHub Actions in Settings → Pages. Confirm the deployment run and live URL after the initial deployment.

## Release position

Keep the initial product free, without accounts, payments, advertising, analytics or cloud bill storage. Keep all bill processing in the browser. Do not use language such as “proven overcharge”, “illegal charge” or “guaranteed refund”. The report should say “possible issue”, “reference difference”, “no reference found” or “ask the billing desk to confirm”.

## Verification log

- Audit-engine and parser regression tests run from TypeScript test sources through `tsx`.
- TypeScript type-check and production build run in GitHub Actions before deployment.
- GitHub Pages deployment publishes the generated `dist/` folder. The repository Pages setting should remain configured for GitHub Actions.
- The TypeScript migration is intended to preserve the existing visual design and behavior; verify the live site after deployment.

## Search visibility and public content — 17 December 2026

- Unified the public-facing brand as CheckMyBill.
- Added a search-focused homepage title, meta description, canonical URL, absolute Open Graph and Twitter image URLs, and WebApplication structured data.
- Added a vertical four-image preview of the bill-reading and review workflow above the upload workspace.
- Added original patient guides for itemised bills, hospital bill checking and the limits of selected CGHS reference data.
- Added HTML About, Contact, Privacy, Disclaimer and Data Sources pages, plus robots.txt and sitemap.xml.
- Kept the selected CGHS coverage and private/self-pay limitations visible. No AB-PMJAY support, universal rate coverage, legal verdict or guaranteed savings claims were added.
