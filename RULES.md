# Project rules (DRAFT)

> **DRAFT — not final.** This document records the project principles and the decisions made so far. Anything under **Proposed details** or **Open questions** has not been decided.

## 1. Purpose

repozitorium.hu is a website where academics upload their papers for an AI audit and rating. Screening checks the validity and academic integrity of the citations, and is also meant to safeguard the academic integrity of the author or authors in the future.

This repository is the main hub for the website. The rules and methods of the project are published here so that anyone can inspect them.

## 2. Decided rules

### Scope and language

- The website supports Hungarian and English.
- The repository accepts papers from all academic fields.
- Submitting and publishing papers is free for everyone.
- Anyone who verifies their email address may register and submit a paper.

### Consent and publication

- Before submitting, authors must acknowledge the privacy notice and give consent.
- The submitter must declare that they are entitled to upload or deposit the paper in the repository and to make it publicly available under CC BY 4.0. This includes holding the necessary rights, or the publisher's or journal's policy permitting deposit of that version, and no third-party rights preventing it.
- The submitter must confirm that all co-authors agreed to screening, AI training, and publication.
- As part of the submission consent, authors expressly allow:
  - publication of the screening results;
  - upload of the paper to AI models for comparison and screening;
  - use of uploaded papers by AI providers to train their models;
  - regular three-month re-screening of the paper as new LLMs or other artificial intelligence and superintelligence models become available, in addition to rechecks for retractions, corrections, and later plagiarism.
- A paper and its screening results become public only after the author has reviewed the private results and confirmed publication.
- After publication, the scores are public. The detailed AI-generated analysis remains available only to the author unless the author chooses to make it public.
- Authors are told that a Creative Commons Attribution 4.0 (CC BY 4.0) licence cannot be revoked for copies that readers have already downloaded.

### Licence and identifiers

- All published papers use the Creative Commons Attribution licence (CC BY 4.0).
- Before submitting, the author must declare whether the paper already has a DOI.
- If the paper has a DOI, the author must enter a valid DOI, and the site displays that DOI.
- If the paper has no DOI, the author must consent to DOI registration through Zenodo, including deposit of the PDF and metadata on Zenodo under CC BY 4.0. A paper without a DOI cannot be submitted without that consent.
- After the author confirms publication, a paper with no DOI and with that consent receives a DOI through Zenodo. Zenodo is operated by CERN and funded by the EU OpenAIRE project. The minted DOI is stored on the paper and shown wherever existing DOIs appear.

### Screening and scores

- Screening checks all citations in a paper for validity and academic integrity.
- Screening is done against the papers that the submitted paper cites, where those papers are available under any licence.
- Copies used for screening are open-access copies, plus sources the project has legitimate access to. Restricted copies are not redistributed.
- Each paper is screened by at least two AI models, chosen from the models available.
- The AI rating is presented as separate scores for citation accuracy, originality, and methodology, plus an overall score.
- Citation accuracy, originality, and methodology are each scored from 1 to 10.
- The overall score is the average of those three scores.
- If the AI models disagree substantially, a third model is asked. If they still disagree, the paper is referred to the project owner for review.
- A difference of 3 or more points in any category between AI models is a substantial disagreement.
- The scores of the AI models are combined with the median for each category. For two values, the median is the average of the two. The overall score remains the average of the three category scores.
- An ECR, EBHT, or EBHR report citation with an all-zero page placeholder, such as `[2009] ECR I-00000`, `EBHT I-00000`, `EBHR I-00000`, `ECR II-0000`, or `p. I-00000`, is accepted practice for a Court of Justice, General Court, or Civil Service Tribunal judgment that was already available online before it received a Reports page number. Screening must not treat that placeholder as an inaccurate, incomplete, or fabricated citation, and must not lower the citation-accuracy score for it. The case should still be checked by case number, name, and date, for example `C-xxx/yy` or ECLI, where possible. A Court of Justice citation that is simply absent from Crossref or OpenAlex is not an error merely for that reason, because case law is often not indexed there. Such a reference is recorded as not verifiable in those databases, unless a real discrepancy is found in the case number, party names, date, or a non-zero page number.

