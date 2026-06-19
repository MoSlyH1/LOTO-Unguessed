'use strict';

// Historical Loto archive backfill, sourced from lebanon-lotto.com — a
// third-party site (explicitly NOT lldj.com or LLDJ-affiliated) that
// publishes a year-indexed list of every past draw plus a per-draw detail
// page with the actual winning numbers. LLDJ's own site only exposes a
// "check if my numbers ever won" lookup, not a browsable archive, so this
// is the practical source for bulk history.
//
// IMPORTANT — read before running at scale:
//   - This is third-party data, not the official LLDJ feed. Useful for
//     building out history, same as a manually-confirmed /api/draws entry,
//     but not a substitute for verifying a winning ticket through an
//     authorised LLDJ channel.
//   - The detail-page numbers pattern (see parseDrawDetail below) WAS
//     verified against a real fetched page (draw 2380) after an earlier
//     guess based on search snippets turned out wrong — the page has many
//     decoy numbers (draw IDs, jackpot amounts, prize tiers) and even a
//     second, incorrect date for the same draw elsewhere in its own markup,
//     so parsing anchors specifically on the "Numbers: a,b,c,d,e,f, with
//     Compli[m]entary ball number: X" sentence, which was confirmed present
//     and accurate on the live page. The index-page parsing (draw number +
//     date list) has NOT been verified against raw HTML from this
//     environment — only the detail-page format has real confirmation.
//     Run the dry-run mode on one year and skim the output before trusting
//     a full run.
//
// Two-stage scrape:
//   1. INDEX page (`past_results_list.php?pastyearsresults=YYYY`) lists every
//      draw number + date for that year, linking to a detail page.
//   2. DETAIL page (`lebanese-loto-results/draw-number/N.php`) has the 6
//      winning numbers + additional ball for that specific draw.

const BASE = 'https://www.lebanon-lotto.com';
const FIRST_YEAR = 2002; // LLDJ/Loto Libanais relaunched the game this year.
const CURRENT_YEAR = new Date().getFullYear();

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const DNS_FAILURE_CODES = new Set(['EAI_AGAIN', 'ENOTFOUND', 'EAI_FAIL']);
function isDnsFailure(err) {
  const code = err && (err.code || (err.cause && err.cause.code));
  return DNS_FAILURE_CODES.has(code);
}

async function fetchText(url, { retries = 2, baseDelayMs = 1000 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (LOTO-not-guessed/1.0; archive backfill)',
          Accept: 'text/html',
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(baseDelayMs * 2 ** attempt);
    }
  }
  if (isDnsFailure(lastErr)) {
    const e = new Error(
      `Could not resolve ${new URL(url).hostname} after ${retries + 1} attempt(s) — ` +
        'likely a network/DNS path issue rather than a bug.',
    );
    e.code = 'DNS_UNREACHABLE';
    e.cause = lastErr;
    throw e;
  }
  throw lastErr;
}

// Parse one year's index page into { drawNo, date } entries.
//
// The exact raw-HTML shape hasn't been verified against the live site from
// this environment (see header note). The page repeats each draw's link
// several times (EN/FR/AR/"Loto Libanais" variants all pointing at the same
// detail page), in quick succession, so a naive "look N characters ahead for
// any date" heuristic risks attributing one draw's date to its neighbour
// when entries are packed tightly (a full year is ~104 draws). To guard
// against that, we only accept a date found *before* the next distinct
// draw-number appears anywhere later in the document — i.e. strictly within
// that draw's own run of repeated links — rather than a fixed window.
function parseYearIndex(html) {
  const linkRe = /draw-number\/(\d+)\.php/gi;
  const occurrences = [];
  let m;
  while ((m = linkRe.exec(html)) !== null) {
    occurrences.push({ drawNo: Number(m[1]), index: m.index });
  }

  const firstIndexByDraw = new Map(); // drawNo -> first occurrence index
  const lastIndexByDraw = new Map(); // drawNo -> last occurrence index (end of its repeated-link run)
  for (const occ of occurrences) {
    if (!firstIndexByDraw.has(occ.drawNo)) firstIndexByDraw.set(occ.drawNo, occ.index);
    lastIndexByDraw.set(occ.drawNo, occ.index);
  }

  // Distinct draw numbers in document order of first appearance.
  const orderedDraws = Array.from(firstIndexByDraw.entries()).sort((a, b) => a[1] - b[1]);

  const results = [];
  for (let i = 0; i < orderedDraws.length; i += 1) {
    const [drawNo, startIdx] = orderedDraws[i];
    // Bound the search at the START of the NEXT distinct draw's first link,
    // not just the end of this draw's own repeated links, so we don't drift
    // into trailing nav/footer text either.
    const nextStartIdx = i + 1 < orderedDraws.length ? orderedDraws[i + 1][1] : html.length;
    const ownLastIdx = lastIndexByDraw.get(drawNo);
    const searchEnd = Math.min(nextStartIdx, ownLastIdx + 200);
    const segment = html.slice(startIdx, searchEnd);
    const dateMatch = /(\d{4}-\d{2}-\d{2})/.exec(segment);
    results.push({
      drawNo,
      date: dateMatch ? dateMatch[1] : null,
      detailPath: `/lebanese-loto-results/draw-number/${drawNo}.php`,
    });
  }

  return results.sort((a, b) => a.drawNo - b.drawNo);
}

