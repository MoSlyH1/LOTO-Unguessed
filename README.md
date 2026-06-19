# LOTO — not guessed

A small full-stack tool for the Lebanese LOTO (6 numbers from 1–42, drawn by
[La Libanaise des Jeux](https://www.lldj.com)). Tap six numbers; if your exact
set has come up in a past draw, it's flagged. Generate "fresh" sets, and pull
the latest official result into the database with one button.

**Node.js + Express · Vanilla JS · PostgreSQL · Docker Compose.**

---

## The honest part (read this)

This tool **does not improve your odds of winning.** LOTO draws are independent
events — a combination that won last week is exactly as likely (1 in 5,245,786)
to be drawn as any other. Avoiding "already won" numbers does nothing for your
probability. That belief is the gambler's fallacy.

What this tool actually does is real and useful:

> Most players pick crowded, predictable sets — birthdays, straight lines,
> all-even numbers, or last week's winners. If you pick a set the crowd avoids,
> your **chance of winning is unchanged**, but on the rare day you do win, you
> **share the jackpot with fewer people** — so your expected payout is higher.

Everything in the app is framed around that truth: **win bigger, not more
often.** 18+. Play responsibly.

---

## Run it

```bash
cp .env.example .env      # optional; defaults work
docker compose up --build
```

Open <http://localhost:3000>.

On first boot the database contains a single real draw (#2423, 15/06/2026).
Press **Update from LLDJ** to fetch the latest published result. Press it after
each Monday/Thursday draw to grow the history.

## How the pieces fit

```
frontend/   vanilla JS playslip UI (served by Express as static files)
backend/
  server.js    Express API + static serving
  db.js        pg pool + queries
  scraper.js   reads the latest result from lldj.com
  analysis.js  frequency stats + crowd-overlap scoring + set generation
db/init.sql    schema + seed (runs automatically on first db start)
```

## API

| Method | Path             | Purpose                                                  |
|--------|------------------|----------------------------------------------------------|
| GET    | `/api/health`    | Liveness check.                                          |
| GET    | `/api/draws`     | Recent draws (`?limit=`, default 20).                    |
| GET    | `/api/stats`     | Per-number frequency, plus hot / cold / overdue.         |
| POST   | `/api/check`     | `{ "numbers": [..6] }` → drawn-before flag + overlap score. |
| GET    | `/api/generate`  | `?count=5` low-overlap sets never drawn before.          |
| POST   | `/api/update`    | Scrape the latest LLDJ result and store it. *(The "Update" button.)* |
| POST   | `/api/draws`     | Manually add a draw (handy for backfilling old results). |

### Backfilling history

`/api/update` only fetches the **latest** published result, because that's the
one LLDJ renders in plain HTML. To build up a longer history you can either
press Update after each draw, or POST older results you've confirmed from an
authorised source:

```bash
curl -X POST http://localhost:3000/api/draws \
  -H 'Content-Type: application/json' \
  -d '{"drawNo":2422,"date":"2026-06-12","numbers":[5,9,14,22,33,41],"additional":1}'
```

## Notes & limits

- **Scraping is best-effort.** There's no official public API, so `scraper.js`
  parses the public results page. If LLDJ changes their markup, adjust the small
  `parseLatest()` extractor — it's deliberately isolated and tolerant.
- The container needs outbound internet for the Update button to reach lldj.com.
- "Hot / cold / overdue" are descriptive only. They carry **no** predictive
  power; the UI says so on purpose.

## Tech checklist

- [x] Node.js backend (Express)
- [x] Vanilla JavaScript frontend (no framework)
- [x] PostgreSQL (schema + seed via init.sql)
- [x] Dockerised (app + db via `docker compose`)
- [x] "Update" button that pulls a real LOTO result via the LLDJ site