### After publication

- Published papers are rechecked every three months for retractions, corrections, and later plagiarism of the paper.
- Published papers are also re-screened every three months as new LLMs or other artificial intelligence and superintelligence models become available.
- The author is notified of the outcome of these rechecks.
- If an author withdraws a published paper, the paper and its results are removed, and a notice that the paper was withdrawn remains.
- Withdrawal is reported to the connected repositories: the OAI-PMH record is marked deleted, and a Zenodo record, if one exists, is updated to mark the paper withdrawn and to point to the withdrawal notice.

### Retention and account deletion

- Unpublished submissions are kept until the author deletes them.
- Published papers are kept until they are withdrawn.
- Withdrawal notices are kept indefinitely.
- When an author deletes their account, all of their unpublished submissions are deleted.
- When an author deletes their account, they choose whether to keep or withdraw their published papers.
- Registration privacy acknowledgements and per-paper submission declarations are kept permanently. They are not deleted by retention cleanup, account deletion, or paper withdrawal.
- A readable copy of each registration privacy acknowledgement and each per-paper submission declaration is emailed to the user and archived.
- Expired sessions and verification or other email links are deleted within 30 days after they expire.
- Website application activity and audit records are deleted after 1 year.
- Screening worker work files are deleted within 30 days after the screening or recheck. Only the worker's own run files are deleted.

### Accounts, notifications, and public profiles

- Authors can register an account and see their own papers and the outcome of the screening.
- Verification emails and author notifications are sent from the project address repozitorium@jovogazdasag.eu.
- Production mail is sent through Microsoft Graph over HTTPS, and only from repozitorium@jovogazdasag.eu.
- An author may have a public profile showing their name, MTMT number and link, ORCID, and faculty affiliation.
- The email address on a public profile is optional.

### Data protection

- The data controller is DENTAL-PANNONIA Zrt.
- The privacy contact is repozitorium@jovogazdasag.eu.
- Authors must acknowledge the privacy notice and give consent before submitting.
- The website is to comply with the relevant EU regulations.
- Pal approved the privacy terms. The approved privacy notice and consent texts are not stored in this public repository.

### Infrastructure

- The domain repozitorium.hu is registered at Rackhost.
- The website is hosted on GoDaddy Web Hosting (cPanel). `repozitorium.hu` is an addon domain there, with document root `public_html/repozitorium.hu`.
- Cloudflare is the DNS provider. HTTPS now works on `repozitorium.hu` and `www.repozitorium.hu`.
- Papers are hosted on Google Drive at the start. The Drive storage stays private; the website is what makes a published paper downloadable.
- The website uploads papers to Google Drive with the project owner's authorized personal Google account, `szilagyipal@gmail.com`, through OAuth. A service account is not used, because it generally cannot upload files into a personal Drive.
- Drive access uses the `drive.file` scope. The website stores papers in private folders created by the app under `A REPOZITORIUM`.
- The Google OAuth app is in production, and Drive authorization has been renewed.
- This GitHub repository, containing the rules and methods, is public.

## 3. Proposed details

These are proposals only. They are not decided.

- **Download and citation.** A published paper page would offer a download, a citation option, and a suggested reference, including export formats such as EndNote and RIS, and the DOI when one exists. The presentation would follow the example of SSRN.
- **Drive organisation.** A separate folder for each paper and its versions would be created once papers exist.
- **Screening operation.** Submissions would be organised by the Academic Repository service, which may use other AI models directly, through other applications, or on the project owner's computers.
- **Score presentation.** The four scores would be shown together, with a short explanation of what each score means.
- **Withdrawal notice.** The public notice would state that the paper was withdrawn, without keeping the paper file or the screening results available.

## 4. Open questions

- Whether permission for AI providers to train on uploaded papers should be a separate, optional consent.
