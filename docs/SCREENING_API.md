# Screening integration

Pal's assistant organizes screening. It may use other models directly, through other applications, or on Pal's computers, including the Mac mini. Those tools talk to this API over HTTPS with a bearer token.

The repository includes a screening worker, `screening/worker.py`, that uses this API. Its current model defaults, screening steps, quarterly rechecks, and known limitations are documented in `METHODS.md` and `screening/README.md`.

Set `SCREENING_API_TOKEN` on the server. Never commit the token.

Base URL in production: `https://repozitorium.hu`

All requests:

```http
Authorization: Bearer <SCREENING_API_TOKEN>
```

## List jobs

`GET /api/screening/jobs`

Returns queued jobs, the configured disagreement threshold, and the score-combination method.

## Read one job

`GET /api/screening/jobs/:id`

Returns paper metadata, cited references supplied by the author, and model runs already stored.

## Download the paper for screening

`GET /api/screening/jobs/:id/file`

Returns the private PDF. Do not redistribute restricted copies of cited works. Screening may use open-access copies and sources Pal has legitimate access to.

## Submit one model result

`POST /api/screening/jobs/:id/models`

```json
{
  "model_name": "model-a",
  "model_channel": "direct",
  "citation_accuracy": 8,
  "originality": 7,
  "methodology": 8,
  "findings": {
    "citations": [
      { "reference": "…", "status": "checked", "note": "…" },
      { "reference": "…", "status": "unchecked", "reason": "no permitted copy" }
    ]
  }
}
```

Rules enforced by the app:

- At least two models are required.
- Each of citation accuracy, originality, and methodology is scored from 1 to 10.
- The overall score is the average of those three scores.
- Category scores are combined with the median. For two values, the median is the average of the two.
- The overall score is the average of the three category scores.
- A difference of 3 or more points in any category is a substantial disagreement. If the first two models disagree substantially, a third model is required.
- If they still disagree, the paper is referred to Pal.
- Results stay private until the author confirms publication.

`model_channel` may be `direct`, `application`, or `local-computer`. The included worker submits `local-computer`.

The worker's models are Grok 4.7 `grok-4.7`, Gemini Helium High `gemini-helium-high`, and, when a third model is required, Gemini Neon High `gemini-4-neon-high`.

The worker may also include a compact `citation_checker` object in each model's `findings`. The website copies that object into the combined screening result. Public paper pages show scores and the short public summary. The detailed analysis stays author-only unless the author chooses to publish it.

`GET /api/screening/public-summaries` and `POST /api/screening/public-summaries/:id` let the worker read and update stored public summaries without changing scores.

## Rechecks

`GET /api/screening/rechecks`

Lists published papers whose three-month recheck is due.

`POST /api/screening/rechecks/:id`

Stores the outcome, schedules the next recheck in three months, and notifies the author.

The worker's recheck looks for retractions and corrections of the paper and its cited works in OpenAlex, Crossref, and Paper Flags, and for later OpenAlex works with a near-identical title. It does not perform full-text plagiarism detection.

## Repository status

`GET /api/screening/repository-status`

Returns failed or pending Zenodo DOI registrations and failed withdrawal notifications to connected repositories.

## Owner review

Papers referred to Pal appear at `/operator?token=<OPERATOR_API_TOKEN>`. Use HTTPS. Prefer a header in later versions if a dedicated operator UI is added.

## Local preview tokens

Preview mode uses labeled local tokens from `.env.example`. Replace them before any non-preview run.
