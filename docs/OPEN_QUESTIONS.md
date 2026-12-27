# Open questions and configuration

These items are not decided. The working version leaves them configurable or marked as open.

## Screening

- Which AI models and providers will be used, and whether processing on Pal's computers involves any other provider.

## Privacy and consent

- Pal must approve the privacy notice and submission consent before launch.
- The unapproved draft texts are **not** in this public repository. The site loads configurable files and currently ships only placeholders.
- Whether permission for AI providers to train on uploaded papers should be a separate, optional consent. The current form follows the decided rule that authors must consent before submitting, and records that choice.
- Legal bases, transfer safeguards, Article 22 assessment, and the process for requesting human review.
- How withdrawal of consent affects unpublished and published papers.
- How long account data, consent records, logs, and withdrawal notices are kept after account deletion.

## Operations

- Allowed upload types other than PDF.
- Exact MTMT profile URL pattern. Authors can enter both the MTMT number and the link.
- Whether a public profile remains after account deletion if published papers are kept. The current implementation keeps the paper and author names on the paper, and removes the login.
- DNS, Cloudflare, and a valid HTTPS certificate for `repozitorium.hu` are still pending, as recorded in the README.
- Microsoft Graph tenant ID, client ID, client secret, and the Exchange Online RBAC assignment for `repozitorium@jovogazdasag.eu` still need to be configured on the server. See `docs/MICROSOFT_GRAPH_MAIL.md`.
- Google Drive OAuth client credentials and the hosting refresh token still need to be configured. The website uses the app-created folders under `A REPOZITORIUM`. See `docs/GOOGLE_DRIVE_OAUTH.md`.

## Implementation choices that are not project rules

- Passwords must be at least 10 characters.
- Sessions last 14 days.
- Verification links last 48 hours.
- Uploads are limited to PDF files up to 25 MB until Pal decides otherwise.
