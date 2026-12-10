# Project status — 10 December 2026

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
- GitHub Actions workflows for tests and GitHub Pages deployment.
- Automated audit-engine/parser tests. Current expected result: 23 passing.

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

- Audit-engine and parser tests: 23 test cases are included. The post-expansion GitHub Actions result must be checked before calling this release gate green.
- JavaScript syntax checks: run before publishing.
- GitHub Pages workflow included; repository Pages setting must be confirmed.
- TinyFish live visual check: pending deployment of the public GitHub Pages site.