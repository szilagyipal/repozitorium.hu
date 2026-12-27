# repozitorium.hu

> **DRAFT.** The rules and methods in this repository are a draft for review. They are not final, and the website is not open for submissions yet.

This public repository is the main hub for [repozitorium.hu](https://repozitorium.hu), an academic repository where researchers can upload papers for an AI audit and rating.

The website will be available in Hungarian and English and will accept papers from all academic fields. Use of the repository is free.

## Contents

- [Project rules (draft)](RULES.md) — decided rules, separated from proposed details that still need a decision.
- [Screening methods (draft)](METHODS.md) — how papers are screened, rated, and rechecked.
- Website application — first working version for local preview. It is not launched.
- [Deployment notes](docs/DEPLOYMENT.md) — stack choice and encrypted-connection requirements. Nothing has been deployed.
- [Screening API](docs/SCREENING_API.md) — secure integration for Pal's assistant.
- [Screening worker](screening/README.md) — the worker that screens queued papers and runs quarterly rechecks.
- [Open questions](docs/OPEN_QUESTIONS.md) — undecided items left configurable.
- [Google Drive OAuth](docs/GOOGLE_DRIVE_OAUTH.md) — how the website uploads with Pal's authorized personal account, using the app-created folders under `A REPOZITORIUM`.
- [Microsoft Graph mail](docs/MICROSOFT_GRAPH_MAIL.md) — production mail over HTTPS, restricted to `repozitorium@jovogazdasag.eu`.
- [Design system](DESIGN.md) — the repository’s visual rules.

## Local preview

The first working version runs on Node.js and MariaDB, matching the hosting options on the GoDaddy account.

```bash
cp .env.example .env
npm install
npm run preview
```

Open `http://127.0.0.1:3000`. Hungarian is the default. Use the language switch for English. Preview mode shows a banner, labeled example papers, and a local mailbox at `/preview/mailbox`.

Example author login for preview only: `pelda.szerzo@example.invalid` / `preview-author-1`.

Privacy notice and consent texts are placeholders. The unapproved drafts are not stored in this public repository. Pal must approve the final texts before launch.

Do not deploy, publish, or merge until Pal asks.

## Setup status

Checked on 27 December 2026.

- The domain is registered at Rackhost. The nameservers at Rackhost were changed to Cloudflare (`salvador.ns.cloudflare.com` and `uma.ns.cloudflare.com`).
- Public DNS lookups at the time of this update still returned the earlier Rackhost nameservers and the earlier address `91.227.139.235`. DNS propagation is therefore not complete yet.
- The Cloudflare zone is still pending. In that zone, the apex and `www` records point to the GoDaddy hosting address `92.205.102.251` and are DNS-only.
- `repozitorium.hu` has been added as an addon domain on the GoDaddy cPanel hosting, with its own document root, `public_html/repozitorium.hu`. That directory currently serves a default "Coming Soon" page and does not serve files from the other sites on the account.
- Public HTTPS still reaches the earlier parking page. On the hosting server, the certificate currently installed for `repozitorium.hu` is self-signed. Automatic certificate issuance did not succeed while the domain still resolved to the earlier address. HTTPS for the new site is therefore still pending.
- Papers are stored privately on Google Drive at the start, in folders for new submissions, submissions awaiting the author's confirmation, published papers, and withdrawn papers.
- The privacy notice and submission consent are not published. They are drafts awaiting review and data-protection approval.

## Status of the rules

Draft, updated 27 December 2026. Items listed as **proposed** or **open** are not decided.
