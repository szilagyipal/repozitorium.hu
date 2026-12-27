# Open questions and configuration

These items are not decided. The first working version leaves them configurable or marked as open. Preview uses labeled example values only.

## Screening

- What counts as a substantial disagreement between AI models. Configure `DISAGREEMENT_THRESHOLD`. Preview uses `2` from `config/preview.json` and labels it as an example.
- How the scores of several models are combined. Configure `SCORE_COMBINATION` as `mean` or `median` after a decision. Preview uses `mean` and labels it as an example.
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
- Email provider for `repozitorium@jovogazdasag.eu`.
- Whether a public profile remains after account deletion if published papers are kept. The current implementation keeps the paper and author names on the paper, and removes the login.
- DNS, Cloudflare, and a valid HTTPS certificate for `repozitorium.hu` are still pending, as recorded in the README.

## Implementation choices that are not project rules

- Passwords must be at least 10 characters.
- Sessions last 14 days.
- Verification links last 48 hours.
- Uploads are limited to PDF files up to 25 MB until Pal decides otherwise.
