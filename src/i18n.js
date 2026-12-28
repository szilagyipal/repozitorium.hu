'use strict';

const fs = require('fs');
const path = require('path');

const catalogs = {
  hu: JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'hu.json'), 'utf8')),
  en: JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'en.json'), 'utf8')),
};

function normalizeLocale(value) {
  return value === 'en' ? 'en' : 'hu';
}

function t(locale, key, vars = {}) {
  const lang = normalizeLocale(locale);
  const table = catalogs[lang] || catalogs.hu;
  let text = table[key] || catalogs.hu[key] || key;
  for (const [name, value] of Object.entries(vars)) {
    text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}

module.exports = { t, normalizeLocale, catalogs };
