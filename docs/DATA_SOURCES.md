# Reference-data sources and limits

Last source review: 10 December 2026. This is not a guarantee that every later item-specific ceiling, corrigendum or clarification has been incorporated.

## CGHS revised package rates — starter subset

- Issuer: Directorate General of Central Government Health Scheme, Ministry of Health & Family Welfare, Government of India.
- Office Memorandum: F.No.5-16/CGHS(HQ)/HEC/2024(PartI).
- Document date: 3 October 2025.
- Effective date: 13 October 2025.
- Source copy used for transcription: [CGHS rate-list PDF (331-page merged document)](https://dtl.gov.in/WriteReadData/userfiles/file/CGHS%20rate%20list%202025_merged.pdf).
- Tier I (X) selected rows: printed pages 7–12, table headed “CGHS rates for Tier I (X City)”.
- Tier III (Z) selected rows: printed pages 215–219, table headed “CGHS rates for Tier III (Z City)”.

The Office Memorandum states the revised rates apply to healthcare services availed at CGHS-empanelled healthcare organisations and eligible CGHS medical reimbursement claims. The schedule has conditions relating to city classification, provider accreditation/type and ward entitlement. Consultation and investigation rates are stated to remain uniform irrespective of ward entitlement. Do not remove the other applicability conditions when interpreting a rate.

### Coverage in this repository

The app seeds 129 selected schedule entries: 3 consultation entries and 126 laboratory-investigation entries. The subset records selected Tier I (X) and Tier III (Z) values, with printed page references per row. Tier II (Y) is not inferred. Values are copied from the semi-private ward columns. The schedule states investigation rates remain uniform by ward; inpatient consultation is retained for text matching but excluded from price comparison because ward entitlement is not captured by this prototype. Package procedures, surgery, consumables, medicines, most investigations and other schemes are not represented.

This is a limited starter subset, not the full CGHS schedule. Later CGHS instructions can revise individual treatment/device ceilings or add special conditions without replacing every consultation or laboratory entry. The app preserves source version and effective date, but operators still need to check for item-specific updates before relying on an entry.

### Transcription principles

1. Preserve the exact source code and label where possible.
2. Record source document, issue/effective dates, page, tier, provider category, rate, unit and applicability metadata.
3. Never calculate Tier II by multiplying Tier I rates or infer missing values from another tier.
4. Do not treat a package as a universal ceiling outside its scheme and applicability rules.
5. Keep aliases separate from source labels; fuzzy matching must not overwrite original bill text.
6. Review later corrigenda, superseding memoranda and revised schedules before publishing a new dataset.

## Patients' rights reference

The Ministry of Health & Family Welfare's Charter of Patients' Rights and Responsibilities lists rights including information about rates, access to an itemised bill and explanation of the bill. It is a useful public reference for the questions sheet; legal adoption and enforceability can depend on the applicable jurisdiction and context.

Source: [Charter of Patients' Rights and Responsibilities (MoHFW)](https://clinicalestablishments.mohfw.gov.in/sites/default/files/2023-06/3181.pdf).

## AB-PMJAY / Ayushman Bharat

This version intentionally does not compare bills against AB-PMJAY rates. The [National Health Authority HBP 2022 material](https://nha.gov.in/img/resources/HBP2022.pdf) describes a package master and state/authority inputs. A current, applicable state and package context must be verified before building this dataset. CGHS rates must not be substituted.

## Source update policy

A new dataset release should include the original source file, issuing authority, version and effective dates, supersession/corrigendum relationship, exact row/code/page or sheet reference, rate/unit/applicability fields, extraction version, reviewer sign-off, completeness/uniqueness/range checks, last-verified date and a change log.