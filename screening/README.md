# Screening worker

This directory contains the AI screening worker for the website in this repository. The worker runs on Pal's Mac mini and talks to the website over HTTPS. It is not installed on the GoDaddy hosting account.

The worker does not publish papers, and it does not redistribute restricted copies of cited works.

## Files

- `worker.py` — the worker. It uses the Python 3 standard library, `pdftotext` or PyMuPDF, and the official Grok Build and Antigravity CLIs.
- `runs/` — created at runtime for per-job and per-recheck records. These records keep metadata and model scores. They do not store source full texts or secrets. This directory is gitignored. The worker deletes its own run JSON files within 30 days after the screening or recheck. It does not delete `legitimate-sources/` or other files.
- `legitimate-sources/` — optional local folder for copies Pal has legitimate access to. Name each file with the DOI, with `/` replaced by `_`, or with a slug of the title. Nothing in this folder is redistributed. This directory is gitignored.
- `launchd/hu.repozitorium.screening.plist.example` — example launchd job for the Mac mini. Copy it only when Pal asks to schedule the worker.

Do not commit screening tokens, downloaded papers, source copies, or CLI login files.

## Requirements

- Python 3 that can extract PDF text. The worker uses `pdftotext` when that command is on `PATH`. If `pdftotext` is missing, it uses PyMuPDF from the same Python interpreter. The Mac mini has neither `pdftotext` nor Homebrew. Its system Python 3.9 already has PyMuPDF 1.26.5, which extracted Hungarian `ő` and `ű` in testing. Check the interpreter with `/usr/bin/python3 -c "import fitz"`. If neither extractor is available, the worker stops and names the interpreter.
- Official Grok Build CLI at `~/.grok/bin/grok`, already signed in
- Official Antigravity CLI at `/Applications/Gemini.app/Contents/Helpers/agy`, already signed in
- Scientific Literature plugin v1.1.0, including the `citation-checker` skill, installed in Antigravity
- `uv` 0.14.0 on `~/.local/bin` (the worker adds that directory to the child `PATH`)
- Website base URL and `SCREENING_API_TOKEN`

The worker uses the CLIs' existing sign-in. It does not read, extract, or reuse login tokens.

## Models

- First screener: Grok 4.7, CLI model id `grok-4.7`. `grok --model grok-4.7-build` is rejected as an unknown model. `grok-4.7-build` appears only inside `modelUsage`.
- Second screener: Gemini Helium High, model `gemini-helium-high`
- Third model for disagreements: Gemini Neon High, model `gemini-4-neon-high`

The worker checks `agy login --status` and `agy usage --json` before an Antigravity call. The real usage JSON nests buckets under groups. The Gemini group is named `Gemini Models`, and its buckets are `Weekly Limit Remaining` (`gemini-weekly`) and `Five Hour Limit Remaining` (`gemini-5h`). The worker keeps the parent group name while reading those buckets. A Gemini bucket with remaining quota 0 leaves the paper pending. The separate `Claude and GPT models` group can be at 0 and does not block Gemini. Disabled buckets are ignored. `grok usage --json` currently exits with an error saying plan usage is not available there. The worker treats that message as an unavailable check, not as exhaustion, and continues with the subscription CLI. If a model call itself reports that the relevant quota is exhausted, the paper stays pending. The worker does not call the paid Gemini API or the NVIDIA API.

## Configuration

