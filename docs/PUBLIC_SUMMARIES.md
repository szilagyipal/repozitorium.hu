# Hungarian public screening summaries

The public paper page shows a short screening summary. Hungarian is the default. If an English summary is stored, `?lang=en` shows that version and otherwise falls back to Hungarian.

New screenings ask the models for `summary_hu` and `summary_en`. The detailed analysis remains separate.

## Regenerating summaries for papers already screened

These commands do not change scores.

On the website server, copy existing stored summaries into `summary_hu` / `summary_en` only when the language is already clear. This script does not translate. It never writes English text into `summary_hu`. If a stored `summary_hu` is English, the script moves that text to `summary_en` when `summary_en` is empty, and reports that the paper still needs a Hungarian summary:

```bash
npm run translate-public-summaries
npm run translate-public-summaries -- r8085ec9108ca
```

On the Mac mini worker, regenerate one paper from stored findings and summaries:

```bash
python3 screening/worker.py --regenerate-public-summary r8085ec9108ca
python3 screening/worker.py --regenerate-public-summary r8085ec9108ca --force
```

The worker command reads the stored result through the screening API, detects the language of the overall `summary`, `summary_hu`, and `summary_en` fields, and translates only when needed. It does not take summary text from footnote remarks or concern lists. Language detection uses Hungarian diacritics and Hungarian versus English stopwords; the English article `a` is not treated as Hungarian. A non-empty `summary_hu` or `summary_en` is left unchanged unless `--force` is given. The worker asks Gemini Helium High through `agy`, with Grok 4.7 as fallback, and writes a real Hungarian `summary_hu` plus an English `summary_en`. It does not re-score the paper and does not change any scores.
