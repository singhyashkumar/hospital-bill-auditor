# CheckMyBill

**Make sense of every line on your hospital bill.** CheckMyBill is a free, private-first browser tool that helps people organise an itemised hospital bill, spot entries worth asking about, compare selected entries with public reference data, and prepare questions for a hospital billing desk.

> **Important:** CheckMyBill is an independent early-stage informational tool. It is not a government service, professional medical auditor, legal adviser or reimbursement authority. It does not prove overcharging. The included benchmark data is a small CGHS subset, not a complete rate database.

## What the current version does

- Reads digital PDF text and runs browser-side OCR for scanned PDF pages and JPG, PNG or WebP images.
- Allows users to review and edit extracted text before parsing.
- Creates editable bill line items, including quantity, billed total and optional service date.
- Uses normalisation, curated aliases and fuzzy matching to find selected reference entries.
- Flags possible repeated descriptions, selected CBC-component overlap and differences from an applicable selected reference.
- Separates definite text matches from possible matches and uncovered items.
- Generates questions for a billing desk, an editable clarification letter, a printable report and a CSV export.
- Keeps the bill contents in the active browser tab. There is no bill upload API, account system, analytics or server-side patient-data storage.

## Start locally

The browser application is authored in TypeScript and compiled to the static files deployed by GitHub Pages. Install the pinned development tools, build the site and serve the generated output:

```bash
npm install
npm run build
npm run serve
```

Open <http://localhost:4173> in a modern browser. Run the automated rule tests and TypeScript checks with:

```bash
npm test
npm run typecheck
```

The first use of OCR or PDF parsing requires an internet connection to load PDF.js or Tesseract.js library code from their public CDNs. The file itself is processed in the browser and is not posted to those services.

## Benchmark data: scope and limits

The bundled data contains **129 selected CGHS consultation and laboratory rows (3 consultation entries and 126 laboratory entries)** transcribed from the revised CGHS schedule notified on 3 October 2025 and effective from 13 October 2025. It includes selected Tier I (X) and Tier III (Z) values. Tier II (Y), most investigations, procedures, inpatient packages, surgeries, consumables, medicines and other schemes are not included.

CGHS schedule applicability depends on the scheme and reimbursement context and can depend on city classification, hospital empanelment, accreditation/type, ward entitlement, package inclusions, beneficiary status and treatment date. CGHS rates are not universal price caps for private/self-pay treatment. A rate difference is presented as a prompt to verify the relevant conditions, never as a verdict. The app does not substitute CGHS rates for AB-PMJAY/Ayushman Bharat rates.

The loaded data is tied to a dated source version. The project does not claim that the starter subset captures every later corrigendum or item-specific instruction. Check `docs/DATA_SOURCES.md` before relying on any comparison.

## Privacy

The selected bill is read by browser APIs, and OCR, parsing and review take place in the active tab. The app does not transmit bill contents to a CheckMyBill backend, persist them to local storage or send them to a hospital. Reloading or closing the tab clears the current review. See [`docs/PRIVACY.md`](docs/PRIVACY.md).

Hospital bills can contain sensitive health and identity information. Redact names, phone numbers, addresses, Aadhaar/PAN, patient IDs, barcodes, QR codes and other unnecessary identifiers before review. Use a trusted personal device and browser.

## Pages deployment

The repository includes a GitHub Actions workflow at `.github/workflows/pages.yml`. It installs the pinned TypeScript toolchain, compiles the browser modules, stages the existing HTML, CSS and assets in `dist/`, then publishes that folder. In the repository's **Settings → Pages**, select **GitHub Actions** as the build and deployment source if it is not already selected. A push to `main` or a manual workflow dispatch then publishes the static website. The site uses relative asset paths and is designed to work under a GitHub Pages project URL.

## Project structure

- `index.html` — accessible landing page, bill-review workspace and explanatory content.
- `src/app.ts` — browser upload/OCR flow, editable line items and report interactions.
- `src/audit-engine.ts` — typed matching, conditional rate comparison and finding/question generation.
- `src/benchmark-data.ts` — versioned, limited CGHS starter data.
- `src/bill-parser.ts` — typed conservative bill-text row parser.
- `src/types.ts` — shared bill, benchmark, context and audit result types.
- `tsconfig.json` — browser-targeted TypeScript compiler configuration.
- `dist/` — generated static site output; do not edit by hand.
- `tests/` — automated tests for matching, applicability and audit rules.
- `docs/` — data provenance, privacy, disclaimer, data dictionary, benchmark pipeline and project status.
- `assets/` — original vector illustrations used by the UI.

## Roadmap

The current repository is the first usable prototype. The next substantive product work is data coverage and validation: ingest additional official schedules, retain row-level provenance and applicability conditions, add human-reviewed service aliases, then validate the parser and audit rules against representative sample bills with personal information removed. See [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md) and [`docs/BENCHMARK_PIPELINE.md`](docs/BENCHMARK_PIPELINE.md).

## License

The software is licensed under MIT. Government source documents and reference data remain subject to their own terms and source attribution. See [`LICENSE`](LICENSE).

## Public pages

- [Hospital bill checker](https://checkmybill.in/)
- [How to get an itemised hospital bill](https://checkmybill.in/itemised-hospital-bill/)
- [Hospital bill checklist](https://checkmybill.in/hospital-bill-checklist/)
- [CGHS rates explained](https://checkmybill.in/cghs-rates/)
- [Privacy](https://checkmybill.in/privacy/) · [Disclaimer](https://checkmybill.in/disclaimer/) · [Data sources](https://checkmybill.in/data-sources/)
