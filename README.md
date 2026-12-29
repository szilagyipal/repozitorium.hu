# repozitorium.hu

> **DRAFT.** The rules and methods in this repository are a draft for review. They are not final.

This public repository is the main hub for [repozitorium.hu](https://repozitorium.hu), an academic repository where researchers can upload papers for an AI audit and rating.

The website is available in Hungarian and English and accepts papers from all academic fields. Use of the repository is free.

## Contents

- [Project rules (draft)](RULES.md) — decided rules, separated from proposed details that still need a decision.
- [Screening methods (draft)](METHODS.md) — how papers are screened, rated, and rechecked.
- Website application — the live site at [repozitorium.hu](https://repozitorium.hu), and a local preview mode.
- [Deployment notes](docs/DEPLOYMENT.md) — the live GoDaddy layout, Passenger startup file, and encrypted-connection requirements.
- [Screening API](docs/SCREENING_API.md) — secure integration for Pal's assistant.
- [Screening worker](screening/README.md) — the Mac mini worker that screens queued papers with Grok 4.7, Gemini Helium High, and Gemini Neon High.
- [Open questions](docs/OPEN_QUESTIONS.md) — undecided items left configurable.
- [Google Drive OAuth](docs/GOOGLE_DRIVE_OAUTH.md) — how the website uploads with Pal's authorized personal account, using the app-created folders under `A REPOZITORIUM`.
- [Microsoft Graph mail](docs/MICROSOFT_GRAPH_MAIL.md) — production mail over HTTPS, restricted to `repozitorium@jovogazdasag.eu`.
- [Design system](DESIGN.md) — the repository’s visual rules.
- [OpenAlex and OAI-PMH](docs/OPENALEX.md) — optional author declaration, harvest endpoint, and the manual registration step.
- [Zenodo DOI registration](docs/ZENODO.md) — DOI declaration, minting after publication, and withdrawal notices to connected repositories.
- [Paper Flags](docs/PAPER_FLAGS.md) — how the quarterly recheck uses Paper Flags.
- [Public summaries](docs/PUBLIC_SUMMARIES.md) — Hungarian public screening summaries and how to regenerate them.
- [Legal versions](docs/LEGAL_VERSIONS.md) — how privacy notice and consent versions are kept and matched to consent records.

## Local preview

The first working version runs on Node.js and MariaDB, matching the hosting options on the GoDaddy account.

```bash
cp .env.example .env
npm install
npm run preview
```

Open `http://127.0.0.1:3000`. Hungarian is the default. Use the language switch for English. Preview mode shows a banner, labeled example papers, and a local mailbox at `/preview/mailbox`.

Example author login for preview only: `pelda.szerzo@example.invalid` / `preview-author-1`.

Pal approved the privacy terms. The approved privacy notice and consent texts are not stored in this public repository. The site loads them from server paths. See [legal versions](docs/LEGAL_VERSIONS.md).

Authors can import a paper or an author profile from a link. Imported items stay unpublished drafts until the author reviews them, attaches a PDF, and submits with consent. External scholarly links and PDF view or download links open in a new tab.

The approved privacy notice and consent texts stay off this public repository. Do not commit secrets.

## Setup status

Checked on 27 December 2026.

- The domain is registered at Rackhost. The nameservers at Rackhost were changed to Cloudflare (`salvador.ns.cloudflare.com` and `uma.ns.cloudflare.com`).
- HTTPS now works on `repozitorium.hu` and `www.repozitorium.hu`.
- `repozitorium.hu` is an addon domain on the GoDaddy cPanel hosting, with document root `public_html/repozitorium.hu`.
- The Google OAuth app is in production, and Drive authorization has been renewed. Secrets stay out of this repository.
- Papers are stored privately on Google Drive at the start, in folders for new submissions, submissions awaiting the author's confirmation, published papers, and withdrawn papers.
- Pal approved the privacy terms. The approved texts are kept off this public repository and loaded from the server.

## Status of the rules

Draft, updated 27 December 2026. Items listed as **proposed** or **open** are not decided.
