'use strict';

// Pulls the latest published Loto result from La Libanaise des Jeux.
// There is no official public JSON API, so we read the server-rendered
// results page and parse it. The page prints, in order:
//   "Results of Draw <NNNN> On <DD/MM/YYYY>"  followed by the 6 main
//   numbers and then the additional number.
//
// Parsing is text-based and deliberately tolerant: if LLDJ changes their
// markup, only the small extraction step below needs adjusting.

const RESULTS_URL = 'https://www.lldj.com/en/LatestResults/Loto';

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')      // drop tags, keeping word boundaries
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

// Given the page text, extract the latest draw.
function parseLatest(text) {
  const header = /Results?\s+of\s+Draw\s+(\d{3,5})\s+On\s+(\d{2})\/(\d{2})\/(\d{4})/i.exec(text);
  if (!header) {
    throw new Error('Could not locate the results header on the LLDJ page.');
  }

  const drawNo = Number(header[1]);
  const date = `${header[4]}-${header[3]}-${header[2]}`; // YYYY-MM-DD

  // Look only at the slice immediately after the header, stopping before the
  // prize table / number picker so we don't swallow unrelated digits.
  const start = header.index + header[0].length;
  let slice = text.slice(start);
  const stop = slice.search(/watch the results|Rank\b|Estimated|Next Loto|CHOOSE YOUR/i);
  if (stop !== -1) slice = slice.slice(0, stop);

  const nums = (slice.match(/\d+/g) || [])
    .map(Number)
    .filter((n) => n >= 1 && n <= 42)
    .slice(0, 7);

  if (nums.length < 6) {
    throw new Error(`Expected 6 numbers, found ${nums.length} for draw ${drawNo}.`);
  }

  const numbers = nums.slice(0, 6).sort((a, b) => a - b);
  const additional = nums.length >= 7 ? nums[6] : null;

  return { drawNo, date, numbers, additional };
}

// DNS-resolution-level failures (the request never even left the box) are a
// different category of problem from "LLDJ is up but rejected/changed the
// page": they almost always mean a network path/resolver issue between this
// machine and lldj.com's nameservers — not something a retry inside Node can
// fix by itself, but also not something worth treating as a markup-parsing
// bug. We tag these distinctly so the API/UI can say something honest.
const DNS_FAILURE_CODES = new Set(['EAI_AGAIN', 'ENOTFOUND', 'EAI_FAIL']);

function isDnsFailure(err) {
  const code = err && (err.code || (err.cause && err.cause.code));
  return DNS_FAILURE_CODES.has(code);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchOnce() {
  const res = await fetch(RESULTS_URL, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (LOTO-not-guessed/1.0; results checker)',
      Accept: 'text/html',
    },
  });
  if (!res.ok) {
    throw new Error(`LLDJ responded with HTTP ${res.status}.`);
  }
  const html = await res.text();
  return parseLatest(htmlToText(html));
}

// Retries transient failures (network hiccups, brief DNS blips) with
// exponential backoff. A *sustained* DNS failure — every attempt fails with
// the same DNS-level error — is reported as such rather than disguised as a
// generic "fetch failed", since that's almost always an ISP/network-path
// issue rather than anything wrong with this app or LLDJ's site.
async function fetchLatestDraw({ retries = 2, baseDelayMs = 1000 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fetchOnce();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await sleep(baseDelayMs * 2 ** attempt);
      }
    }
  }

  if (isDnsFailure(lastErr)) {
    const dnsErr = new Error(
      `Could not resolve ${new URL(RESULTS_URL).hostname} after ${retries + 1} attempt(s). ` +
        'This usually means a network/DNS path issue between this server and LLDJ ' +
        '(e.g. an ISP-level routing or resolver problem) rather than a bug in the app — ' +
        'try again later, or from a different network.',
    );
    dnsErr.code = 'DNS_UNREACHABLE';
    dnsErr.cause = lastErr;
    throw dnsErr;
  }

  throw lastErr;
}

module.exports = { fetchLatestDraw, parseLatest, htmlToText, isDnsFailure, RESULTS_URL };