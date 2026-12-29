# OpenAlex indexing and the OAI-PMH endpoint

OpenAlex has no write API. It indexes works from Crossref, DataCite, PubMed, and from repositories that expose metadata through OAI-PMH or that are listed in registries such as OpenDOAR.

repozitorium.hu therefore does not “push” papers into OpenAlex. It:

1. Asks the author for a separate, optional declaration before metadata are harvested.
2. Publishes an OAI-PMH 2.0 endpoint at `/oai` for papers whose authors gave that declaration.
3. Looks up published papers in OpenAlex by DOI, or by title, author, and year with a strict similarity threshold, and stores the matching `openalex_id`.

The repository does not mint DOIs.

## Author declaration

The declaration is optional and is not bundled with the required submission consents. Authors can give or withdraw it later on the paper page in their account. Each decision is stored with a timestamp and the text version, emailed to the author, and archived with the other consent records.

Only published papers with a current declaration appear in OAI-PMH. If a paper is withdrawn, or the author withdraws the declaration, the OAI record is kept as a deleted record (`deletedRecord=persistent`).

## Endpoint

- Base URL: `https://repozitorium.hu/oai`
- Verbs: Identify, ListMetadataFormats, ListSets, ListIdentifiers, ListRecords, GetRecord
- Metadata format: `oai_dc`
- Repository name: `repozitorium.hu`
- Admin email: `repozitorium@jovogazdasag.eu`

Example:

```
https://repozitorium.hu/oai?verb=Identify
https://repozitorium.hu/oai?verb=ListRecords&metadataPrefix=oai_dc
```

Public paper pages also include Highwire `citation_*` tags and Dublin Core meta tags so Google Scholar and harvesters can read the bibliographic record.

## Registering the endpoint

Registration is a manual step for the project owner. This repository does not register the endpoint.

After the site is live:

1. Confirm that `https://repozitorium.hu/oai?verb=Identify` returns the repository name and admin email.
2. Optionally list the repository in [OpenDOAR](https://v2.sherpa.ac.uk/opendoar/) with the OAI base URL.
3. Ask OpenAlex, through its current repository or source channels, to harvest `https://repozitorium.hu/oai`. OpenAlex decides independently whether and when to index the records.

Until a paper is already in OpenAlex, the public page will not show an OpenAlex link even if the author gave the declaration.
