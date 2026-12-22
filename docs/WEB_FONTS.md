# Self-hosted web fonts

CheckMyBill self-hosts the variable WOFF2 fonts used by its existing typography, removing the external Google Fonts stylesheet request and reducing font-related layout shifts.

- **DM Sans Variable** — Fontsource package `@fontsource-variable/dm-sans@5.3.1`; copyright DM Sans Project Authors; SIL Open Font License 1.1.
- **Manrope Variable** — Fontsource package `@fontsource-variable/manrope@5.3.2`; copyright Manrope Project Authors; SIL Open Font License 1.1.

The build copies the Latin WOFF2 subsets from these pinned packages into `dist/assets/fonts/`. Existing font family names and variable weight ranges remain unchanged.
