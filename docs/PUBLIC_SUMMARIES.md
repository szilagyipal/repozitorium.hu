# Hungarian public screening summaries

The public paper page shows a short screening summary. Hungarian is the default. If an English summary is stored, `?lang=en` shows that version and otherwise falls back to Hungarian.

New screenings ask the models for `summary_hu` and `summary_en`. The detailed analysis remains separate.

## Regenerating summaries for papers already screened

These commands do not change scores.

On the website server, copy existing stored summaries into `summary_hu` / `summary_en` when the language is already clear:

```bash
npm run translate-public-summaries
npm run translate-public-summaries -- r8085ec9108ca
```

On the Mac mini worker, regenerate one paper from stored findings:

```bash
python3 screening/worker.py --regenerate-public-summary r8085ec9108ca
```

The worker command reads the stored result through the screening API and writes the public summary fields back. It does not re-score the paper.
