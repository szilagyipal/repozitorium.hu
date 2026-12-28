'use strict';

const dns = require('dns').promises;
const http = require('http');
const https = require('https');
const net = require('net');
const { URL } = require('url');

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_MAX_HTML_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_PDF_BYTES = 25 * 1024 * 1024;

class SafeFetchError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
}

function inCidr4(ip, cidr) {
  const [base, bitsRaw] = cidr.split('/');
  const bits = Number(bitsRaw);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

function expandIpv6(ip) {
  const lower = ip.toLowerCase();
  if (lower.includes('.')) {
    const lastColon = lower.lastIndexOf(':');
    const ipv4 = lower.slice(lastColon + 1);
    if (net.isIP(ipv4) === 4) {
      const parts = ipv4.split('.').map(Number);
      const mapped = `${((parts[0] << 8) + parts[1]).toString(16)}:${((parts[2] << 8) + parts[3]).toString(16)}`;
      return expandIpv6(`${lower.slice(0, lastColon)}:${mapped}`);
    }
  }
  const [head, tail] = lower.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = tail ? tail.split(':') : [];
  const missing = 8 - headParts.length - tailParts.length;
  const filled = [...headParts, ...Array(Math.max(missing, 0)).fill('0'), ...tailParts];
  return filled.map((part) => part.padStart(4, '0')).join(':');
}

function ipv6StartsWith(ip, prefix, bits) {
  const expanded = expandIpv6(ip);
  const prefixExpanded = expandIpv6(prefix.includes('::') ? prefix : prefix);
  const hex = expanded.replaceAll(':', '');
  const prefixHex = prefixExpanded.replaceAll(':', '');
  const nibbleCount = Math.ceil(bits / 4);
  return hex.slice(0, nibbleCount) === prefixHex.slice(0, nibbleCount);
}

function isBlockedIp(ip) {
  const version = net.isIP(ip);
  if (version === 4) {
    return (
      inCidr4(ip, '0.0.0.0/8') ||
      inCidr4(ip, '10.0.0.0/8') ||
      inCidr4(ip, '100.64.0.0/10') ||
      inCidr4(ip, '127.0.0.0/8') ||
      inCidr4(ip, '169.254.0.0/16') ||
      inCidr4(ip, '172.16.0.0/12') ||
      inCidr4(ip, '192.168.0.0/16') ||
      inCidr4(ip, '192.0.0.0/24') ||
      inCidr4(ip, '192.0.2.0/24') ||
      inCidr4(ip, '198.51.100.0/24') ||
      inCidr4(ip, '203.0.113.0/24') ||
      inCidr4(ip, '198.18.0.0/15') ||
      inCidr4(ip, '224.0.0.0/4') ||
      inCidr4(ip, '240.0.0.0/4') ||
      ip === '169.254.169.254' ||
      ip === '169.254.170.2'
    );
  }
  if (version === 6) {
    const expanded = expandIpv6(ip);
    if (expanded === '0000:0000:0000:0000:0000:0000:0000:0001') return true;
    if (expanded === '0000:0000:0000:0000:0000:0000:0000:0000') return true;
    if (ipv6StartsWith(ip, 'fc00::', 7)) return true;
    if (ipv6StartsWith(ip, 'fe80::', 10)) return true;
    if (ipv6StartsWith(ip, 'ff00::', 8)) return true;
    if (expanded.startsWith('0000:0000:0000:0000:0000:ffff:')) {
      const mapped = expanded.slice(-9).split(':');
      const ipv4 = `${parseInt(mapped[0].slice(0, 2), 16)}.${parseInt(mapped[0].slice(2), 16)}.${parseInt(mapped[1].slice(0, 2), 16)}.${parseInt(mapped[1].slice(2), 16)}`;
      return isBlockedIp(ipv4);
    }
    if (expanded.startsWith('0064:ff9b:')) return true;
    return false;
  }
  return true;
}

function parseHttpUrl(raw) {
  let parsed;
  try {
    parsed = new URL(String(raw || '').trim());
  } catch {
    throw new SafeFetchError('invalid_url', 'The URL is invalid');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SafeFetchError('blocked_protocol', 'Only http and https URLs are allowed');
  }
  if (parsed.username || parsed.password) {
    throw new SafeFetchError('blocked_credentials', 'URLs with credentials are not allowed');
  }
  if (!parsed.hostname) {
    throw new SafeFetchError('invalid_url', 'The URL is missing a host');
  }
  return parsed;
}

async function defaultLookup(hostname) {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => entry.address);
}