| Variable | Purpose |
| --- | --- |
| `REPOZITORIUM_BASE_URL` | Website base URL. Production: `https://repozitorium.hu`. |
| `SCREENING_API_TOKEN` | Bearer token for the screening API. |
| `OPENALEX_API_KEY`, `CORE_API_KEY` | Optional scholarly metadata and open-access full text. The citation-checker pre-pass also uses `OPENALEX_API_KEY` when it is set. |
| `CROSSREF_API_KEY`, `USER_EMAIL` | Optional values passed through to the citation-checker pre-pass when set. |
| `ANTIGRAVITY_CITATION_CHECKER_ENABLED` | Default `1`. Set `0` to skip the citation-checker pre-pass. |
| `ANTIGRAVITY_CITATION_CHECKER_TIMEOUT` | Citation-checker timeout in seconds. Default `1800`. |
| `ANTIGRAVITY_CITATION_CHECKER_MODEL` | Optional Antigravity model for the pre-pass. If unset, the skill uses its default tiers. |
| `CITATION_CHECKER_MODEL`, `CITATION_CHECKER_PARSE_MODEL`, `CITATION_CHECKER_COMPARE_MODEL`, `CITATION_CHECKER_DATACLASS_MODEL`, `CITATION_CHECKER_CLAIM_MODEL` | Optional skill-level model overrides passed through when set. |
| `GROK_BIN` | Default `~/.grok/bin/grok`. |
| `AGY_BIN` | Default `/Applications/Gemini.app/Contents/Helpers/agy`. |
| `SCREENING_MODEL_1` | Default `grok:grok-4.7`. |
| `SCREENING_MODEL_2` | Default `antigravity:gemini-helium-high`. |
| `SCREENING_MODEL_3` | Default `antigravity:gemini-4-neon-high`. |
| `SCREENING_WORK_DIR` | Runtime records. Default: `screening/runs`. |
| `SCREENING_LEGIT_SOURCES_DIR` | Legitimate local copies. Default: `screening/legitimate-sources`. |
| `SCREENING_POLL_SECONDS` | Poll interval for `loop`. Default `900`. |

Child CLI processes receive a reduced environment. The screening token is not passed to them. `$HOME/.local/bin` is added to `PATH` so `uv` can be found. When set, `OPENALEX_API_KEY`, `CROSSREF_API_KEY`, `USER_EMAIL`, and the `CITATION_CHECKER_*` model variables are passed through for the citation-checker skill.

## Commands

```bash
export REPOZITORIUM_BASE_URL=https://repozitorium.hu
export SCREENING_API_TOKEN=...

python3 screening/worker.py status
python3 screening/worker.py once
python3 screening/worker.py jobs
python3 screening/worker.py rechecks
python3 screening/worker.py loop
python3 screening/worker.py --regenerate-public-summary <paper_id>
python3 screening/worker.py --regenerate-public-summary <paper_id> --force
```

`--regenerate-public-summary` detects the language of the overall summary fields and, when needed, asks Gemini Helium High through `agy`, with Grok as fallback, to write a Hungarian `summary_hu` and an English `summary_en`. It does not use footnote remarks or concern lists as summary text, and it does not overwrite a non-empty `summary_hu` or `summary_en` unless `--force` is given. It does not change scores. `npm run translate-public-summaries` on the website server only copies summaries whose language is already clear; it does not translate.

Run only one worker at a time. A second process exits if another run holds the lock.

## CLI safety

Submitted papers are untrusted input. Each model call runs in an isolated temporary directory.

Grok is called with `--model grok-4.7`, `--prompt-file`, `--output-format json`, `--sandbox strict`, `--permission-mode dontAsk`, `--disable-web-search`, `--no-memory`, `--no-subagents`, `--max-turns 3`, and the disallowed-tools list. The screening rules and required JSON schema are prepended to the prompt file, because `grok-4.7` on Cursor-managed inference ignores `--system-prompt-file`. `GetMcpTools` is omitted because Grok 1.0.116 reports that it names no tool. `lsp` is omitted because that route has no equivalent tool. The other tool restrictions stay in place.

Antigravity is called with `--model`, `--mode plan`, `--sandbox`, `--disable-slash-commands`, `--output-format json`, and `--print-timeout 10m`. A warning said `--mode plan` has no effect while slash command expansion is disabled, though logs showed plan mode applied. Short prompts use the tested `--print` form. Longer prompts are sent on standard input so they stay within operating-system argument limits.

