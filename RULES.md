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
- As part of the submission consent, authors expressly allow:
  - publication of the screening results;
  - upload of the paper to AI models for comparison and screening;
  - use of uploaded papers by AI providers to train their models.
- A paper and its screening results become public only after the author has reviewed the private results and confirmed publication.
- Authors are told that a Creative Commons Attribution 4.0 (CC BY 4.0) licence cannot be revoked for copies that readers have already downloaded.

### Licence and identifiers

- All published papers use the Creative Commons Attribution licence (CC BY 4.0).
- The site displays a DOI only when the paper already has one. It does not register new DOIs.

### Screening

- Screening checks all citations in a paper for validity and academic integrity.
- Screening is done against the papers that the submitted paper cites, where those papers are available under any licence.
- Copies used for screening are open-access copies, plus sources the project has legitimate access to. Restricted copies are not redistributed.
- Each paper is screened by at least two AI models, chosen from the models available.
- The AI rating is presented as separate scores for citation accuracy, originality, and methodology, plus an overall score.

### After publication

- Published papers are rechecked every three months for retractions, corrections, and later plagiarism of the paper.
- The author is notified of the outcome of these rechecks.
- If an author withdraws a published paper, the paper and its results are removed, and a notice that the paper was withdrawn remains.

### Accounts, notifications, and public profiles

- Authors can register an account and see their own papers and the outcome of the screening.
- Verification emails and author notifications are sent from the project address repozitorium@jovogazdasag.eu.
- An author may have a public profile showing their name, MTMT number and link, ORCID, and faculty affiliation.
- The email address on a public profile is optional.

### Data protection

- The data controller is DENTAL-PANNONIA Zrt.
- Authors must acknowledge the privacy notice and give consent before submitting.
- The website is to comply with the relevant EU regulations.

### Infrastructure

- The domain repozitorium.hu is registered at Rackhost.
- The website is to be hosted on GoDaddy Web Hosting (cPanel).
- Cloudflare is to be the DNS provider.
- Papers are hosted on Google Drive at the start. The Drive storage stays private; the website is what makes a published paper downloadable.
- This GitHub repository, containing the rules and methods, is public.

## 3. Proposed details

These are proposals only. They are not decided.

- **Download and citation.** A published paper page would offer a download, a citation option, and a suggested reference, including export formats such as EndNote and RIS, and the DOI when one exists. The presentation would follow the example of SSRN.
- **Drive organisation.** Papers would be kept in private folders for new submissions, papers awaiting the author's confirmation, published papers, and withdrawn papers, with a separate folder for each paper and its versions once papers exist.
- **Screening operation.** Submissions would be organised by the Academic Repository service, which may use other AI models directly, through other applications, or on the project owner's computers.
- **Score presentation.** The four scores would be shown together, with a short explanation of what each score means. The numeric scale is not decided.
- **Withdrawal notice.** The public notice would state that the paper was withdrawn, without keeping the paper file or the screening results available.

## 4. Open questions

- The numeric scale and the wording used for the four scores.
- How disagreements between the AI models used on the same paper are resolved.
- How long unpublished submissions and account data are kept.
- The exact text of the privacy notice and of the submission consent.
- When the domain's nameservers should be switched to Cloudflare, after the GoDaddy hosting address is known.