async function fetchYearIndex(year, opts) {
  const url = `${BASE}/past_results_list.php?pastyearsresults=${year}`;
  const html = await fetchText(url, opts);
  return { url, entries: parseYearIndex(html), rawLength: html.length };
}

// Parse a single draw's detail page text (after htmlToText).
//
// Confirmed against the REAL live page for draw 2380 (fetched directly,
// not inferred): the page is full of decoy numbers — draw numbers repeated
// in nav links, jackpot amounts, prize tiers, even a second, WRONG date for
// the same draw elsewhere on the page — so scanning loosely for "6 digits
// after a header" was unreliable and is why earlier runs grabbed garbage or
// found too few numbers.
//
// The one reliable anchor on the real page is this exact sentence pattern:
//   "... Numbers: 05,07,11,16,26,40, with Complimetary ball number: -- ."
// (sic — their own typo, "Complimetary" not "Complementary"; sometimes the
// bonus ball is "--" meaning none/not applicable rather than a number).
// It also states the date earlier in the same sentence: "Date: 2026-01-01".
function parseDrawDetail(text, drawNoHint) {
  // "Compl[a-z]*" deliberately doesn't spell out "complimentary" or
  // "complementary" — the live site's real text is "Complimetary" (missing
  // the 'n'), confirmed on the actual fetched page, so matching loosely on
  // the "Compl..." prefix is more robust than guessing their exact typo.
  const numbersMatch = /Numbers:\s*([\d,\s]+?),?\s*with\s*Compl[a-z]*\s*ball\s*number:\s*(--|\d+)/i.exec(text);
  if (!numbersMatch) {
    throw new Error('Could not locate the "Numbers: ..." results sentence on the detail page.');
  }

  const numbers = numbersMatch[1]
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 42);

  if (numbers.length !== 6) {
    throw new Error(`Expected 6 numbers in the results sentence, found ${numbers.length}.`);
  }

  const additionalRaw = numbersMatch[2].trim();
  const additional = additionalRaw === '--' ? null : Number(additionalRaw);

  // Date: prefer "Date: YYYY-MM-DD" appearing close before the Numbers
  // sentence (same results paragraph), since the page has at least one
  // other, unrelated date for the same draw elsewhere (a markup/content
  // bug on their end, confirmed on the live page) that must not be used.
  const context = text.slice(Math.max(0, numbersMatch.index - 200), numbersMatch.index);
  const dateMatch = /Date:\s*(\d{4}-\d{2}-\d{2})/i.exec(context);

  // Draw number: prefer an explicit "Draw NNNN" / "Draw Number: NNNN" near
  // the same sentence; fall back to the caller-supplied hint (the draw
  // number we requested), which is always correct since it's how we built
  // the URL, and is more trustworthy than scanning page text for it.
  const drawNoMatch = /Draw\s*(?:Number:?)?\s*#?(\d{3,5})/i.exec(context);

  return {
    drawNo: drawNoMatch ? Number(drawNoMatch[1]) : drawNoHint,
    date: dateMatch ? dateMatch[1] : null,
    numbers: numbers.sort((a, b) => a - b),
    additional,
  };
}

async function fetchDrawDetail(drawNo, opts) {
  const url = `${BASE}/lebanese-loto-results/draw-number/${drawNo}.php`;
  const html = await fetchText(url, opts);
  const detail = parseDrawDetail(htmlToText(html), drawNo);
  if (!detail.date) {
    throw new Error(`Parsed numbers for draw ${drawNo} but could not confirm its date — refusing to guess.`);
  }
  return detail;
}

module.exports = {
  BASE,
  FIRST_YEAR,
  CURRENT_YEAR,
  htmlToText,
  parseYearIndex,
  parseDrawDetail,
  fetchYearIndex,
  fetchDrawDetail,
  fetchText,
  isDnsFailure,
};