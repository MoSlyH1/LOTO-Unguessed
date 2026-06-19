'use strict';

// One-time (or periodically re-run) historical backfill: walks the Loto
// archive on lebanon-lotto.com from FIRST_YEAR through the present, fetches
// every draw's detail page, and inserts results into the same `draws` table
// the app already uses — so once this has run, /api/check, /api/stats, and
// /api/generate all see the full history automatically.
//
// This is NOT wired into the "Update from LLDJ" button and does not run
// automatically. It is meant to be run by hand, from inside the app
// container, e.g.:
//
//   docker compose exec app node backfill.js                # full backfill
//   docker compose exec app node backfill.js --year=2024     # one year only
//   docker compose exec app node backfill.js --dry-run       # parse only, no DB writes
//   docker compose exec app node backfill.js --year=2026 --dry-run --verbose
//
// Why by hand, not automatic: this is a few thousand sequential requests
// against a small third-party site, deliberately rate-limited so as not to
// hammer it, which makes it slow (expect tens of minutes for a full run) —
// not something that belongs behind a button someone might click twice.
//
// Resumable for free: db.insertDraw() already does
// `ON CONFLICT (draw_no) DO NOTHING`, so re-running this script (e.g. after
// a network blip killed it partway through) just skips everything already
// stored and continues from there — no separate checkpoint file needed.

const db = require('./db');
const archive = require('./archive');

function parseArgs(argv) {
  const args = { year: null, dryRun: false, verbose: false, delayMs: 600 };
  for (const raw of argv.slice(2)) {
    if (raw === '--dry-run') args.dryRun = true;
    else if (raw === '--verbose') args.verbose = true;
    else if (raw.startsWith('--year=')) args.year = Number(raw.split('=')[1]);
    else if (raw.startsWith('--delay-ms=')) args.delayMs = Number(raw.split('=')[1]);
  }
  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function backfillYear(year, { dryRun, verbose, delayMs }) {
  console.log(`\n--- ${year} ---`);
  let index;
  try {
    index = await archive.fetchYearIndex(year);
  } catch (err) {
    console.error(`  Could not load index for ${year}: ${err.message}`);
    return { year, found: 0, inserted: 0, failed: 1 };
  }

  if (index.entries.length === 0) {
    console.log(`  No draws found for ${year} (page may not exist yet, or markup didn't match — see archive.js notes).`);
    return { year, found: 0, inserted: 0, failed: 0 };
  }

  console.log(`  Found ${index.entries.length} draw(s) listed for ${year}.`);

  let inserted = 0;
  let failed = 0;
  let skipped = 0;
  let attempted = 0;

  // Some early draw numbers appear to be unavailable on this source (the
  // detail page renders the LATEST draw's content instead of the requested
  // one — observed directly for draw #1, which rendered draw #2406's data).
  // If the first handful of draws in a year all fail, the rest almost
  // certainly will too, so abort early rather than spending minutes on
  // guaranteed failures. The threshold is deliberately lenient (allows a
  // few real failures) before giving up.
  const ABORT_AFTER = 8; // draws to sample before deciding
  const ABORT_FAILURE_RATIO = 0.9; // give up if 90%+ of the sample failed

  for (const entry of index.entries) {
    attempted += 1;
    try {
      const detail = await archive.fetchDrawDetail(entry.drawNo);
      if (verbose) {
        console.log(`  Draw #${detail.drawNo} (${detail.date}): [${detail.numbers.join(', ')}] +${detail.additional}`);
      }
      if (!dryRun) {
        const { inserted: wasNew } = await db.insertDraw({ ...detail, source: 'lebanon-lotto.com' });
        if (wasNew) inserted += 1;
        else skipped += 1;
      }
    } catch (err) {
      failed += 1;
      console.error(`  Draw #${entry.drawNo}: ${err.message}`);
    }

    if (attempted === ABORT_AFTER && failed / attempted >= ABORT_FAILURE_RATIO) {
      const remaining = index.entries.length - attempted;
      console.log(
        `  ${failed}/${attempted} draws failed to parse — this year's pages likely aren't available in the ` +
          `expected format on this source. Skipping the remaining ${remaining} draw(s) for ${year} rather ` +
          `than grinding through guaranteed failures.`,
      );
      failed += remaining; // count the skipped ones as failures for the summary
      break;
    }

    await sleep(delayMs); // be polite — this is someone else's small site.
  }

  console.log(
    dryRun
      ? `  ${year} dry-run done: ${index.entries.length - failed} parsed OK, ${failed} failed.`
      : `  ${year} done: ${inserted} inserted, ${skipped} already present, ${failed} failed.`,
  );

  return { year, found: index.entries.length, inserted, failed };
}

async function main() {
  const args = parseArgs(process.argv);

  if (!args.dryRun) {
    await db.waitForDb();
  }

  const years = args.year
    ? [args.year]
    : Array.from(
        { length: archive.CURRENT_YEAR - archive.FIRST_YEAR + 1 },
        (_, i) => archive.FIRST_YEAR + i,
      );

  console.log(`Backfilling ${years.length} year(s): ${years[0]}–${years[years.length - 1]}`);
  console.log(`Source: ${archive.BASE} (third-party archive, not LLDJ directly).`);
  if (args.dryRun) console.log('DRY RUN — no database writes.');

  const summary = [];
  for (const year of years) {
    summary.push(await backfillYear(year, args));
  }

  const totals = summary.reduce(
    (acc, s) => ({
      found: acc.found + s.found,
      inserted: acc.inserted + s.inserted,
      failed: acc.failed + s.failed,
    }),
    { found: 0, inserted: 0, failed: 0 },
  );

  console.log('\n=== Backfill summary ===');
  console.log(`Years processed: ${years.length}`);
  console.log(`Draws found:     ${totals.found}`);
  if (!args.dryRun) console.log(`Draws inserted:  ${totals.inserted}`);
  console.log(`Failures:        ${totals.failed}`);
  if (totals.failed > 0) {
    console.log('Some draws failed to parse/fetch — safe to re-run this script; already-stored draws are skipped automatically.');
  }

  await db.pool.end();
  process.exit(totals.failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Backfill failed:', err.message);
  process.exit(1);
});