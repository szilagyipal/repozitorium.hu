# Screening methods (DRAFT)

> **DRAFT — not final.** Decided method choices are listed first. The procedure below them is a proposal, except where it restates a decided rule.

## Decided method choices

- Screening checks every citation in the submitted paper for validity and academic integrity.
- The comparison set is the papers cited by the submission, where those papers are available under any licence.
- Sources may be open-access copies or sources the project has legitimate access to. Restricted copies are not redistributed, including in the published results.
- At least two AI models, chosen from the models available at the time, screen each paper.
- The rating has four parts: citation accuracy, originality, methodology, and an overall score.
- Citation accuracy, originality, and methodology are each scored from 1 to 10. The overall score is the average of those three scores.
- If the AI models disagree substantially, a third model is asked. If they still disagree, the paper is referred to the project owner for review.
- A difference of 3 or more points in any category between AI models is a substantial disagreement.
- The scores of the AI models are combined with the median for each category. For two values, the median is the average of the two. The overall score remains the average of the three category scores.
- Court of Justice of the EU case-law citations may use an all-zero ECR, EBHT, or EBHR page placeholder (`I-00000`, `II-0000`, `00000`, `p. I-00000`) when the judgment was already online but not yet published in the Reports. That placeholder is accepted citation practice. It is not an inaccurate, incomplete, or fabricated citation, and it does not lower the citation-accuracy score. The worker still checks the case by case number, name, and date where possible. If the citation-checker marks such a reference as a minor or major inconsistency only because of the zero placeholder, the worker downgrades that finding to a neutral accepted-practice status and excludes it from the error counts given to the scoring models. A CJEU case that is simply missing from Crossref or OpenAlex is not treated as accepted 00000 practice. It is kept as a neutral “not verifiable in Crossref/OpenAlex (case law)” status, unless there is a real discrepancy such as a wrong case number, party names, date, or a non-zero page number that contradicts other data.
- Results stay private until the author reviews them and confirms publication.
- Unpublished submissions are kept until the author deletes them.
- When an author deletes their account, all of their unpublished submissions are deleted.
- After publication, the paper is rechecked every three months for retractions, corrections, and later plagiarism of the paper, and the author is notified.
- After publication, the paper is also re-screened every three months as new LLMs or other artificial intelligence and superintelligence models become available.

## Implemented worker

The repository includes a screening worker in `screening/worker.py`. It uses the website screening API. The website remains the authority for disagreement, median combination, third-model requests, and referral to the project owner.

### Models and providers

The worker runs on Pal's Mac mini and asks two distinct models. If they disagree substantially, it asks a third model. The approved models are:

- First screener: Grok 4.7, CLI model id `grok-4.7`, through the official Grok Build CLI. The id `grok-4.7-build` is not accepted by `grok --model`.
- Second screener: Gemini Helium High, `gemini-helium-high`, through the official Antigravity CLI and Pal's Google AI Ultra subscription
- Third model: Gemini Neon High, `gemini-4-neon-high`, also through Antigravity

The worker uses only those subscription CLIs. It does not call the paid Gemini API or the NVIDIA API, and it does not fall back to another provider. If a quota is exhausted or a CLI fails, the paper stays pending for a later retry.

Scholarly metadata comes from OpenAlex, with Crossref as a fallback. Open-access full text may come from an OpenAlex open-access PDF or from CORE. Copies Pal has legitimate access to may be placed in a local folder that is not published.

Scholarly metadata comes from OpenAlex, with Crossref as a fallback. Open-access full text may come from an OpenAlex open-access PDF or from CORE. Copies Pal has legitimate access to may be placed in a local folder that is not published.

### Screening process

1. The worker lists queued jobs and downloads each private PDF through the screening API.
2. It runs the Antigravity citation-checker skill as a pre-pass. The skill checks whether cited works exist and whether attributed claims are supported. If the pre-pass fails, screening continues with the existing reference lookup.
3. It extracts text with `pdftotext` when that command is available, otherwise with PyMuPDF, and collects references from the PDF or from the references supplied by the author, using the longer list. If the PDF has no References or Bibliography heading, numbered footnote citations are used when they look like real sources.
4. It resolves each reference by DOI, arXiv ID, or title search, and records existence, match warnings, retractions, and corrections.
5. It obtains a permitted copy when one is available. A cited work without a permitted copy is marked unchecked, not invalid.
6. It sends the paper text, the evidence, and the citation-checker findings to the first two models and submits each model's scores and findings. The author-only free-text analysis is written in Hungarian. The scoring prompts and the citation-checker pre-pass tell the models that an ECR/EBHT/EBHR `00000` page placeholder is accepted practice.
7. If the website marks the job `awaiting_third_model`, the worker asks a third model and submits that result.
8. Results stay private until the author reviews them and confirms publication. The detailed citation-checker audit is shown only on the author's paper page.

The worker stores only metadata about cited works in the submitted findings. It does not store or submit source full texts.

### Quarterly rechecks

Every three months after publication, the worker can process due rechecks:

1. Download the published PDF.
2. Check the paper and its cited works in OpenAlex and Crossref for retractions and corrections, and look up the same DOIs in Paper Flags when a DOI is known.
3. Search OpenAlex for later works with a near-identical title.
4. Post the outcome. The website schedules the next recheck and notifies the author.

The decided rules also require re-screening every three months as new LLMs or other artificial intelligence and superintelligence models become available. The current worker still performs the retraction, correction, and later-copy checks above.

### Known limitations

- There is no OCR for scanned PDFs. A PDF with no extractable text is not screened.
- Later-plagiarism checks only find later works with a near-identical title. They do not compare full texts, and any candidate needs human review.
- Only one worker should run at a time.
- Quarterly re-screening with newly available LLMs or other artificial intelligence and superintelligence models is a decided rule and part of the author's consent. The current worker still performs the retraction, correction, and later-copy checks.

## Proposed procedure

This procedure is a proposal for review. Steps that restate a decided rule are marked as decided.

1. **Intake.** Record the submission, the author's consent, and the cited references. Keep the paper private.
2. **Reference resolution.** Identify each cited work and note whether a copy is available as open access or through legitimate access. Record cited works that cannot be accessed, and do not treat an unavailable source as a failed citation without saying so.
3. **Citation check.** Compare each citation with the cited work: whether the cited work exists, whether it supports the statement it is cited for, and whether later retractions or corrections affect it.
4. **Originality and methodology.** Assess originality against the cited literature that could be accessed, and assess whether the paper's methodology is described and applied consistently. These checks are limited by the sources that could be accessed.
5. **Two-model review.** Run the screening with at least two AI models and keep each model's findings.
6. **Disagreement.** Decided: a difference of 3 or more points in any category is a substantial disagreement. If the models disagree substantially, ask a third model, and refer the paper to the project owner if they still disagree.
7. **Scores.** Decided: give citation accuracy, originality, and methodology each a score from 1 to 10. Combine the models' scores with the median for each category. For two values, the median is the average of the two. The overall score is the average of the three category scores.
8. **Private report.** Give the author the four scores and the findings, including citations that could not be checked and why.
9. **Author confirmation.** Publish the paper and the results only if the author confirms. If the author does not confirm, the paper and results stay unpublished.
10. **Periodic recheck.** Every three months after publication, recheck for retractions, corrections, and later plagiarism of the paper, re-screen the paper as new LLMs or other artificial intelligence and superintelligence models become available, and notify the author.

## Limits to state with every result

- A score reflects an AI assessment, not a peer review and not a finding by a journal or institution.
- A citation that could not be checked because no permitted copy was available is reported as unchecked, not as invalid.
- Restricted source copies are not published or redistributed.
