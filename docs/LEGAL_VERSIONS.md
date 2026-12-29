# Privacy notice and consent versions

Pal approved the privacy terms. The approved privacy notice and submission consent texts are not stored in this public repository.

The website loads the current texts from server paths:

- `PRIVACY_NOTICE_HU_PATH`
- `PRIVACY_NOTICE_EN_PATH`
- `CONSENT_TEXT_HU_PATH`
- `CONSENT_TEXT_EN_PATH`

Set `PRIVACY_NOTICE_VERSION`, `PRIVACY_NOTICE_DATE`, and `CONSENT_VERSION` to the values of the texts currently in use. The privacy page displays the privacy notice version and date. Each consent record stores the privacy notice version, the consent version, and the time of consent. A change to the submission consent, including the author's deposit declaration or the DOI and Zenodo declaration, needs a new `CONSENT_VERSION`. Older consent records keep the version stored when they were given. The privacy notice version stays unchanged unless that notice itself changes.

## Keeping earlier versions

When a text changes:

1. Copy the previous Hungarian and English files to a private archive outside this repository, using the version in the filename. Example: `privacy-notice.hu.2026-12-27.md`.
2. Put the new texts in the configured server paths.
3. Update `PRIVACY_NOTICE_VERSION`, `PRIVACY_NOTICE_DATE`, and `CONSENT_VERSION`.
4. Keep the archived files for as long as any consent record still refers to that version.

A consent record can then be matched to the archived text with the stored version. Do not commit these texts or the archive to the public repository.

Consent and declaration records are kept permanently, so keep every archived legal version for as long as the service operates. Each registration and each paper submission also stores a copy of the accepted text with the consent record, emails that copy to the user, and writes archive files when `CONSENT_ARCHIVE_DIR` or `CONSENT_ARCHIVE_DRIVE_FOLDER_ID` is set.