Scoring calls never pass `--always-approve` or `--dangerously-skip-permissions`. The citation-checker pre-pass is a separate headless `agy` run and does pass `--dangerously-skip-permissions`, `--mode auto`, and `--add-dir` for its artifact directory. It does not use `--mode plan`, `--sandbox`, or `--disable-slash-commands`. The worker validates that each scoring model returned complete JSON with the three scores from 1 to 10. If a model call exits non-zero or returns prose instead of JSON, the worker retries that call once and logs a short sanitized reason with the exit code and a brief stdout or stderr snippet. Temporary directories are deleted afterwards. After every call, successful or failed, the worker deletes the Grok session and Antigravity conversation created by that call. Antigravity cleanup uses `agy conversations clean --yes <id>`. The worker also removes the Grok `prompt_history.jsonl` and session folder that belong to that call's temporary directory, the Antigravity `brain/<id>` transcript folder, and that conversation's entry in `last_conversations.json`. Cleanup failures are logged without paper text.

These CLIs share storage with personal use. The worker does not rewrite `~/.grok/session_search.sqlite` or `conversation_summaries.db`, because changing those shared databases could damage unrelated conversations. After deletion, leftover bytes of the removed row can remain inside those database files. CLI logs may still contain conversation ids, but not the paper text. Credentials are not read or deleted.

## Mac mini schedule

When Pal asks to schedule the worker, copy the example plist to `~/Library/LaunchAgents/`, replace the token, then load it with `launchctl`. The example uses the Mac mini repository path `/Users/szilagyipal/repozitorium.hu` and starts `/usr/bin/python3`, which is the system Python that can load PyMuPDF. Before loading the job, confirm that interpreter with `/usr/bin/python3 -c "import fitz"`. If a different Python is required, change `ProgramArguments` to that interpreter. Do not install this on the GoDaddy account.

## What it does

1. Lists jobs from `GET /api/screening/jobs` and downloads each PDF from `GET /api/screening/jobs/:id/file`.
2. Runs the Antigravity `citation-checker` skill as a pre-pass on `manuscript.pdf` (Steps 0–3 only; the Citation Check Viewer is skipped). The skill writes `extraction.json`, `verification.json`, and, when checkable claims exist, `fact_check.json`. If this pre-pass fails or times out, the worker logs a warning and continues with the existing reference check.
3. Extracts text with `pdftotext` when available, otherwise with PyMuPDF, and takes the longer of the PDF references and the references supplied by the author. PDF references come from a References or Bibliography heading when one is present. If the paper cites only in numbered footnotes, the worker uses a conservative footnote fallback and keeps entries that look like real citations.
4. Resolves each reference by DOI, arXiv ID, or title search in OpenAlex, with Crossref as fallback.
5. Obtains a permitted copy from an open-access PDF, CORE open-access full text, or a legitimate local copy. Otherwise the reference is marked `unchecked`.
6. Sends the paper text, the evidence, and a concise citation-checker summary to Grok 4.7 and Gemini Helium High. The author-only analysis remains in Hungarian and should explain the citation-checker findings. An ECR/EBHT/EBHR report citation with an all-zero page placeholder such as `I-00000` is accepted practice and is not treated as a citation error. A CJEU case that is merely missing from Crossref or OpenAlex is recorded as not verifiable in those databases, not as accepted 00000 practice.
7. Submits each result to `POST /api/screening/jobs/:id/models`, including the compact `citation_checker` object. The website stores that object in `screening_results.findings_json` and shows it only on the author page `/account/papers/:id`. The website treats a difference of 3 or more points in any category as a substantial disagreement, combines scores by median, and refers unresolved cases to Pal. After each jobs run, the worker lists screening jobs again and logs any paper that is still queued, screening, or waiting for a third model.
8. If the job is `awaiting_third_model`, runs Gemini Neon High and submits it.
9. Rechecks published papers every three months for retractions, corrections, and later works with a near-identical title.

Only metadata about cited works is stored in results. Source full texts are not stored or submitted. Citation-checker evidence quotes are trimmed before they are stored.

## Known limitations

- There is no OCR. A scanned PDF with no extractable text is not screened.
- Later-plagiarism checks only look for later OpenAlex works with a near-identical title. They do not compare full texts.
- Only one worker should run at a time.
- The Mac mini launchd job must use a Python interpreter that can load PyMuPDF, unless `pdftotext` is installed later.
- Shared Grok and Antigravity databases can retain leftover bytes of a deleted screening conversation. The worker does not compact those databases.

See [METHODS.md](../METHODS.md) and [docs/SCREENING_API.md](../docs/SCREENING_API.md).
