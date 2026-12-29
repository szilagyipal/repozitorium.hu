'use strict';

const { query } = require('./db');
const { authorList, formatDate } = require('./citations');

const PAGE_SIZE = 50;
const IDENTIFIER_PREFIX = 'oai:repozitorium.hu:';

function xmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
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

function metadataFromPaper(config, paper) {
  const authors = authorList(paper);
  return {
    title: paper.title,
    authors,
    abstract: paper.abstract,
    doi: paper.doi || '',
    date: formatDate(paper.published_at || paper.updated_at || paper.created_at),
    identifier: `${String(config.appUrl || '').replace(/\/$/, '')}/papers/${paper.public_id}`,
    setSpec: paper.academic_field || '',
    language: paper.paper_language || '',
  };
}

async function upsertPublishedRecord(config, paper) {
  if (!paper || paper.status !== 'published' || !paper.openalex_declaration) {
    await markDeletedIfPresent(paper && paper.public_id);
    return;
  }
  const metadata = metadataFromPaper(config, paper);
  await query(
    `INSERT INTO oai_records (public_id, identifier, datestamp, status, set_spec, metadata_json)
     VALUES (:public_id, :identifier, :datestamp, 'published', :set_spec, :metadata)
     ON DUPLICATE KEY UPDATE datestamp = VALUES(datestamp), status = 'published',
       set_spec = VALUES(set_spec), metadata_json = VALUES(metadata_json)`,
    {
      public_id: paper.public_id,
      identifier: identifierFor(paper.public_id),
      datestamp: paper.updated_at || paper.published_at || new Date(),
      set_spec: metadata.setSpec,
      metadata: JSON.stringify(metadata),
    }
  );
}

async function markDeletedIfPresent(publicId) {
  if (!publicId) return;
  const rows = await query(`SELECT public_id FROM oai_records WHERE public_id = :id`, { id: publicId });
  if (!rows[0]) return;
  await query(`UPDATE oai_records SET status = 'deleted', datestamp = :now WHERE public_id = :id`, {
    id: publicId,
    now: new Date(),
  });
}

function parseArgs(query) {
  const verb = String(query.verb || '');
  return {
    verb,
    identifier: query.identifier ? String(query.identifier) : '',
    metadataPrefix: query.metadataPrefix ? String(query.metadataPrefix) : '',
    from: query.from ? String(query.from) : '',
    until: query.until ? String(query.until) : '',
    set: query.set ? String(query.set) : '',
    resumptionToken: query.resumptionToken ? String(query.resumptionToken) : '',
  };
}

function errorXml(code, message) {
  return `<error code="${xmlEscape(code)}">${xmlEscape(message)}</error>`;
}

