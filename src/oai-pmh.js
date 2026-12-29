'use strict';

const { query } = require('./db');
const { authorList, formatDate, cleanDoi } = require('./citations');

const IDENTIFIER_PREFIX = 'oai:repozitorium.hu:';
const SET_SPEC_PATTERN = /^[A-Za-z0-9\-_.!~*'()]+(?::[A-Za-z0-9\-_.!~*'()]+)*$/;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const SECOND_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;
const DEFAULT_SET_SPEC = 'egyeb';
const DEFAULT_SET_NAME = 'Egyéb';
const TOKEN_TTL_MS = 60 * 60 * 1000;
const IGNORED_QUERY_KEYS = new Set(['lang']);

const LANGUAGE_TO_ISO = {
  en: 'en',
  eng: 'en',
  english: 'en',
  angol: 'en',
  hu: 'hu',
  hun: 'hu',
  hungarian: 'hu',
  magyar: 'hu',
  de: 'de',
  deu: 'de',
  ger: 'de',
  german: 'de',
  nemet: 'de',
  fr: 'fr',
  fra: 'fr',
  fre: 'fr',
  french: 'fr',
  francia: 'fr',
  es: 'es',
  spa: 'es',
  spanish: 'es',
  spanyol: 'es',
  it: 'it',
  ita: 'it',
  italian: 'it',
  olasz: 'it',
  la: 'la',
  lat: 'la',
  latin: 'la',
  pl: 'pl',
  pol: 'pl',
  polish: 'pl',
  lengyel: 'pl',
  ro: 'ro',
  ron: 'ro',
  rum: 'ro',
  romanian: 'ro',
  roman: 'ro',
  sk: 'sk',
  slk: 'sk',
  slo: 'sk',
  slovak: 'sk',
  szlovak: 'sk',
  cs: 'cs',
  ces: 'cs',
  cze: 'cs',
  czech: 'cs',
  cseh: 'cs',
  hr: 'hr',
  hrv: 'hr',
  croatian: 'hr',
  horvat: 'hr',
  sr: 'sr',
  srp: 'sr',
  serbian: 'sr',
  szerb: 'sr',
  sl: 'sl',
  slv: 'sl',
  slovenian: 'sl',
  szloven: 'sl',
  uk: 'uk',
  ukr: 'uk',
  ukrainian: 'uk',
  ukran: 'uk',
  ru: 'ru',
  rus: 'ru',
  russian: 'ru',
  orosz: 'ru',
  zh: 'zh',
  zho: 'zh',
  chi: 'zh',
  chinese: 'zh',
  kinai: 'zh',
  ja: 'ja',
  jpn: 'ja',
  japanese: 'ja',
  japan: 'ja',
};

const VERB_ARGS = {
  Identify: [],
  ListMetadataFormats: ['identifier'],
  ListSets: ['resumptionToken'],
  ListIdentifiers: ['metadataPrefix', 'from', 'until', 'set', 'resumptionToken'],
  ListRecords: ['metadataPrefix', 'from', 'until', 'set', 'resumptionToken'],
  GetRecord: ['identifier', 'metadataPrefix'],
};

function xmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sqlDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function oaiDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function identifierFor(publicId) {
  return `${IDENTIFIER_PREFIX}${publicId}`;
}

function publicIdFromIdentifier(identifier) {
  const raw = String(identifier || '');
  if (!raw.startsWith(IDENTIFIER_PREFIX)) return '';
  return raw.slice(IDENTIFIER_PREFIX.length);
}

function foldAccents(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/á/gi, 'a')
    .replace(/é/gi, 'e')
    .replace(/í/gi, 'i')
    .replace(/[óöő]/gi, 'o')
    .replace(/[úüű]/gi, 'u');
}

