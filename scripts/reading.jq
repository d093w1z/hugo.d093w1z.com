# Turns the KOReader export into what is committed to the public repo:
#  - drops titles marked "hide" in data/books.json, and titles with no real author that aren't listed there;
#  - replaces the individual sittings (each with its date and start hour) with totals, so the repo holds no
#    timeline of my day: per book per day (date, time, sittings, pages turned), the weekday-by-hour grid summed
#    over all books, and the sitting lengths alone, sorted, with no date attached.
#   sqlite3 -readonly statistics.sqlite3 < scripts/reading.sql | jq --slurpfile cur data/books.json -f scripts/reading.jq
($cur[0]) as $c
| ["", "N/A", "Unknown"] as $anon
| def shown: . as $b | ($c[$b.title]) as $e
    | if $e then ($e.hide // false) | not else ($anon | index([$b.author])) == null end;
# The page merges copies of a book by their shown title and leaves out books read for under five minutes;
# grid and lengths are summed across books here, so they must follow the same rule.
# ponytail: ascii_downcase, where the page lowercases all letters; only matters for a title whose copies differ
# in a capitalised non-ASCII letter.
  def key: (($c[.title] // {}).title // .title) | ascii_downcase;
.books |= map(select(shown))
| (.books | group_by(key) | map(select((map(.secs) | add) >= 300) | .[].title)
   | map({key: ., value: true}) | from_entries) as $keep
| (.sessions | map(select($keep[.b]))) as $s
| .days = ($s | group_by([.b, .d]) | map({b: .[0].b, d: .[0].d, secs: (map(.secs) | add), sit: length, pages: (map(.pages) | add)}))
| .grid = ($s | group_by([.w, .h]) | map({w: .[0].w, h: .[0].h, secs: (map(.secs) | add), sit: length}))
| .lengths = ($s | map(.secs) | sort)
| del(.sessions)
