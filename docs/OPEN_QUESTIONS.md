# Open questions and configuration

These items are not decided. The working version leaves them configurable or marked as open.

## Screening

The current worker models are documented in `METHODS.md`: Grok 4.7, Gemini Helium High, and Gemini Neon High, with OpenAlex, Crossref, and CORE for scholarly metadata and open-access full text.

Known limitations of that worker:

- There is no OCR for scanned PDFs.
- Later-plagiarism checks only find later works with a near-identical title.
- Only one worker should run at a time.

Still open:

- Whether processing on Pal's Mac mini involves any scholarly service other than OpenAlex, Crossref, and CORE. Model screening uses the approved Grok Build and Antigravity subscription CLIs.

## Privacy and consent

- Pal approved the privacy terms. The approved privacy notice and consent texts are **not** in this public repository. The site loads them from server paths.
- How to keep earlier versions of those texts is documented in `docs/LEGAL_VERSIONS.md`.
- Whether permission for AI providers to train on uploaded papers should be a separate, optional consent. The current form follows the decided rule that authors must consent before submitting, and records that choice.
- Legal bases, transfer safeguards, Article 22 assessment, and the process for requesting human review.
- How withdrawal of consent affects unpublished and published papers.
- Retention periods are decided and documented in `RULES.md`. Withdrawal notices are kept indefinitely. Registration privacy acknowledgements and per-paper submission declarations are kept permanently.

## Operations

- Allowed upload types other than PDF.
- Exact MTMT profile URL pattern. Authors can enter both the MTMT number and the link.
- Whether a public profile remains after account deletion if published papers are kept. The current implementation keeps the published paper and the author names on that paper, removes the login, and clears the MTMT number and link, ORCID, and affiliation from the account.
- Microsoft Graph tenant ID, client ID, client secret, and the Exchange Online RBAC assignment for `repozitorium@jovogazdasag.eu` still need to be configured on the server. See `docs/MICROSOFT_GRAPH_MAIL.md`.
- HTTPS now works on `repozitorium.hu` and `www.repozitorium.hu`.
- The Google OAuth app is in production, and Drive authorization has been renewed. The website uses the app-created folders under `A REPOZITORIUM`. See `docs/GOOGLE_DRIVE_OAUTH.md`.

## Implementation choices that are not project rules

- Passwords must be at least 10 characters.
- Sessions last 14 days.
- Verification links last 48 hours.
- Uploads are limited to PDF files up to 25 MB until Pal decides otherwise.
