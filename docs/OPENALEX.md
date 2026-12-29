# OpenAlex indexing and the OAI-PMH endpoint

OpenAlex has no write API. It indexes works from Crossref, DataCite, PubMed, and from repositories that expose metadata through OAI-PMH or that are listed in registries such as OpenDOAR.

repozitorium.hu therefore does not “push” papers into OpenAlex. It:

1. Asks the author for a separate, optional declaration before metadata are harvested.
2. Publishes an OAI-PMH 2.0 endpoint at `/oai` for papers whose authors gave that declaration.
3. Looks up published papers in OpenAlex by DOI, or by title, author, and year with a strict similarity threshold, and stores the matching `openalex_id`.

If a published paper has no DOI and the author consented to Zenodo registration, the repository mints a DOI through Zenodo and then includes that DOI in the harvest metadata.

## Author declaration

The declaration is optional and is not bundled with the required submission consents. Authors can give or withdraw it later on the paper page in their account. Each decision is stored with a timestamp and the text version, emailed to the author, and archived with the other consent records.

Only published papers with a current declaration appear in OAI-PMH. If a paper is withdrawn, or the author withdraws the declaration, the OAI record is kept as a deleted record (`deletedRecord=persistent`) with header `status="deleted"`. Incremental harvesters such as OpenAlex then drop the record. Keeping the bibliographic metadata with a withdrawal note would continue to expose a withdrawn paper, and a transient deleted-record policy would hide the deletion from a harvester that missed the deletion window.

## Endpoint

- Base URL: `https://repozitorium.hu/oai`
- Verbs: Identify, ListMetadataFormats, ListSets, ListIdentifiers, ListRecords, GetRecord
- HTTP methods: GET and POST (`application/x-www-form-urlencoded`)
- Metadata format: `oai_dc`
- Repository name: `repozitorium.hu`
- Admin email: `repozitorium@jovogazdasag.eu`
- Sets: ASCII slugs of the academic field (`Jogtudomány` → `jogtudomany`; `Jogtudomány, versenyjog` → `jogtudomany:versenyjog`). Empty fields use `egyeb`.
- Record metadata includes the landing page, the public PDF (`/papers/<id>/file` and `/papers/<id>/download`), DOI when present, ISO 639-1 language, keywords, CC BY 4.0, and the original publication citation and URL when those were stored.

Example:

```
https://repozitorium.hu/oai?verb=Identify
https://repozitorium.hu/oai?verb=ListRecords&metadataPrefix=oai_dc
https://repozitorium.hu/oai?verb=ListSets
```

The harvest responses do not depend on cookies, sessions, or the site language query parameter.

Public paper pages also include Highwire `citation_*` tags and Dublin Core meta tags so Google Scholar and harvesters can read the bibliographic record.

After deploying a version that changes OAI metadata, restart the app or run `npm run migrate`. Startup rebuilds harvest records from published papers so existing `oai_records` rows pick up slug `setSpec` values, ISO language codes, and full-text links. No schema migration is required for that refresh.

## Registering the endpoint

Registration is a manual step for the project owner. This repository does not register the endpoint.

OpenAlex registers repositories by email. After the live endpoint is valid:

1. Confirm that `https://repozitorium.hu/oai?verb=Identify` returns XML with the repository name, and that `https://repozitorium.hu/oai?verb=ListRecords&metadataPrefix=oai_dc` returns records.
2. Email [support@openalex.org](mailto:support@openalex.org) with the subject `Add my repository`, following [OpenAlex’s repository instructions](https://help.openalex.org/how-to/repositories). Include:
   - Repository name: `repozitorium.hu`
   - OAI-PMH endpoint URL: `https://repozitorium.hu/oai` (the base URL, not the homepage)
   - Set: omit this unless OpenAlex asks; the endpoint harvests the whole declared collection without a set filter
   - Three or four example DOIs of open-access articles in the repository
3. OpenAlex verifies the endpoint, adds it, and replies. Later harvest status is on the source’s Harvest tab.

OpenDOAR has paused new submissions and updates while the service is under review, with an update expected in January 2027. Do not wait on an OpenDOAR listing before emailing OpenAlex.

Until a paper is already in OpenAlex, the public page will not show an OpenAlex link even if the author gave the declaration.
