'use strict';

const path = require('path');
const express = require('express');

const db = require('./db');
const analysis = require('./analysis');
const { fetchLatestDraw } = require('./scraper');

const app = express();
app.use(express.json());

const PORT = Number(process.env.PORT) || 3000;

// --- helpers ---------------------------------------------------------------

function validatePick(input) {
  if (!Array.isArray(input) || input.length !== analysis.PICK) {
    return { error: `Pick exactly ${analysis.PICK} numbers.` };
  }
  const nums = input.map(Number);
  for (const x of nums) {
    if (!Number.isInteger(x) || x < analysis.POOL_MIN || x > analysis.POOL_MAX) {
      return { error: `Each number must be a whole number from ${analysis.POOL_MIN} to ${analysis.POOL_MAX}.` };
    }
  }
  if (new Set(nums).size !== nums.length) {
    return { error: 'Numbers must be different from one another.' };
  }
  return { nums: analysis.sortedKey(nums) };
}

// --- API -------------------------------------------------------------------

app.get('/api/health', (req, res) => res.json({ ok: true }));

// Recent draws (default 20).
app.get('/api/draws', async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(2000, Number(req.query.limit) || 20));
    const { draws, total } = await db.getDrawsPage(limit);
    res.json({ draws, total });
  } catch (err) {
    res.status(500).json({ error: 'Could not load draws.' });
  }
});

// Frequency stats: hot / cold / overdue and the full per-number table.
app.get('/api/stats', async (req, res) => {
  try {
    const draws = await db.getAllDraws();
    res.json(analysis.buildStats(draws));
  } catch (err) {
    res.status(500).json({ error: 'Could not build statistics.' });
  }
});

// Check one chosen set: has it been drawn before, and how crowded is it?
app.post('/api/check', async (req, res) => {
  const v = validatePick(req.body && req.body.numbers);
  if (v.error) return res.status(400).json({ error: v.error });

  try {
    const draws = await db.getAllDraws();
    const ctx = { drawn: analysis.drawnSet(draws) };
    const exact = await db.findExactDraw(v.nums);
    const scored = analysis.scoreCombination(v.nums, ctx);

    res.json({
      numbers: v.nums,
      drawnBefore: Boolean(exact),
      match: exact ? { drawNo: exact.draw_no, date: exact.draw_date } : null,
      ...scored,
    });
  } catch (err) {
    res.status(500).json({ error: 'Could not check this set.' });
  }
});

// Generate low-overlap sets that were never drawn before.
app.get('/api/generate', async (req, res) => {
  try {
    const count = Number(req.query.count) || 5;
    const draws = await db.getAllDraws();
    const ctx = { drawn: analysis.drawnSet(draws) };
    res.json({ sets: analysis.generate(count, ctx) });
  } catch (err) {
    res.status(500).json({ error: 'Could not generate sets.' });
  }
});

// The Update button: pull the latest published result from LLDJ into the DB.
app.post('/api/update', async (req, res) => {
  try {
    const latest = await fetchLatestDraw();
    const { inserted } = await db.insertDraw({ ...latest, source: 'lldj' });
    res.json({
      ok: true,
      inserted,
      draw: latest,
      message: inserted
        ? `Added Draw #${latest.drawNo} (${latest.date}).`
        : `Already up to date — Draw #${latest.drawNo} was the newest in the database.`,
    });
  } catch (err) {
    if (err.code === 'DNS_UNREACHABLE') {
      return res.status(503).json({
        ok: false,
        error: err.message,
        reason: 'network_unreachable',
      });
    }
    res.status(502).json({ ok: false, error: `Update failed: ${err.message}` });
  }
});

// Manual add — handy for backfilling older draws from an authorised source.
app.post('/api/draws', async (req, res) => {
  const body = req.body || {};
  const v = validatePick(body.numbers);
  if (v.error) return res.status(400).json({ error: v.error });
  if (!Number.isInteger(Number(body.drawNo))) return res.status(400).json({ error: 'drawNo is required.' });
  if (!body.date) return res.status(400).json({ error: 'date (YYYY-MM-DD) is required.' });

  try {
    const { inserted } = await db.insertDraw({
      drawNo: Number(body.drawNo),
      date: body.date,
      numbers: v.nums,
      additional: body.additional != null ? Number(body.additional) : null,
      source: 'manual',
    });
    res.json({ inserted });
  } catch (err) {
    res.status(500).json({ error: 'Could not save draw.' });
  }
});

// --- static frontend -------------------------------------------------------

app.use(express.static(path.join(__dirname, '..', 'frontend')));

// --- boot ------------------------------------------------------------------

(async () => {
  try {
    await db.waitForDb();
    await db.initSchema();
    app.listen(PORT, () => {
      console.log(`LOTO not guessed running on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
})();