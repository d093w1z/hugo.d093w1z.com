---
author: d093w1z
title: Counting Pages Read When I Own Three Copies of a Book
date: 2026-12-29T00:00:00.000Z
publishDate: 2026-12-29T00:00:00.000Z
description: >-
  KOReader records every page turn, but copies of a book disagree on how many
  pages it has, and so does a font change. Counting each part of a book as a
  fraction fixes both.
tags:
  - koreader
  - sqlite
  - hugo
  - data
categories:
  - Projects
slug: counting-pages-across-copies
draft: false
toc: true
---
My [books page](/books/) shows how much of each book I've read. That sounds like the easiest number on the page. It turned out to be the hardest one to get right, because the same book can have three different page counts, and none of them is wrong.

## What KOReader records

KOReader keeps its reading statistics in a SQLite file. Every page turn becomes a row in `page_stat_data`:

| Column | Meaning |
|---|---|
| `id_book` | which book |
| `page` | the page I was on |
| `start_time`, `duration` | when, and for how long |
| `total_pages` | how many pages the book had **at that moment** |

That last column is the interesting one. A page in an e-reader isn't a fixed thing. It's whatever fits on the screen at the current font size, so `total_pages` changes whenever I change the font.

## Three ways the page count goes wrong

**Font changes.** I started The Mysterious Benedict Society at 787 pages, changed the font size, and read on at 794. "Page 152" means a different place in each.

**Copies of the same book.** I often end up with more than one file of a book: an EPUB from one place, a PDF from another, sometimes a re-download. KOReader treats each file as a separate book. I have four copies of *The Art of Profiling*: three of about 280 pages and one PDF of 560.

**Re-reading.** If I read pages 1 to 40 in one copy and then 1 to 60 in another, I've read 60 pages, not 100.

The obvious fixes each break one of these:

- **Add up the pages from each copy.** Re-read pages count twice. *Lords of the Deccan* came out at 141 pages this way, from two copies, when I'd actually read 133.
- **Take the copy with the most pages read.** This throws away everything I read in the other copies.
- **Use KOReader's `page_stat` view.** It rescales old page numbers to the book's current page count, which handles a font change within one copy. But it can't line up two different files.

## Fractions instead of pages

The fix is to stop counting pages and count **parts of the book** instead. Page `p` of a book with `n` pages covers the part from `(p - 1) / n` to `p / n`. Page 152 of 787 is the part from 0.1919 to 0.1931 of the way through.

A fraction doesn't care about the font size, and it doesn't care which copy it came from. 30% of the way through is 30% of the way through in the EPUB and in the PDF.

So the export turns every page turn into a range:

```sql
r AS (
  SELECT id_book, (page - 1) * 1.0 / total_pages AS a, page * 1.0 / total_pages AS z
  FROM page_stat_data WHERE total_pages > 0 AND page > 0
),
```

Then it joins overlapping ranges, so each part of the book is counted once. This is the "gaps and islands" problem, and it can be solved with two window functions. For each range, look at the furthest point any earlier range reached. If this range starts beyond it, it begins a new island:

```sql
r2 AS (
  SELECT *, MAX(z) OVER (PARTITION BY id_book ORDER BY a, z
                         ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS reach
  FROM r
),
r3 AS (SELECT *, SUM(reach IS NULL OR a > reach + 1e-9) OVER (PARTITION BY id_book ORDER BY a, z) AS grp FROM r2),
islands AS (SELECT id_book, MIN(a) AS a, MAX(z) AS z FROM r3 GROUP BY id_book, grp),
```

A book I read straight through ends up as one or two islands. One I dipped in and out of has a handful. The export writes them as a short list per book, like `[[0.0, 0.054], [0.21, 0.26]]`.

## Merging the copies

The export can't merge copies, because it doesn't know which files are the same book. That lives in a small curation file in the site's repo, where I map messy file titles (`ProgrammingMFC2ed.epub`) to a clean one. So the merge happens in Hugo, when the site builds:

1. Collect the ranges from every copy that maps to the same title.
2. Sort them by where they start, and join any that overlap, the same way the SQL does.
3. Add up the lengths. That's the share of the book I've read.
4. The end of the last range is how far I got.

To turn the share back into pages, I need one page count for the book, and that's a choice. My first try used the copy I'd read most recently. That gave *The Art of Profiling* 50 pages read, because the most recent copy was the 560-page PDF, which has twice as many pages as the others for the same text. Now it uses the copy I spent the most time in, which gives 25. That matches what I remember reading.

## What changed

| Book | Before | After |
|---|---|---|
| Lords of the Deccan (2 copies) | 141 pages | 133 pages |
| Capitalist Realism (2 copies) | 19 pages | 12 pages |
| The Art of Profiling (4 copies) | 37 pages, by adding up | 25 pages |

To check the merge, I worked out every book's page count again in a few lines of Python, from the same data, and compared it with what the page showed. All 31 books matched.

## Credit

The idea of merging page ranges came from [KoInsight](https://github.com/Ko-Insight/KoInsight), a self-hosted dashboard for KOReader statistics. It merges ranges the same way, and lets you set a "reference" page count per book by hand. I didn't want to maintain page counts by hand, so mine uses fractions and picks the reference copy automatically. The code is in [reading.sql](https://github.com/d093w1z/hugo.d093w1z.com/blob/main/scripts/reading.sql) and the books page's [model template](https://github.com/d093w1z/hugo.d093w1z.com/blob/main/layouts/_partials/books/model.html).
