-- KOReader statistics.sqlite3 -> data/reading.json (one JSON object), read by layouts/books.html.
--   sqlite3 -readonly statistics.sqlite3 < scripts/reading.sql > data/reading.json
-- Exports every book and every reading session; data/books.yaml decides what the page shows.
-- page_stat is KOReader's view that rescales old page numbers to each book's current page count.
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
seen AS (SELECT id_book, COUNT(DISTINCT page) AS pages, MAX(page) AS furthest FROM page_stat GROUP BY id_book),
books AS (
  SELECT b.title,
         REPLACE(TRIM(COALESCE(b.authors, '')), CHAR(10), ', ') AS author,
         b.pages, COALESCE(s.pages, 0) AS read_pages, COALESCE(s.furthest, 0) AS furthest,
         SUM(p.duration) AS secs,
         date(MIN(p.start_time), 'unixepoch', '+330 minutes') AS first,
         date(MAX(p.start_time), 'unixepoch', '+330 minutes') AS last
  FROM book b JOIN page_stat_data p ON p.id_book = b.id LEFT JOIN seen s ON s.id_book = b.id
  GROUP BY b.id
)
SELECT json_object(
  'generated', strftime('%Y-%m-%d', 'now', '+330 minutes'),
  'books', json((SELECT json_group_array(json_object(
              'title', title, 'author', author, 'pages', pages, 'read_pages', read_pages,
              'furthest', furthest, 'secs', secs, 'first', first, 'last', last))
            FROM (SELECT * FROM books ORDER BY first))),
  'sessions', json((SELECT json_group_array(json_object(
              'b', b,
              'd', date(t, 'unixepoch', '+330 minutes'),
              'h', CAST(strftime('%H', t, 'unixepoch', '+330 minutes') AS INTEGER),
              'w', CAST(strftime('%w', t, 'unixepoch', '+330 minutes') AS INTEGER),
              'secs', secs, 'pages', pages))
            FROM (SELECT * FROM sessions ORDER BY t)))
);
