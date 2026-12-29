---
title: Reading stats from KOReader
description: >-
  The books page on this site: what I read on my Kobo, charted from KOReader's
  own statistics at build time, with no server or tracking app.
date: 2026-12-29T00:00:00.000Z
tags:
  - hugo
  - koreader
  - n8n
  - sqlite
  - dataviz
categories: []
slug: reading-stats
draft: false
author: d093w1z
---

My Kobo runs [KOReader](https://koreader.rocks), which records every page turn: the book, the page, when, and for how long. The [books page](/books/) turns that record into charts of how I actually read, which is mostly short sittings and now and then a long evening with one book.

![books-page](/Assets/Files/books-page.png)

## How it works

KOReader keeps its statistics in a SQLite file. Syncthing copies it from the Kobo to my server, and the same n8n workflow that publishes this site from Obsidian runs two scripts over it:

- [reading.sql](https://github.com/d093w1z/hugo.d093w1z.com/blob/main/scripts/reading.sql) groups page turns into sittings (a gap of more than ten minutes starts a new one) and records which parts of each book I read.
- [reading.jq](https://github.com/d093w1z/hugo.d093w1z.com/blob/main/scripts/reading.jq) drops the books I don't want listed and adds everything up before the result is committed.

Hugo does the rest when the site builds. The charts are plain SVG drawn by the templates. The only script on the page shows the tooltips, and without it each chart still has a table view. Covers and subjects come from [Open Library](https://openlibrary.org), fetched once at build time and served from this site.

## Getting the numbers right

- **The same book twice.** I often have more than one copy of a book, say an EPUB and a PDF, with different page counts. The export records the parts I read as fractions of each copy, so the page can merge copies without counting a re-read page twice. Pages are counted by the copy I spent longest in.
- **Font changes.** Changing the font size changes the page count partway through a book. Fractions handle that too.
- **What stays private.** The repository is public, so it only holds totals: time and pages per book per day, a weekday-by-hour grid summed over all books, and how long sittings last, with no dates attached. Books I mark as hidden never leave my server.

## What it shows

Totals and best days, the last twelve weeks, a calendar for each year, hours by month, when in the week I read, how long sittings last, time by subject, a timeline of the days I read each book, and a library table with progress, pages, reading days and pace.

The idea for several of these came from [KoInsight](https://github.com/Ko-Insight/KoInsight), a self-hosted dashboard for KOReader statistics. I wanted the same view without running another service, so everything here is worked out when the site builds.
