'use strict';

const VERSION = 'openalex-1';

const TEXT = {
  hu: 'Hozzájárulok, hogy a tanulmány metaadatai (cím, szerzők, absztrakt, DOI, link) nyilvánosan elérhetők legyenek az OpenAlex és más tudományos indexek számára (OAI-PMH), és hogy a repozitórium a tanulmányt az OpenAlex meglévő rekordjaival összekapcsolja.',
  en: 'I consent to the paper metadata (title, authors, abstract, DOI, link) being made publicly available to OpenAlex and other scholarly indexes (OAI-PMH), and to the repository linking the paper to existing OpenAlex records.',
};

function declarationText(locale) {
  return locale === 'en' ? TEXT.en : TEXT.hu;
}

function declarationRecord(locale, accepted) {
  return {
    accepted: Boolean(accepted),
    version: VERSION,
    text: declarationText(locale),
  };
}

module.exports = { VERSION, TEXT, declarationText, declarationRecord };
