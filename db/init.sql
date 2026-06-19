-- LOTO not guessed — schema
-- Lebanese LOTO: 6 main numbers (1..42) + 1 additional number.
-- Numbers are always stored sorted ascending (n1 < n2 < ... < n6)
-- so an exact-combination lookup is a simple equality check.

CREATE TABLE IF NOT EXISTS draws (
    draw_no    INTEGER PRIMARY KEY,
    draw_date  DATE        NOT NULL,
    n1         SMALLINT    NOT NULL CHECK (n1 BETWEEN 1 AND 42),
    n2         SMALLINT    NOT NULL CHECK (n2 BETWEEN 1 AND 42),
    n3         SMALLINT    NOT NULL CHECK (n3 BETWEEN 1 AND 42),
    n4         SMALLINT    NOT NULL CHECK (n4 BETWEEN 1 AND 42),
    n5         SMALLINT    NOT NULL CHECK (n5 BETWEEN 1 AND 42),
    n6         SMALLINT    NOT NULL CHECK (n6 BETWEEN 1 AND 42),
    additional SMALLINT             CHECK (additional BETWEEN 1 AND 42),
    source     TEXT        NOT NULL DEFAULT 'manual',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Fast exact-combination matching.
CREATE INDEX IF NOT EXISTS idx_draws_combo ON draws (n1, n2, n3, n4, n5, n6);

-- Seed: the one confirmed real result at build time (Draw 2423, 15/06/2026).
-- Everything else is pulled in live via the "Update from LLDJ" button,
-- so the database only ever contains real published results.
INSERT INTO draws (draw_no, draw_date, n1, n2, n3, n4, n5, n6, additional, source)
VALUES (2423, '2026-06-15', 2, 3, 7, 11, 16, 27, 8, 'seed')
ON CONFLICT (draw_no) DO NOTHING;