async function resolvePublicAddresses(hostname, lookup) {
  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new SafeFetchError('blocked_address', 'The address is not allowed');
    }
    return [hostname];
  }
  let addresses;
  try {
    addresses = await lookup(hostname);
  } catch {
    throw new SafeFetchError('dns_failed', 'The host could not be resolved');
  }
  if (!addresses.length) {
    throw new SafeFetchError('dns_failed', 'The host could not be resolved');
  }
  for (const address of addresses) {
    if (isBlockedIp(address)) {
      throw new SafeFetchError('blocked_address', 'The address is not allowed');
    }
  }
  return addresses;
}

function createPinnedLookup(addresses) {
  const records = (Array.isArray(addresses) ? addresses : [addresses])
    .filter(Boolean)
    .map((address) => ({ address: String(address), family: net.isIP(address) }));
  return function pinnedLookup(_hostname, options, callback) {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    } else if (typeof options === 'number') {
      options = { family: options };
    }
    const opts = options || {};
    if (!records.length || records.some((entry) => !entry.family || isBlockedIp(entry.address))) {
      const err = new Error('The address is not allowed');
      err.code = 'blocked_address';
      callback(err);
      return;
    }
    const wantedFamily = opts.family === 4 || opts.family === 6 ? opts.family : 0;
    const matched = wantedFamily ? records.filter((entry) => entry.family === wantedFamily) : records;
    const usable = matched.length ? matched : records;
    // Node.js 20+ Happy Eyeballs / autoSelectFamily calls custom lookup with
    // `{ all: true }` and expects `callback(null, [{ address, family }, ...])`.
    if (opts.all) {
      callback(
        null,
        usable.map((entry) => ({ address: entry.address, family: entry.family }))
      );
      return;
    }
    callback(null, usable[0].address, usable[0].family);
  };
}

function requestOnce({ url, addresses, timeoutMs, maxBytes, headers }) {
  const parsed = parseHttpUrl(url);
  const lib = parsed.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        servername: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: {
          'user-agent': 'repozitorium.hu-importer/0.1 (mailto:repozitorium@jovogazdasag.eu)',
          accept: '*/*',
          ...headers,
        },
        lookup: createPinnedLookup(addresses),
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            req.destroy();
            reject(new SafeFetchError('too_large', 'The response is too large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            buffer: Buffer.concat(chunks),
            url,
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new SafeFetchError('timeout', 'The request timed out'));
    });
    req.on('error', (err) => {
      reject(err instanceof SafeFetchError ? err : new SafeFetchError('fetch_failed', err.message));
    });
    req.end();
  });
}

function createSafeFetcher(options = {}) {
  const lookup = options.lookup || defaultLookup;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects == null ? DEFAULT_MAX_REDIRECTS : options.maxRedirects;
  const maxHtmlBytes = options.maxHtmlBytes || DEFAULT_MAX_HTML_BYTES;
  const maxPdfBytes = options.maxPdfBytes || DEFAULT_MAX_PDF_BYTES;
  const requestImpl = options.requestImpl || requestOnce;

  async function fetchUrl(rawUrl, fetchOptions = {}) {
    let current = parseHttpUrl(rawUrl).toString();
    const maxBytes = fetchOptions.maxBytes || maxHtmlBytes;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const parsed = parseHttpUrl(current);
      const addresses = await resolvePublicAddresses(parsed.hostname, lookup);
      const response = await requestImpl({
        url: parsed.toString(),
        addresses,
        timeoutMs,
        maxBytes,
        headers: fetchOptions.headers || {},
      });
      const status = response.status;
      if (status >= 300 && status < 400 && response.headers.location) {
        if (hop === maxRedirects) {
          throw new SafeFetchError('too_many_redirects', 'Too many redirects');
        }
        current = new URL(response.headers.location, parsed).toString();
        parseHttpUrl(current);
        continue;
      }
      return {
        ...response,
        finalUrl: parsed.toString(),
        contentType: String(response.headers['content-type'] || ''),
      };
    }
    throw new SafeFetchError('too_many_redirects', 'Too many redirects');
  }

  return {
    fetchUrl,
    maxHtmlBytes,
    maxPdfBytes,
    timeoutMs,
    maxRedirects,
  };
}

module.exports = {
  SafeFetchError,
  isBlockedIp,
  parseHttpUrl,
  resolvePublicAddresses,
  createPinnedLookup,
  createSafeFetcher,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_MAX_HTML_BYTES,
  DEFAULT_MAX_PDF_BYTES,
};
