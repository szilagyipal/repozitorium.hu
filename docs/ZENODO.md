# Zenodo DOI registration

If a paper has no DOI, the author must consent to DOI registration through Zenodo before submission. After the author confirms publication, the repository:

1. Creates a Zenodo deposition.
2. Uploads the PDF.
3. Sets metadata: title, creators with ORCID where known, abstract, publication date, publication type, `cc-by-4.0`, keywords, and a related identifier for the repozitorium.hu landing page.
4. Publishes the deposition, stores the minted DOI and Zenodo record id, and shows that DOI on the paper page, in citation exports, in `citation_doi`, and in OAI `dc:identifier`.

Minting runs only for a published paper, only with that consent, and only once. Failures are stored on the paper as `zenodo_status=failed` and appear on `/operator` and `GET /api/screening/repository-status`. The app retries failed minting at startup and every 15 minutes.

Set `ZENODO_TOKEN`. Optional: `ZENODO_SANDBOX=1` or `ZENODO_BASE_URL`.

When a published paper is withdrawn, connected repositories are notified. The OAI-PMH record becomes a persistent deleted record. If a Zenodo record exists, its metadata are updated to mark the paper withdrawn and to point to the withdrawal notice. Zenodo DOIs cannot be deleted. If a record must be removed, the project owner can ask Zenodo support at [https://zenodo.org/support](https://zenodo.org/support) and quote the DOI and record id.

Every notification is logged in `repository_notifications`.
