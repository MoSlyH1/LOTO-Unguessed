'use strict';

// The honest core of the app.
//
// Lottery draws are independent: a number that has appeared before is no
// less likely to appear again. So NONE of this changes your probability of
// winning. What it CAN change is your expected payout *if* you win, because
// many players pick crowded, predictable sets (birthdays, straight lines,
// previous winning numbers). Choosing a low-overlap set means that on the
// rare occasion you win, you share the prize with fewer people.
//
// "Popularity score": higher = more people likely chose something similar
// = more likely to split the jackpot = worse. Lower is better.

const POOL_MIN = 1;
const POOL_MAX = 42;
const PICK = 6;

function sortedKey(nums) {
  return [...nums].sort((a, b) => a - b);
}

// --- Frequency statistics across all stored draws -------------------------

function buildStats(draws) {
  const counts = new Array(POOL_MAX + 1).fill(0);
  const lastSeen = new Array(POOL_MAX + 1).fill(null); // draw_no of last appearance

  // draws arrive newest-first; iterate to populate counts + most-recent index.
  for (const d of draws) {
    for (const n of d.numbers) {
      counts[n] += 1;
      if (lastSeen[n] === null) lastSeen[n] = d.drawNo;
    }
  }

  const latestDrawNo = draws.length ? draws[0].drawNo : null;

  const table = [];
  for (let n = POOL_MIN; n <= POOL_MAX; n++) {
    table.push({
      number: n,
      count: counts[n],
      lastDrawNo: lastSeen[n],
      drawsSince: lastSeen[n] !== null && latestDrawNo !== null
        ? latestDrawNo - lastSeen[n]
        : null,
    });
  }

  const byCount = [...table].sort((a, b) => b.count - a.count || a.number - b.number);
  const hot = byCount.slice(0, 6).map((t) => t.number);
  const cold = [...byCount].reverse().slice(0, 6).map((t) => t.number);

  const overdue = [...table]
    .filter((t) => t.drawsSince !== null)
    .sort((a, b) => b.drawsSince - a.drawsSince || a.number - b.number)
    .slice(0, 6)
    .map((t) => t.number);

  return { totalDraws: draws.length, latestDrawNo, table, hot, cold, overdue };
}

// --- Scoring a single 6-number set ----------------------------------------

// Set of exact previously-drawn combinations, as "a-b-c-d-e-f" strings.
function drawnSet(draws) {
  const s = new Set();
  for (const d of draws) s.add(sortedKey(d.numbers).join('-'));
  return s;
}

function scoreCombination(nums, ctx) {
  const n = sortedKey(nums);
  const reasons = [];
  let score = 0;

  // Exact replay of a past winning draw — a surprising number of people do this.
  const drawn = ctx.drawn || new Set();
  if (drawn.has(n.join('-'))) {
    score += 45;
    reasons.push({ text: 'This exact set has already been drawn — people replay past winners.', weight: 45 });
  }

  // Birthday / calendar bias: clustering in 1..31, especially 1..12.
  const low31 = n.filter((x) => x <= 31).length;
  if (low31 === 6) { score += 22; reasons.push({ text: 'Every number is 31 or below — heavy birthday bias.', weight: 22 }); }
  else if (low31 === 5) { score += 10; reasons.push({ text: 'Five of six numbers are 31 or below (birthday range).', weight: 10 }); }
  const low12 = n.filter((x) => x <= 12).length;
  if (low12 >= 5) { score += 8; reasons.push({ text: 'Mostly 1–12, the month range many players favour.', weight: 8 }); }

  // Consecutive runs (1-2, 2-3 …) read as "patterns" and are over-picked.
  let consec = 0;
  for (let i = 1; i < n.length; i++) if (n[i] === n[i - 1] + 1) consec++;
  if (consec >= 1) { const w = consec * 7; score += w; reasons.push({ text: `${consec} consecutive pair${consec > 1 ? 's' : ''} (e.g. ${n[0]}-${n[0] + 1}).`, weight: w }); }

  // All-even or all-odd looks tidy and gets chosen more than chance implies.
  const odds = n.filter((x) => x % 2).length;
  if (odds === 0 || odds === 6) { score += 12; reasons.push({ text: `All ${odds === 0 ? 'even' : 'odd'} numbers — an over-chosen pattern.`, weight: 12 }); }

  // Arithmetic ladder (constant gap), e.g. 5-10-15-20-25-30.
  const gaps = [];
  for (let i = 1; i < n.length; i++) gaps.push(n[i] - n[i - 1]);
  if (gaps.every((g) => g === gaps[0])) { score += 14; reasons.push({ text: 'Evenly spaced ladder — a recognisable, popular shape.', weight: 14 }); }

  // Multiples of a round number (5s, 10s) read as "neat".
  if (n.every((x) => x % 5 === 0)) { score += 10; reasons.push({ text: 'All multiples of 5 — a tidy, popular pick.', weight: 10 }); }

  // Tight clustering (whole set in a narrow band) is visually appealing on the slip.
  const range = n[5] - n[0];
  if (range <= 12) { score += 8; reasons.push({ text: 'Numbers are bunched into a narrow band of the grid.', weight: 8 }); }

  const label = score < 20 ? 'Low-overlap' : score < 50 ? 'Moderate' : 'Crowded';
  return { numbers: n, score, label, reasons };
}

// --- Generating low-overlap sets ------------------------------------------

function randomCombo() {
  const set = new Set();
  while (set.size < PICK) {
    set.add(Math.floor(Math.random() * POOL_MAX) + 1);
  }
  return sortedKey([...set]);
}

// Sample many random sets, drop any that were drawn before, keep the
// lowest-scoring distinct ones (least likely to be shared).
function generate(count, ctx) {
  const wanted = Math.max(1, Math.min(20, count || 5));
  const seen = new Set();
  const candidates = [];

  for (let i = 0; i < 4000 && candidates.length < 400; i++) {
    const c = randomCombo();
    const key = c.join('-');
    if (seen.has(key)) continue;
    if (ctx.drawn && ctx.drawn.has(key)) continue; // never suggest a past winner
    seen.add(key);
    candidates.push(scoreCombination(c, ctx));
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates.slice(0, wanted);
}

module.exports = {
  POOL_MIN, POOL_MAX, PICK,
  buildStats, drawnSet, scoreCombination, generate, sortedKey,
};
