# Deployment

repozitorium.hu is live on Pal Szilagyi's existing GoDaddy hosting. This document records the live layout so the public repository matches the running site. Do not commit secrets or the approved legal texts.

## Live layout

The application root is `/home/szilagyipal/repozitorium-app`. The document root remains `/home/szilagyipal/public_html/repozitorium.hu`.

The app was registered with:

```bash
cloudlinux-selector create --interpreter nodejs --domain repozitorium.hu --app-root repozitorium-app --app-uri / --version 24 --startup-file passenger.js
```

Passenger loads the startup file with `require()`. `app.js` listens only when it is run directly, so the live startup file is `passenger.js`. That file calls `createApp()` and then `app.listen()`.

CloudLinux requires `node_modules` in the application root to be a symlink into its virtual environment. Do not replace that symlink with a normal directory.

The approved legal texts live outside the public repository, in `/home/szilagyipal/repozitorium-private/legal/`. The site loads them from the configured server paths. Keep earlier versions as described in `docs/LEGAL_VERSIONS.md`. The current approved texts in use on the live site are version 1.3 until the version 1.4 submission consent is copied into that private folder.

After deploying this version, run `npm run migrate` so the DOI declaration, Zenodo, and repository-notification columns and tables exist. The same command rebuilds OAI-PMH harvest records from published papers. Then archive the previous Hungarian and English submission-consent files, put the version 1.4 consent texts in the configured private paths, and set `CONSENT_VERSION=1.4`. Do not change `PRIVACY_NOTICE_VERSION` for this update. Set `ZENODO_TOKEN` to a Zenodo personal access token with deposit write and actions scopes. Use `ZENODO_SANDBOX=1` or `ZENODO_BASE_URL` only for testing.

If already-screened papers need Hungarian public summaries, run `npm run translate-public-summaries` to copy summaries whose language is already clear. Papers that still lack a real Hungarian `summary_hu` need `python3 screening/worker.py --regenerate-public-summary <public_id>` on the Mac mini. Copy the updated `screening/worker.py` to the Mac mini.

Registration privacy acknowledgements and per-paper submission declarations are emailed to the user and archived permanently. Set `CONSENT_ARCHIVE_DIR` to a private server directory for local copies, and `CONSENT_ARCHIVE_DRIVE_FOLDER_ID` to a private Google Drive folder for Drive copies. The Drive upload uses the existing Google Drive OAuth client. Do not delete these archive files. Retention cleanup, account deletion, and paper withdrawal must leave the MariaDB consent records and both archive locations intact.

## Chosen stack

The GoDaddy cPanel account can run PHP 8.5, Node.js 24 via CloudLinux/Passenger, Python 3.11 via CloudLinux/Passenger, and MariaDB 10.11.

This version uses **Node.js 24 + MariaDB 10.11**.

PHP was not chosen because the screening API, consent records, and Drive access checks are simpler to keep in one Node process. Python would also work, but Node 24 is available on the same Passenger setup.

## Encrypted connections only

Use encrypted connections for every hop:

- Visitors reach the site only over **HTTPS**. HTTPS works on `repozitorium.hu` and `www.repozitorium.hu`. Production sets `FORCE_HTTPS=1`.
- Cloudflare should use Full (strict) TLS to the origin.
- MariaDB connections that leave the local machine must use TLS (`DB_SSL=1`). On the same cPanel account, a local socket or localhost connection stays on the server.
- Google Drive API calls use HTTPS.
- Screening and operator API calls must use HTTPS and bearer tokens.
- Production mail uses Microsoft Graph over HTTPS. The sender is `repozitorium@jovogazdasag.eu`. See `docs/MICROSOFT_GRAPH_MAIL.md`.
- GoDaddy hosting cannot connect to Microsoft 365 SMTP on ports 587 and 465. If `MAIL_TRANSPORT=smtp` is used on another host, SMTP must still use STARTTLS or SMTPS.
- Do not put secrets in this public repository.

## Scheduled jobs

The hosting server clock is MST.

- Data retention cleanup runs daily at 03:40 server time.
- Log and backup cleanup runs daily at 03:30 server time.
- The Mac mini screening worker runs every 15 minutes.

The Node app also runs retention cleanup at startup and once a day while it is running. Passenger may stop an idle app, so the daily retention cron is the reliable schedule on this hosting.

## Local preview

```bash
# MariaDB 10.11 locally, then:
cp .env.example .env
# keep PREVIEW_MODE=1 for local preview
npm install
npm run preview
```

Preview uses clearly labeled example data and a local mailbox at `/preview/mailbox`. Screening uses the decided threshold of 3 points and median score combination.
