-- KOReader statistics.sqlite3 -> data/reading.json (one JSON object), read by layouts/books.html.
--   sqlite3 -readonly statistics.sqlite3 < scripts/reading.sql > data/reading.json
-- Exports every book and every reading session; data/books.yaml decides what the page shows.
-- ponytail: fixed IST offset (+330 minutes); change it here if you move time zones.
WITH
ev AS (
  SELECT id_book, start_time, duration,
         start_time - LAG(start_time + duration) OVER (PARTITION BY id_book ORDER BY start_time) AS gap
  FROM page_stat_data
),
-- A session is a run of page turns in one book with no gap over 10 minutes (same rule as the calendar sync).
numbered AS (
  SELECT *, SUM(gap IS NULL OR gap > 600) OVER (PARTITION BY id_book ORDER BY start_time) AS sid FROM ev
),
sessions AS (
  SELECT b.title AS b, MIN(n.start_time) AS t, SUM(n.duration) AS secs, COUNT(*) AS pages
  FROM numbered n JOIN book b ON b.id = n.id_book
  GROUP BY n.id_book, n.sid
),
-- The parts of each book read, as fractions of the book: page p of n is [(p-1)/n, p/n]. Fractions survive font
-- changes and let the page merge copies of one book without counting a page twice. Overlapping ranges are joined.
r AS (
  SELECT id_book, (page - 1) * 1.0 / total_pages AS a, page * 1.0 / total_pages AS z
  FROM page_stat_data WHERE total_pages > 0 AND page > 0
),
r2 AS (
  SELECT *, MAX(z) OVER (PARTITION BY id_book ORDER BY a, z ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS reach
  FROM r
),
r3 AS (SELECT *, SUM(reach IS NULL OR a > reach + 1e-9) OVER (PARTITION BY id_book ORDER BY a, z) AS grp FROM r2),
islands AS (SELECT id_book, MIN(a) AS a, MAX(z) AS z FROM r3 GROUP BY id_book, grp),
seen AS (
  SELECT id_book, json_group_array(json_array(ROUND(a, 4), ROUND(z, 4))) AS ranges
  FROM (SELECT * FROM islands ORDER BY id_book, a) GROUP BY id_book
),
books AS (
  SELECT b.title,
         REPLACE(TRIM(COALESCE(b.authors, '')), CHAR(10), ', ') AS author,
         NULLIF(NULLIF(TRIM(COALESCE(b.series, '')), 'N/A'), '') AS series,
         b.pages, COALESCE(s.ranges, '[]') AS ranges, COUNT(*) AS turns,
         SUM(p.duration) AS secs,
         date(MIN(p.start_time), 'unixepoch', '+330 minutes') AS first,
         date(MAX(p.start_time), 'unixepoch', '+330 minutes') AS last
  FROM book b JOIN page_stat_data p ON p.id_book = b.id LEFT JOIN seen s ON s.id_book = b.id
  GROUP BY b.id
)
SELECT json_object(
  'generated', strftime('%Y-%m-%d', 'now', '+330 minutes'),
  'books', json((SELECT json_group_array(json_object(
              'title', title, 'author', author, 'series', series, 'pages', pages, 'ranges', json(ranges),
              'turns', turns, 'secs', secs, 'first', first, 'last', last))
            FROM (SELECT * FROM books ORDER BY first))),
  'sessions', json((SELECT json_group_array(json_object(
              'b', b,
              'd', date(t, 'unixepoch', '+330 minutes'),
              'h', CAST(strftime('%H', t, 'unixepoch', '+330 minutes') AS INTEGER),
              'w', CAST(strftime('%w', t, 'unixepoch', '+330 minutes') AS INTEGER),
              'secs', secs, 'pages', pages))
            FROM (SELECT * FROM sessions ORDER BY t)))
);
