'use strict';

const { cleanDoi } = require('./citations');

const VERSION = 'doi-1';
const DOI_PATTERN = /^10\.\d{4,9}\/\S+$/i;

const ZENODO_TEXT = {
  hu: 'Hozzájárulok, hogy ha a tanulmánynak nincs DOI száma, a közzététel után a repozitórium a Zenodón keresztül DOI-t regisztráljon, és ehhez a PDF-et és a metaadatokat CC BY 4.0 licenc alatt a Zenodón elhelyezze.',
  en: 'I consent that if this paper has no DOI, the repository will register a DOI through Zenodo after publication, and will deposit the PDF and metadata on Zenodo under CC BY 4.0.',
};

function isValidDoi(value) {
  const doi = cleanDoi(value);
  return Boolean(doi) && DOI_PATTERN.test(doi);
}

function zenodoConsentText(locale) {
  return locale === 'en' ? ZENODO_TEXT.en : ZENODO_TEXT.hu;
}

function readDoiDeclaration(body, locale) {
  const choice = String((body && body.doi_choice) || '').trim();
  if (choice !== 'has' && choice !== 'none') {
    return { ok: false, error: 'doiDeclarationRequired' };
  }
  if (choice === 'has') {
    const doi = cleanDoi(body && body.doi);
    if (!isValidDoi(doi)) return { ok: false, error: 'doiInvalid' };
    return {
      ok: true,
      choice: 'has_doi',
      doi,
      zenodoConsent: false,
      zenodoVersion: '',
      zenodoText: '',
    };
  }
  if (!body || body.consent_zenodo !== '1') {
    return { ok: false, error: 'zenodoConsentRequired' };
  }
  return {
    ok: true,
    choice: 'no_doi',
    doi: '',
    zenodoConsent: true,
    zenodoVersion: VERSION,
    zenodoText: zenodoConsentText(locale),
  };
}

module.exports = {
  VERSION,
  DOI_PATTERN,
  ZENODO_TEXT,
  isValidDoi,
  zenodoConsentText,
  readDoiDeclaration,
};
