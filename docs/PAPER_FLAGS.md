# Paper Flags in the quarterly recheck

The quarterly recheck already looks up the paper and its cited works in OpenAlex (`is_retracted`) and Crossref (`updated-by` / Retraction Watch). Paper Flags is an additional source.

## What Paper Flags offers

Inspected on 29 December 2026:

- Site: [https://paperflags.vercel.app/](https://paperflags.vercel.app/)
- `robots.txt` allows `/` and disallows only `/api/submit`, `/api/metrics`, `/api/stats`, `/api/readership`, `/api/featured`, `/api/review-events`, and `/api/review-signal`.
- The developers page documents a read-only JSON API with no key: `GET /api/papers?id=<DOI>`.
- A matching DOI returns fields including `publicationAction` (for example Retracted, Corrected, Questioned) and `finding` (for example Confirmed fraud).
- An unknown DOI returns HTTP 404 and `{"error":"Paper not found"}`.
- No separate terms-of-use page was published (`/terms` returned 404). The about page asks citers to include the Paper Flags URL, DOI, status, and access date, and to keep the limits of the evidence with the claim.

## How the worker uses it

`screening/worker.py` looks up the paper DOI and each cited DOI during a recheck. Results are cached for seven days, requests are spaced by at least one second, and a failed lookup is recorded without stopping the recheck. Flagged papers and cited works are included in the stored recheck outcome, the author notification, and the author-only paper page.

A Paper Flags listing is a reason to check the notice. It is not treated as independent proof of intent.
