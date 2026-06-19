'use strict';

// Bulk-import draws from a plain text file — no network requests at all.
// Use this for years where the scraper (backfill.js) is unreliable or the
// source site doesn't have usable data, by sourcing the numbers yourself
// (another site, a spreadsheet, typed by hand) and listing them here.
//
// USAGE:
//   docker compose exec app node import-file.js path/to/draws.txt
//   docker compose exec app node import-file.js path/to/draws.txt --dry-run
//
// FILE FORMAT — one draw per line, comma-separated:
//   drawNo,date,n1,n2,n3,n4,n5,n6,additional
//
//   - date must be YYYY-MM-DD
//   - n1..n6 must be six distinct whole numbers from 1-42, any order
//     (they get sorted automatically)
//   - additional is optional — leave it blank (trailing comma or omit
//     entirely) if there's no bonus ball for that draw
//   - blank lines and lines starting with # are ignored, so you can leave
//     comments/notes in the file
//
// EXAMPLE FILE CONTENTS:
//   # 2014 results, sourced manually
//   1314,2014-01-02,3,9,14,22,30,41,7
//   1315,2014-01-06,1,8,17,25,33,40,
//   1316,2014-01-09,5,11,19,26,28,38
//
// Safe to re-run: db.insertDraw() does ON CONFLICT (draw_no) DO NOTHING,
// so already-stored draws are skipped automatically — you can keep adding
// lines to the same file and re-import it without creating duplicates.

const fs = require('fs');
const path = require('path');
const analysis = require('./analysis');
// db.js pulls in the 'pg' package at module load time, which means a
// real Postgres connection target is required just to import the file —
// even for --dry-run, which never actually talks to the database. Lazily
// require it only inside main(), after we know dry-run is off, so
// --dry-run works in any environment with Node + this repo, nothing else.
let db = null;

function parseArgs(argv) {
  const positional = [];
  const flags = { dryRun: false };
  for (const raw of argv.slice(2)) {
    if (raw === '--dry-run') flags.dryRun = true;
    else positional.push(raw);
  }
  return { filePath: positional[0], ...flags };
}

// Parses one non-comment, non-blank line. Throws with a line-specific
// message on malformed input so the caller can report exactly which line
// is wrong rather than failing silently or crashing the whole import.
function parseLine(line, lineNo) {
  const parts = line.split(',').map((s) => s.trim());
  if (parts.length < 8) {
    throw new Error(`expected at least 8 comma-separated fields (drawNo,date,n1..n6[,additional]), found ${parts.length}`);
  }

  const [drawNoStr, date, ...rest] = parts;
  const drawNo = Number(drawNoStr);
  if (!Number.isInteger(drawNo) || drawNo <= 0) {
    throw new Error(`drawNo "${drawNoStr}" is not a positive whole number`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`date "${date}" is not in YYYY-MM-DD format`);
  }

  const additionalStr = rest.length > 6 ? rest[6] : '';
  const numberStrs = rest.slice(0, 6);
  if (numberStrs.length !== 6) {
    throw new Error(`expected exactly 6 numbers, found ${numberStrs.length}`);
  }

  const numbers = numberStrs.map(Number);
  for (const n of numbers) {
    if (!Number.isInteger(n) || n < analysis.POOL_MIN || n > analysis.POOL_MAX) {
      throw new Error(`number "${n}" is not a whole number from ${analysis.POOL_MIN} to ${analysis.POOL_MAX}`);
    }
  }
  if (new Set(numbers).size !== 6) {
    throw new Error('the 6 numbers must all be different from each other');
  }

  const additional = additionalStr === '' ? null : Number(additionalStr);
  if (additional !== null && (!Number.isInteger(additional) || additional < 1 || additional > 42)) {
    throw new Error(`additional ball "${additionalStr}" is not a whole number from 1 to 42 (leave blank if none)`);
  }

  return { drawNo, date, numbers, additional };
}

async function main() {
  const { filePath, dryRun } = parseArgs(process.argv);
  if (!filePath) {
    console.error('Usage: node import-file.js path/to/draws.txt [--dry-run]');
    process.exit(1);
  }

  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    console.error(`File not found: ${resolved}`);
    process.exit(1);
  }

  const lines = fs.readFileSync(resolved, 'utf8').split(/\r?\n/);
  console.log(`Reading ${lines.length} line(s) from ${resolved}`);
  if (dryRun) console.log('DRY RUN — no database writes.');

  if (!dryRun) {
    db = require('./db');
    await db.waitForDb();
  }

  let parsed = 0;
  let skippedBlank = 0;
  let malformed = 0;
  let inserted = 0;
  let alreadyPresent = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const line = lines[i].trim();
    if (line === '' || line.startsWith('#')) {
      skippedBlank += 1;
      continue;
    }

    let draw;
    try {
      draw = parseLine(line, lineNo);
    } catch (err) {
      malformed += 1;
      console.error(`  Line ${lineNo}: ${err.message}  (raw: "${line}")`);
      continue;
    }

    parsed += 1;
    if (dryRun) {
      console.log(`  Line ${lineNo}: Draw #${draw.drawNo} (${draw.date}): [${draw.numbers.slice().sort((a, b) => a - b).join(', ')}] +${draw.additional ?? 'none'}`);
      continue;
    }

    try {
      const { inserted: wasNew } = await db.insertDraw({ ...draw, source: 'manual-file' });
      if (wasNew) inserted += 1;
      else alreadyPresent += 1;
    } catch (err) {
      malformed += 1;
      console.error(`  Line ${lineNo}: database error — ${err.message}`);
    }
  }

  console.log('\n=== Import summary ===');
  console.log(`Lines parsed OK:     ${parsed}`);
  console.log(`Lines malformed:     ${malformed}`);
  console.log(`Blank/comment lines: ${skippedBlank}`);
  if (!dryRun) {
    console.log(`Draws inserted:      ${inserted}`);
    console.log(`Already present:     ${alreadyPresent}`);
  }
  if (malformed > 0) {
    console.log('Fix the malformed lines above and re-run — already-imported draws are skipped automatically, so re-running is always safe.');
  }

  if (!dryRun) await db.pool.end();
  process.exit(malformed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Import failed:', err.message);
  process.exit(1);
});