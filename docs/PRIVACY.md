# Privacy

## Current prototype

- The app has no user accounts, backend API, database, server-side OCR, analytics or ad scripts.
- The selected document is read with browser APIs. OCR, parsing and review run locally in the active tab.
- Document contents and line items are not uploaded by this app.
- The app does not save bill contents to local storage, cookies or IndexedDB.
- Reloading or closing the tab discards the current review.
- PDF.js and Tesseract.js library code is loaded from public CDNs only when needed. The bill file itself is not sent to those CDN endpoints.

## User precautions

Hospital bills may contain sensitive health and identity information. Before review, redact unnecessary identifiers such as patient name, phone number, address, Aadhaar/PAN, patient IDs, barcodes, QR codes and doctor identifiers. Use a trusted personal device and browser. Do not use a public kiosk or shared browser profile for sensitive records.

## Future requirements

Any future cloud storage, accounts, sharing, support upload, crash reporting or analytics feature needs a separate privacy/security review and explicit product approval. Do not add document upload or patient-data telemetry by default. Review applicable Indian privacy and data-protection requirements before changing the data flow.