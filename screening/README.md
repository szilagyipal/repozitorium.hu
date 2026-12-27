# Screening worker

This directory contains the AI screening worker for the website in this repository. The worker was tested end to end against a local preview. It is not deployed, and no production routine has been created.

The worker talks to the website screening API. It does not publish papers, and it does not redistribute restricted copies of cited works.

## Files

- `worker.py` — the worker. It uses the Python 3 standard library and `pdftotext`.
- `runs/` — created at runtime for per-job and per-recheck records. These records keep metadata and model scores. They do not store source full texts or secrets. This directory is gitignored. The worker deletes its own run JSON files within 30 days after the screening or recheck. It does not delete `legitimate-sources/` or other files.
- `legitimate-sources/` — optional local folder for copies Pal has legitimate access to. Name each file with the DOI, with `/` replaced by `_`, or with a slug of the title. Nothing in this folder is redistributed. This directory is gitignored.

Do not commit API keys, screening tokens, downloaded papers, or source copies.

## Requirements

- Python 3
- `pdftotext` from Poppler
- A running website with `SCREENING_API_TOKEN` set
- Model and scholarly API keys in the environment when a real screening run is requested

The local website preview listens on `http://127.0.0.1:3000`. The worker default base URL is `http://127.0.0.1:3100`, so set `REPOZITORIUM_BASE_URL` to the website URL before a run.

## Configuration

Secrets are read only from environment variables. The worker redacts them in logs.

| Variable | Purpose |
| --- | --- |
| `REPOZITORIUM_BASE_URL` | Website base URL. Local preview in this repository: `http://127.0.0.1:3000`. Production: `https://repozitorium.hu`. |
| `SCREENING_API_TOKEN` | Bearer token for the screening API. The local preview default is `preview-screening-token`. Replace it before any non-preview run. |
| `GEMINI_API_KEY`, `NVIDIA_API_KEY` | Model providers. |
| `OPENALEX_API_KEY`, `CORE_API_KEY` | Scholarly metadata and open-access full text. OpenAlex can also be queried without a key. |
| `SCREENING_MODEL_1` | Default `gemini:gemini-3.5-flash-lite`. |
| `SCREENING_MODEL_2` | Default `nvidia:nvidia/nemotron-3.5-lightning-30b-a3b`. |
| `SCREENING_MODEL_3` | Third-model candidates and fallbacks. Default `nvidia:qwen/qwen4-35b-a3b,gemini:gemini-3.6-flash`. |
| `SCREENING_WORK_DIR` | Runtime records. Default: `screening/runs`. |
| `SCREENING_LEGIT_SOURCES_DIR` | Legitimate local copies. Default: `screening/legitimate-sources`. |
| `SCREENING_POLL_SECONDS` | Poll interval for `loop`. Default `900`. |

## Commands

```bash
export REPOZITORIUM_BASE_URL=http://127.0.0.1:3000
export SCREENING_API_TOKEN=preview-screening-token

python3 screening/worker.py status     # list queued jobs and due rechecks
python3 screening/worker.py once       # process queued jobs and due rechecks once
python3 screening/worker.py jobs       # screening jobs only
python3 screening/worker.py rechecks   # due rechecks only
python3 screening/worker.py loop       # poll until stopped
```

Run only one worker at a time. A second process exits if another run holds the lock.

## What it does

1. Lists jobs from `GET /api/screening/jobs` and downloads each PDF from `GET /api/screening/jobs/:id/file`.
2. Extracts text with `pdftotext` and takes the longer of the PDF reference list and the references supplied by the author.
3. Resolves each reference by DOI, arXiv ID, or title search in OpenAlex, with Crossref as fallback. It records existence, match warnings, and retractions or corrections.
4. Obtains a permitted copy from an open-access PDF listed by OpenAlex, CORE open-access full text, or a legitimate local copy. Otherwise the reference is marked `unchecked`. Known piracy hosts are blocked.
5. Sends the paper text and the evidence to two distinct models. Each returns citation accuracy, originality, and methodology scores from 1 to 10, plus per-citation notes.
6. Submits each result to `POST /api/screening/jobs/:id/models`. The website treats a difference of 3 or more points in any category as a substantial disagreement, combines scores by median, and refers unresolved cases to Pal.
7. If the job is `awaiting_third_model`, runs a third distinct model and submits it.
8. For rechecks, lists `GET /api/screening/rechecks`, downloads the published PDF, checks the paper and its cited works for retractions and corrections, searches OpenAlex for later works with a near-identical title, and posts the outcome. The website schedules the next recheck in three months and notifies the author.

Only metadata about cited works is stored in results. Source full texts are not stored or submitted.

## Known limitations

- There is no OCR. A scanned PDF with no extractable text is not screened.
- Later-plagiarism checks only look for later OpenAlex works with a near-identical title. They do not compare full texts.
- Only one worker should run at a time.

See [METHODS.md](../METHODS.md) and [docs/SCREENING_API.md](../docs/SCREENING_API.md).
