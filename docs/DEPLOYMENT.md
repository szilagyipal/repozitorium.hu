# Deployment (not performed)

This document describes how the first working version can later be placed on Pal Szilagyi's existing hosting. **Do not deploy, publish, or merge until Pal asks.** The approved privacy texts stay off this public repository.

## Chosen stack

The GoDaddy cPanel account can run PHP 8.5, Node.js 24 via CloudLinux/Passenger, Python 3.11 via CloudLinux/Passenger, and MariaDB 10.11.

This version uses **Node.js 24 + MariaDB 10.11**. Passenger can start `app.js`. The document root is `/home/szilagyipal/public_html/repozitorium.hu`.

PHP was not chosen because the screening API, consent records, and Drive access checks are simpler to keep in one Node process. Python would also work, but Node 24 is available on the same Passenger setup.

## Encrypted connections only

Use encrypted connections for every hop:

- Visitors reach the site only over **HTTPS**. HTTPS now works on `repozitorium.hu` and `www.repozitorium.hu`. Set `FORCE_HTTPS=1` when the Node app is deployed.
- Cloudflare should use Full (strict) TLS to the origin.
- MariaDB connections that leave the local machine must use TLS (`DB_SSL=1`). On the same cPanel account, a local socket or localhost connection stays on the server.
- Google Drive API calls use HTTPS.
- Screening and operator API calls must use HTTPS and bearer tokens.
- Production mail uses Microsoft Graph over HTTPS. The sender is `repozitorium@jovogazdasag.eu`. See `docs/MICROSOFT_GRAPH_MAIL.md`.
- GoDaddy hosting cannot connect to Microsoft 365 SMTP on ports 587 and 465. If `MAIL_TRANSPORT=smtp` is used on another host, SMTP must still use STARTTLS or SMTPS.
- Do not put secrets in this public repository.

## Suggested cPanel steps, when Pal later asks to deploy

1. Create a MariaDB database and user in cPanel. Import is done by the app migration (`npm run migrate`).
2. In Setup Node.js App, choose Node.js 24, application root outside or inside the document root as cPanel requires, startup file `app.js`, and application URL `repozitorium.hu`.
3. Set environment variables from `.env.example`. Generate new values for `SESSION_SECRET`, `SCREENING_API_TOKEN`, and `OPERATOR_API_TOKEN`.
4. Set `PREVIEW_MODE=0`, `MAIL_TRANSPORT=graph`, `STORAGE_DRIVER=drive`, and `FORCE_HTTPS=1`. HTTPS already works on `repozitorium.hu` and `www.repozitorium.hu`.
5. Place the approved privacy notice and consent texts on the server, and point `PRIVACY_NOTICE_*_PATH` and `CONSENT_TEXT_*_PATH` at those files. Set `PRIVACY_NOTICE_VERSION`, `PRIVACY_NOTICE_DATE`, and `CONSENT_VERSION`. Keep earlier versions as described in `docs/LEGAL_VERSIONS.md`. Do not commit the texts to this public repository.
6. Set the Microsoft Graph tenant ID, client ID, and client secret, and confirm Exchange Online RBAC for Applications is scoped to `repozitorium@jovogazdasag.eu` only. Do not grant tenant-wide Graph `Mail.Send`.
7. Authorize Google Drive with Pal's personal account `szilagyipal@gmail.com` as described in `docs/GOOGLE_DRIVE_OAUTH.md`. Store the OAuth client secret and refresh token in the environment or in the gitignored token file, not in git.
8. Keep the Drive folders private. The website serves files after access checks.
9. Add a cron job for `npm run recheck` or call `GET /api/screening/rechecks` from the screening assistant. Rechecks are due every three months after publication.
10. Add a daily cron job for `npm run cleanup`. The Node app also runs the same retention cleanup at startup and once a day while it is running. Passenger may stop an idle app, so the cron job is the reliable schedule on this hosting.
11. Run `npm install --omit=dev` in the application root, then restart the Node.js app.

## Local preview

```bash
# MariaDB 10.11 locally, then:
cp .env.example .env
# keep PREVIEW_MODE=1 for local preview
npm install
npm run preview
```

Preview uses clearly labeled example data and a local mailbox at `/preview/mailbox`. Screening uses the decided threshold of 3 points and median score combination.

## What is not done here

- No deployment
- No publication of the site
- No merge
- Approved privacy texts are not placed on the server by this change