function slugPart(value) {
  const folded = foldAccents(value)
    .toLowerCase()
    .replace(/[^a-z0-9\-_.!~*'()]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return folded;
}

function setSpecFromField(field) {
  const raw = String(field || '').trim();
  if (!raw) return DEFAULT_SET_SPEC;
  const parts = raw
    .split(/[,;/|]+/)
    .map((part) => slugPart(part))
    .filter(Boolean);
  if (!parts.length) return DEFAULT_SET_SPEC;
  return parts.join(':');
}

function setNameFromField(field) {
  const raw = String(field || '').trim();
  return raw || DEFAULT_SET_NAME;
}

function parentSetSpecs(setSpec) {
  const parts = String(setSpec || '')
    .split(':')
    .filter(Boolean);
  const specs = [];
  for (let i = 1; i < parts.length; i += 1) {
    specs.push(parts.slice(0, i).join(':'));
  }
  return specs;
}

function languageToIso(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const key = foldAccents(raw)
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (LANGUAGE_TO_ISO[key]) return LANGUAGE_TO_ISO[key];
  if (/^[a-z]{2}$/.test(key)) return key;
  return '';
}

function splitKeywords(value) {
  return String(value || '')
    .split(/[,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function looksLikeWorkingPaper(paper) {
  const haystack = `${paper.title || ''} ${paper.source_citation || ''} ${paper.abstract || ''}`;
  return /working\s*paper|m[uű]helytanulm[aá]ny|discussion\s*paper/i.test(haystack);
}

function parseMetadata(record) {
  if (!record) return {};
  if (record.metadata_json && typeof record.metadata_json === 'object') return record.metadata_json;
  try {
    return JSON.parse(record.metadata_json || '{}');
  } catch {
    return {};
  }
}

function appBase(config) {
  return String(config.appUrl || '').replace(/\/$/, '');
}

function oaiBase(config) {
  return `${appBase(config)}/oai`;
}

function metadataFromPaper(config, paper) {
  const authors = authorList(paper);
  const publicId = paper.public_id;
  const landing = `${appBase(config)}/papers/${publicId}`;
  const pdfUrl = `${landing}/file`;
  const downloadUrl = `${landing}/download`;
  const doi = cleanDoi(paper.doi);
  const field = String(paper.academic_field || '').trim();
  const setSpec = setSpecFromField(field);
  return {
    title: paper.title || '',
    authors,
    abstract: paper.abstract || '',
    doi,
    date: formatDate(paper.published_at || paper.updated_at || paper.created_at),
    identifier: landing,
    pdfUrl: paper.storage_key ? pdfUrl : '',
    downloadUrl: paper.storage_key ? downloadUrl : '',
    hasPdf: Boolean(paper.storage_key),
    setSpec,
    setName: setNameFromField(field),
    academicField: field,
    keywords: splitKeywords(paper.keywords),
    language: languageToIso(paper.paper_language),
    sourceUrl: String(paper.source_url || '').trim(),
    sourceCitation: String(paper.source_citation || '').trim(),
    type: looksLikeWorkingPaper(paper) ? 'workingPaper' : 'article',
    publisher: 'repozitorium.hu',
  };
}

function metadataChanged(previous, next) {
  return JSON.stringify(previous || {}) !== JSON.stringify(next || {});
}

async function upsertPublishedRecord(config, paper) {
  if (!paper || paper.status !== 'published' || !paper.openalex_declaration) {
    await markDeletedIfPresent(paper && paper.public_id);
    return;
  }
  const metadata = metadataFromPaper(config, paper);
  const existing = await query(`SELECT * FROM oai_records WHERE public_id = :id`, { id: paper.public_id });
  const previous = existing[0] ? parseMetadata(existing[0]) : null;
  const contentChanged =
    !existing[0] ||
    existing[0].status !== 'published' ||
    existing[0].set_spec !== metadata.setSpec ||
    metadataChanged(previous, metadata);
  const datestamp = contentChanged ? new Date() : existing[0].datestamp;
  await query(
    `INSERT INTO oai_records (public_id, identifier, datestamp, status, set_spec, metadata_json)
     VALUES (:public_id, :identifier, :datestamp, 'published', :set_spec, :metadata)
     ON DUPLICATE KEY UPDATE datestamp = VALUES(datestamp), status = 'published',
       set_spec = VALUES(set_spec), metadata_json = VALUES(metadata_json)`,
    {
      public_id: paper.public_id,
      identifier: identifierFor(paper.public_id),
      datestamp,
      set_spec: metadata.setSpec,
      metadata: JSON.stringify(metadata),
    }
  );
}

async function markDeletedIfPresent(publicId) {
  if (!publicId) return;
  const rows = await query(`SELECT public_id, status FROM oai_records WHERE public_id = :id`, { id: publicId });
  if (!rows[0] || rows[0].status === 'deleted') return;
  await query(`UPDATE oai_records SET status = 'deleted', datestamp = :now WHERE public_id = :id`, {
    id: publicId,
    now: new Date(),
  });
}

async function refreshHarvestRecords(config) {
  const papers = await query(`SELECT * FROM papers`);
  const seen = new Set();
  for (const paper of papers) {
    seen.add(paper.public_id);
    if (paper.status === 'published' && paper.openalex_declaration) {
      await upsertPublishedRecord(config, paper);
    } else {
      await markDeletedIfPresent(paper.public_id);
    }
  }
  const records = await query(`SELECT public_id FROM oai_records WHERE status = 'published'`);
  for (const record of records) {
    if (!seen.has(record.public_id)) await markDeletedIfPresent(record.public_id);
  }
}

function firstValue(value) {
  if (Array.isArray(value)) return { repeated: true, value: String(value[0] || '') };
  if (value == null) return { repeated: false, value: '' };
  return { repeated: false, value: String(value) };
}

function collectArgs(rawQuery) {
  const source = rawQuery && typeof rawQuery === 'object' ? rawQuery : {};
  const args = {};
  const repeated = [];
  const unknown = [];
  for (const [key, raw] of Object.entries(source)) {
    if (IGNORED_QUERY_KEYS.has(key)) continue;
    const parsed = firstValue(raw);
    if (parsed.repeated) repeated.push(key);
    args[key] = parsed.value;
  }
  return { args, repeated, unknown, keys: Object.keys(args) };
}

function isValidDay(value) {
  const match = DAY_PATTERN.exec(value);
  if (!match) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isValidSecond(value) {
  const match = SECOND_PATTERN.exec(value);
  if (!match) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && oaiDate(date) === value;
}

function parseDatestampArg(value) {
  if (!value) return { ok: true, granularity: '', instant: null, endOfDay: null };
  if (isValidDay(value)) {
    return {
      ok: true,
      granularity: 'day',
      instant: new Date(`${value}T00:00:00Z`),
      endOfDay: new Date(`${value}T23:59:59Z`),
    };
  }
  if (isValidSecond(value)) {
    const instant = new Date(value);
    return { ok: true, granularity: 'second', instant, endOfDay: instant };
  }
  return { ok: false };
}

function errorXml(code, message) {
  return `<error code="${xmlEscape(code)}">${xmlEscape(message)}</error>`;
}

function wrap(config, requestAttrs, inner, { omitRequestAttrs = false } = {}) {
  const base = oaiBase(config);
  const attrs = omitRequestAttrs
    ? ''
    : Object.entries(requestAttrs || {})
        .filter(([, value]) => value)
        .map(([key, value]) => ` ${key}="${xmlEscape(value)}"`)
        .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://www.openarchives.org/OAI/2.0/ http://www.openarchives.org/OAI/2.0/OAI-PMH.xsd">
  <responseDate>${oaiDate(new Date())}</responseDate>
  <request${attrs}>${xmlEscape(base)}</request>
  ${inner}
</OAI-PMH>
`;
}

function encodeToken(payload) {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeToken(token) {
  try {
    return JSON.parse(Buffer.from(String(token), 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function dcElements(meta) {
  const lines = [];
  const push = (tag, value) => {
    if (value) lines.push(`        <dc:${tag}>${xmlEscape(value)}</dc:${tag}>`);
  };
  push('title', meta.title);
  for (const author of meta.authors || []) push('creator', author);
  if (meta.academicField) push('subject', meta.academicField);
  for (const keyword of meta.keywords || []) push('subject', keyword);
  push('description', meta.abstract);
  push('publisher', meta.publisher || 'repozitorium.hu');
  push('date', meta.date);
  push('type', 'Text');
  if (meta.type === 'workingPaper') {
    push('type', 'workingPaper');
    push('type', 'info:eu-repo/semantics/workingPaper');
  } else if (meta.type === 'article') {
    push('type', 'info:eu-repo/semantics/article');
  }
  push('type', 'info:eu-repo/semantics/openAccess');
  if (meta.hasPdf) push('format', 'application/pdf');
  push('identifier', meta.identifier);
  if (meta.pdfUrl) push('identifier', meta.pdfUrl);
  if (meta.downloadUrl && meta.downloadUrl !== meta.pdfUrl) push('identifier', meta.downloadUrl);
  if (meta.doi) {
    push('identifier', `https://doi.org/${meta.doi}`);
    push('identifier', `info:doi/${meta.doi}`);
  }
  if (meta.sourceCitation) push('source', meta.sourceCitation);
  if (meta.language) push('language', meta.language);
  if (meta.sourceUrl) push('relation', meta.sourceUrl);
  push('rights', 'https://creativecommons.org/licenses/by/4.0/');
  push('rights', 'CC BY 4.0');
  return lines.join('\n');
}

function recordHeader(record) {
  const deleted = record.status === 'deleted';
  const setSpec = record.set_spec && SET_SPEC_PATTERN.test(record.set_spec) ? record.set_spec : setSpecFromField(record.set_spec);
  return `<header${deleted ? ' status="deleted"' : ''}>
      <identifier>${xmlEscape(record.identifier)}</identifier>
      <datestamp>${xmlEscape(oaiDate(record.datestamp))}</datestamp>
      ${setSpec ? `<setSpec>${xmlEscape(setSpec)}</setSpec>` : ''}
    </header>`;
}

function dcRecord(record) {
  const meta = parseMetadata(record);
  const header = recordHeader(record);
  if (record.status === 'deleted') return `<record>${header}</record>`;
  return `<record>
    ${header}
    <metadata>
      <oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/"
                 xmlns:dc="http://purl.org/dc/elements/1.1/"
                 xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                 xsi:schemaLocation="http://www.openarchives.org/OAI/2.0/oai_dc/ http://www.openarchives.org/OAI/2.0/oai_dc.xsd">
${dcElements(meta)}
      </oai_dc:dc>
    </metadata>
  </record>`;
}

function pageSizeOf(config) {
  const size = Number(config && config.oai && config.oai.pageSize);
  return Number.isInteger(size) && size > 0 ? size : 50;
}

async function listRecords({ from, until, set, offset, pageSize }) {
  const clauses = [];
  const params = {};
  if (from) {
    clauses.push('datestamp >= :from');
    params.from = sqlDateTime(from.instant);
  }
  if (until) {
    clauses.push('datestamp <= :until');
    params.until = sqlDateTime(until.granularity === 'day' ? until.endOfDay : until.instant);
  }
  if (set) {
    clauses.push('(set_spec = :set OR set_spec LIKE :child)');
    params.set = set;
    params.child = `${set}:%`;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await query(`SELECT * FROM oai_records ${where} ORDER BY datestamp, public_id`, params);
  return { rows, slice: rows.slice(offset, offset + pageSize), total: rows.length };
}

async function repositoryHasSets() {
  const rows = await query(`SELECT public_id FROM oai_records WHERE set_spec <> '' LIMIT 1`);
  return Boolean(rows[0]);
}

async function listSetCatalog() {
  const rows = await query(`SELECT set_spec, metadata_json FROM oai_records WHERE set_spec <> ''`);
  const catalog = new Map();
  for (const row of rows) {
    const spec = SET_SPEC_PATTERN.test(row.set_spec) ? row.set_spec : setSpecFromField(row.set_spec);
    if (!spec) continue;
    const meta = parseMetadata(row);
    if (!catalog.has(spec)) {
      catalog.set(spec, meta.setName || setNameFromField(meta.academicField || spec));
    }
    const parents = parentSetSpecs(spec);
    const fieldParts = String(meta.academicField || meta.setName || '')
      .split(/[,;/|]+/)
      .map((part) => part.trim())
      .filter(Boolean);
    parents.forEach((parent, index) => {
      if (!catalog.has(parent)) catalog.set(parent, fieldParts[index] || parent);
    });
  }
  return [...catalog.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([setSpec, setName]) => ({ setSpec, setName }));
}

function requestAttrsFrom(args) {
  return {
    verb: args.verb,
    identifier: args.identifier,
    metadataPrefix: args.metadataPrefix,
    from: args.from,
    until: args.until,
    set: args.set,
    resumptionToken: args.resumptionToken,
  };
}

function bad(config, code, message) {
  const omit = code === 'badVerb' || code === 'badArgument';
  return wrap(config, {}, errorXml(code, message), { omitRequestAttrs: omit });
}

function allowedUnknown(verb, keys) {
  const allowed = new Set(['verb', ...(VERB_ARGS[verb] || [])]);
  return keys.filter((key) => !allowed.has(key));
}

async function handleOai(config, rawQuery) {
  const collected = collectArgs(rawQuery);
  const args = {
    verb: collected.args.verb || '',
    identifier: collected.args.identifier || '',
    metadataPrefix: collected.args.metadataPrefix || '',
    from: collected.args.from || '',
    until: collected.args.until || '',
    set: collected.args.set || '',
    resumptionToken: collected.args.resumptionToken || '',
    offset: 0,
  };

  if (!args.verb || collected.repeated.includes('verb')) {
    return bad(config, 'badVerb', args.verb ? 'Repeated verb argument' : 'Missing verb');
  }
  if (!VERB_ARGS[args.verb]) {
    return bad(config, 'badVerb', 'Unknown verb');
  }
  if (collected.repeated.length) {
    return bad(config, 'badArgument', 'Repeated argument');
  }
  if (allowedUnknown(args.verb, collected.keys).length) {
    return bad(config, 'badArgument', 'Illegal argument');
  }

  const requestArgs = { ...args };
  const exclusive = ['identifier', 'metadataPrefix', 'from', 'until', 'set'].filter((key) => args[key]);
  if (args.resumptionToken) {
    if (!['ListSets', 'ListIdentifiers', 'ListRecords'].includes(args.verb) || exclusive.length) {
      return bad(config, 'badArgument', 'resumptionToken is exclusive');
    }
    const token = decodeToken(args.resumptionToken);
    if (!token || token.verb !== args.verb || (token.expires && Date.now() > token.expires)) {
      return wrap(
        config,
        { verb: args.verb, resumptionToken: args.resumptionToken },
        errorXml('badResumptionToken', 'Invalid resumption token')
      );
    }
    args.metadataPrefix = token.metadataPrefix || '';
    args.from = token.from || '';
    args.until = token.until || '';
    args.set = token.set || '';
    args.offset = Number(token.offset) || 0;
  }

  const fromParsed = parseDatestampArg(args.from);
  const untilParsed = parseDatestampArg(args.until);
  if (args.from && !fromParsed.ok) return bad(config, 'badArgument', 'Invalid from datestamp');
  if (args.until && !untilParsed.ok) return bad(config, 'badArgument', 'Invalid until datestamp');
  if (args.from && args.until && fromParsed.granularity !== untilParsed.granularity) {
    return bad(config, 'badArgument', 'from and until must use the same granularity');
  }
  if (args.from && args.until) {
    const fromInstant = fromParsed.instant;
    const untilInstant = untilParsed.granularity === 'day' ? untilParsed.endOfDay : untilParsed.instant;
    if (fromInstant > untilInstant) return bad(config, 'badArgument', 'from must be less than or equal to until');
  }
  if (args.set && !SET_SPEC_PATTERN.test(args.set)) {
    return bad(config, 'badArgument', 'Invalid setSpec');
  }

  const pageSize = pageSizeOf(config);

  switch (args.verb) {
    case 'Identify': {
      const earliest = await query(`SELECT MIN(datestamp) AS earliest FROM oai_records`);
      const earliestStamp = earliest[0] && earliest[0].earliest ? oaiDate(earliest[0].earliest) : oaiDate(new Date());
      const sample = await query(`SELECT identifier FROM oai_records ORDER BY datestamp, public_id LIMIT 1`);
      const sampleIdentifier = (sample[0] && sample[0].identifier) || `${IDENTIFIER_PREFIX}sample`;
      return wrap(
        config,
        { verb: 'Identify' },
        `<Identify>
    <repositoryName>${xmlEscape(config.oai.repositoryName)}</repositoryName>
    <baseURL>${xmlEscape(oaiBase(config))}</baseURL>
    <protocolVersion>2.0</protocolVersion>
    <adminEmail>${xmlEscape(config.oai.adminEmail)}</adminEmail>
    <earliestDatestamp>${xmlEscape(earliestStamp)}</earliestDatestamp>
    <deletedRecord>persistent</deletedRecord>
    <granularity>YYYY-MM-DDThh:mm:ssZ</granularity>
    <description>
      <oai-identifier xmlns="http://www.openarchives.org/OAI/2.0/oai-identifier"
                      xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                      xsi:schemaLocation="http://www.openarchives.org/OAI/2.0/oai-identifier http://www.openarchives.org/OAI/2.0/oai-identifier.xsd">
        <scheme>oai</scheme>
        <repositoryIdentifier>repozitorium.hu</repositoryIdentifier>
        <delimiter>:</delimiter>
        <sampleIdentifier>${xmlEscape(sampleIdentifier)}</sampleIdentifier>
      </oai-identifier>
    </description>
  </Identify>`
      );
    }
    case 'ListMetadataFormats': {
      if (args.identifier) {
        const publicId = publicIdFromIdentifier(args.identifier);
        const rows = publicId ? await query(`SELECT * FROM oai_records WHERE public_id = :id`, { id: publicId }) : [];
        if (!rows[0]) {
          return wrap(
            config,
            { verb: 'ListMetadataFormats', identifier: args.identifier },
            errorXml('idDoesNotExist', 'Unknown identifier')
          );
        }
      }
      return wrap(
        config,
        { verb: 'ListMetadataFormats', identifier: args.identifier },
        `<ListMetadataFormats>
    <metadataFormat>
      <metadataPrefix>oai_dc</metadataPrefix>
      <schema>http://www.openarchives.org/OAI/2.0/oai_dc.xsd</schema>
      <metadataNamespace>http://www.openarchives.org/OAI/2.0/oai_dc/</metadataNamespace>
    </metadataFormat>
  </ListMetadataFormats>`
      );
    }
    case 'ListSets': {
      if (!(await repositoryHasSets())) {
        return wrap(config, { verb: 'ListSets' }, errorXml('noSetHierarchy', 'This repository has no sets'));
      }
      const sets = await listSetCatalog();
      const slice = sets.slice(args.offset, args.offset + pageSize);
      const nextOffset = args.offset + pageSize;
      const token = resumptionMarkup({
        needed: sets.length > pageSize,
        complete: nextOffset >= sets.length,
        token: encodeToken({
          verb: 'ListSets',
          offset: nextOffset,
          expires: Date.now() + TOKEN_TTL_MS,
        }),
        completeListSize: sets.length,
        cursor: args.offset,
        resumed: Boolean(args.resumptionToken),
      });
      return wrap(
        config,
        { verb: 'ListSets', resumptionToken: args.resumptionToken },
        `<ListSets>
    ${slice
      .map(
        (set) => `<set>
      <setSpec>${xmlEscape(set.setSpec)}</setSpec>
      <setName>${xmlEscape(set.setName)}</setName>
    </set>`
      )
      .join('\n    ')}
    ${token}
  </ListSets>`
      );
    }
    case 'ListIdentifiers':
    case 'ListRecords': {
      if (!args.metadataPrefix) {
        return bad(config, 'badArgument', 'metadataPrefix is required');
      }
      if (args.metadataPrefix !== 'oai_dc') {
        return wrap(
          config,
          requestAttrsFrom(requestArgs),
          errorXml('cannotDisseminateFormat', 'Only oai_dc is supported')
        );
      }
      if (args.set && !(await repositoryHasSets())) {
        return wrap(config, requestAttrsFrom(requestArgs), errorXml('noSetHierarchy', 'This repository has no sets'));
      }
      const listed = await listRecords({
        from: args.from ? fromParsed : null,
        until: args.until ? untilParsed : null,
        set: args.set,
        offset: args.offset,
        pageSize,
      });
      if (!listed.total) {
        return wrap(config, requestAttrsFrom(requestArgs), errorXml('noRecordsMatch', 'No matching records'));
      }
      if (args.offset >= listed.total) {
        return wrap(
          config,
          requestAttrsFrom(requestArgs),
          errorXml('badResumptionToken', 'Invalid resumption token')
        );
      }
      const items = listed.slice
        .map((record) => {
          if (args.verb === 'ListRecords') return dcRecord(record);
          return recordHeader(record);
        })
        .join('\n');
      const nextOffset = args.offset + pageSize;
      const token = resumptionMarkup({
        needed: listed.total > pageSize,
        complete: nextOffset >= listed.total,
        token: encodeToken({
          verb: args.verb,
          metadataPrefix: args.metadataPrefix,
          from: args.from,
          until: args.until,
          set: args.set,
          offset: nextOffset,
          expires: Date.now() + TOKEN_TTL_MS,
        }),
        completeListSize: listed.total,
        cursor: args.offset,
        resumed: Boolean(args.resumptionToken),
      });
      return wrap(config, requestAttrsFrom(requestArgs), `<${args.verb}>${items}${token}</${args.verb}>`);
    }
    case 'GetRecord': {
      if (!args.identifier || !args.metadataPrefix) {
        return bad(config, 'badArgument', 'identifier and metadataPrefix are required');
      }
      if (args.metadataPrefix !== 'oai_dc') {
        return wrap(
          config,
          { verb: 'GetRecord', identifier: args.identifier, metadataPrefix: args.metadataPrefix },
          errorXml('cannotDisseminateFormat', 'Only oai_dc is supported')
        );
      }
      const publicId = publicIdFromIdentifier(args.identifier);
      const rows = publicId ? await query(`SELECT * FROM oai_records WHERE public_id = :id`, { id: publicId }) : [];
      if (!rows[0]) {
        return wrap(
          config,
          { verb: 'GetRecord', identifier: args.identifier, metadataPrefix: args.metadataPrefix },
          errorXml('idDoesNotExist', 'Unknown identifier')
        );
      }
      return wrap(
        config,
        { verb: 'GetRecord', identifier: args.identifier, metadataPrefix: args.metadataPrefix },
        `<GetRecord>${dcRecord(rows[0])}</GetRecord>`
      );
    }
    default: {
      const exhaustive = args.verb;
      return bad(config, 'badVerb', `Unknown verb ${exhaustive}`);
    }
  }
}

function resumptionMarkup({ needed, complete, token, completeListSize, cursor, resumed }) {
  if (!needed) return '';
  if (complete && resumed) {
    return `<resumptionToken completeListSize="${completeListSize}" cursor="${cursor}"></resumptionToken>`;
  }
  if (complete) return '';
  return `<resumptionToken completeListSize="${completeListSize}" cursor="${cursor}">${xmlEscape(token)}</resumptionToken>`;
}

module.exports = {
  handleOai,
  upsertPublishedRecord,
  markDeletedIfPresent,
  refreshHarvestRecords,
  identifierFor,
  metadataFromPaper,
  setSpecFromField,
  languageToIso,
  xmlEscape,
};