function wrap(config, requestAttrs, inner) {
  const base = `${String(config.appUrl || '').replace(/\/$/, '')}/oai`;
  const attrs = Object.entries(requestAttrs)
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

function dcRecord(record) {
  const meta = typeof record.metadata_json === 'string' ? JSON.parse(record.metadata_json) : record.metadata_json;
  const deleted = record.status === 'deleted';
  const header = `<header${deleted ? ' status="deleted"' : ''}>
      <identifier>${xmlEscape(record.identifier)}</identifier>
      <datestamp>${xmlEscape(oaiDate(record.datestamp))}</datestamp>
      ${record.set_spec ? `<setSpec>${xmlEscape(record.set_spec)}</setSpec>` : ''}
    </header>`;
  if (deleted) return `<record>${header}</record>`;
  const creators = (meta.authors || []).map((author) => `<dc:creator>${xmlEscape(author)}</dc:creator>`).join('');
  return `<record>
    ${header}
    <metadata>
      <oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/"
                 xmlns:dc="http://purl.org/dc/elements/1.1/"
                 xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                 xsi:schemaLocation="http://www.openarchives.org/OAI/2.0/oai_dc/ http://www.openarchives.org/OAI/2.0/oai_dc.xsd">
        <dc:title>${xmlEscape(meta.title)}</dc:title>
        ${creators}
        <dc:description>${xmlEscape(meta.abstract)}</dc:description>
        <dc:identifier>${xmlEscape(meta.identifier)}</dc:identifier>
        ${meta.doi ? `<dc:identifier>https://doi.org/${xmlEscape(String(meta.doi).replace(/^https?:\/\/doi.org\//, ''))}</dc:identifier>` : ''}
        <dc:date>${xmlEscape(meta.date)}</dc:date>
        <dc:type>Text</dc:type>
        ${meta.language ? `<dc:language>${xmlEscape(meta.language)}</dc:language>` : ''}
        <dc:rights>CC BY 4.0</dc:rights>
      </oai_dc:dc>
    </metadata>
  </record>`;
}

async function listRecords({ from, until, set, offset }) {
  const clauses = [];
  const params = {};
  if (from) {
    clauses.push('datestamp >= :from');
    params.from = from.length === 10 ? `${from} 00:00:00` : from.replace('T', ' ').replace('Z', '');
  }
  if (until) {
    clauses.push('datestamp <= :until');
    params.until = until.length === 10 ? `${until} 23:59:59` : until.replace('T', ' ').replace('Z', '');
  }
  if (set) {
    clauses.push('set_spec = :set');
    params.set = set;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await query(`SELECT * FROM oai_records ${where} ORDER BY datestamp, public_id`, params);
  return { rows, slice: rows.slice(offset, offset + PAGE_SIZE), total: rows.length };
}

async function handleOai(config, rawQuery) {
  const args = parseArgs(rawQuery);
  const exclusive = ['identifier', 'metadataPrefix', 'from', 'until', 'set'].filter((key) => rawQuery[key]);
  if (!args.verb) {
    return wrap(config, {}, errorXml('badVerb', 'Missing verb'));
  }

  if (args.resumptionToken) {
    if (exclusive.length || Object.keys(rawQuery).some((key) => !['verb', 'resumptionToken'].includes(key))) {
      return wrap(config, { verb: args.verb }, errorXml('badArgument', 'resumptionToken is exclusive'));
    }
    const token = decodeToken(args.resumptionToken);
    if (!token || token.verb !== args.verb) {
      return wrap(config, { verb: args.verb, resumptionToken: args.resumptionToken }, errorXml('badResumptionToken', 'Invalid resumption token'));
    }
    args.metadataPrefix = token.metadataPrefix || '';
    args.from = token.from || '';
    args.until = token.until || '';
    args.set = token.set || '';
    args.offset = Number(token.offset) || 0;
  } else {
    args.offset = 0;
  }

  switch (args.verb) {
    case 'Identify': {
      if (exclusive.length || args.resumptionToken) {
        return wrap(config, { verb: 'Identify' }, errorXml('badArgument', 'Identify takes no extra arguments'));
      }
      const earliest = await query(`SELECT MIN(datestamp) AS earliest FROM oai_records`);
      const earliestStamp = earliest[0] && earliest[0].earliest ? oaiDate(earliest[0].earliest) : oaiDate(new Date());
      return wrap(
        config,
        { verb: 'Identify' },
        `<Identify>
    <repositoryName>${xmlEscape(config.oai.repositoryName)}</repositoryName>
    <baseURL>${xmlEscape(`${String(config.appUrl || '').replace(/\/$/, '')}/oai`)}</baseURL>
    <protocolVersion>2.0</protocolVersion>
    <adminEmail>${xmlEscape(config.oai.adminEmail)}</adminEmail>
    <earliestDatestamp>${xmlEscape(earliestStamp)}</earliestDatestamp>
    <deletedRecord>persistent</deletedRecord>
    <granularity>YYYY-MM-DDThh:mm:ssZ</granularity>
  </Identify>`
      );
    }
    case 'ListMetadataFormats': {
      if (args.identifier) {
        const publicId = publicIdFromIdentifier(args.identifier);
        const rows = publicId ? await query(`SELECT * FROM oai_records WHERE public_id = :id`, { id: publicId }) : [];
        if (!rows[0]) {
          return wrap(config, { verb: 'ListMetadataFormats', identifier: args.identifier }, errorXml('idDoesNotExist', 'Unknown identifier'));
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
      const rows = await query(`SELECT DISTINCT set_spec FROM oai_records WHERE set_spec <> '' ORDER BY set_spec`);
      if (!rows.length) {
        return wrap(config, { verb: 'ListSets' }, errorXml('noSetHierarchy', 'This repository has no sets'));
      }
      return wrap(
        config,
        { verb: 'ListSets' },
        `<ListSets>
    ${rows.map((row) => `<set><setSpec>${xmlEscape(row.set_spec)}</setSpec><setName>${xmlEscape(row.set_spec)}</setName></set>`).join('\n    ')}
  </ListSets>`
      );
    }
    case 'ListIdentifiers':
    case 'ListRecords': {
      if (!args.metadataPrefix) {
        return wrap(config, { verb: args.verb }, errorXml('badArgument', 'metadataPrefix is required'));
      }
      if (args.metadataPrefix !== 'oai_dc') {
        return wrap(config, { verb: args.verb, metadataPrefix: args.metadataPrefix }, errorXml('cannotDisseminateFormat', 'Only oai_dc is supported'));
      }
      const listed = await listRecords(args);
      if (!listed.total) {
        return wrap(config, { verb: args.verb, metadataPrefix: args.metadataPrefix }, errorXml('noRecordsMatch', 'No matching records'));
      }
      const items = listed.slice
        .map((record) => {
          if (args.verb === 'ListRecords') return dcRecord(record);
          const deleted = record.status === 'deleted' ? ' status="deleted"' : '';
          return `<header${deleted}><identifier>${xmlEscape(record.identifier)}</identifier><datestamp>${xmlEscape(oaiDate(record.datestamp))}</datestamp>${
            record.set_spec ? `<setSpec>${xmlEscape(record.set_spec)}</setSpec>` : ''
          }</header>`;
        })
        .join('\n');
      const nextOffset = args.offset + PAGE_SIZE;
      const token =
        nextOffset < listed.total
          ? `<resumptionToken>${xmlEscape(
              encodeToken({
                verb: args.verb,
                metadataPrefix: args.metadataPrefix,
                from: args.from,
                until: args.until,
                set: args.set,
                offset: nextOffset,
              })
            )}</resumptionToken>`
          : '';
      return wrap(
        config,
        {
          verb: args.verb,
          metadataPrefix: args.metadataPrefix,
          from: args.from,
          until: args.until,
          set: args.set,
          resumptionToken: args.resumptionToken,
        },
        `<${args.verb}>${items}${token}</${args.verb}>`
      );
    }
    case 'GetRecord': {
      if (!args.identifier || !args.metadataPrefix) {
        return wrap(config, { verb: 'GetRecord' }, errorXml('badArgument', 'identifier and metadataPrefix are required'));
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
    default:
      return wrap(config, { verb: args.verb }, errorXml('badVerb', 'Unknown verb'));
  }
}

module.exports = {
  handleOai,
  upsertPublishedRecord,
  markDeletedIfPresent,
  identifierFor,
  metadataFromPaper,
};
