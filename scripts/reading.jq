# Drops what must not be published from the KOReader export, before it is committed to the public repo:
# titles marked "hide" in data/books.json, and titles with no real author that aren't listed there.
#   sqlite3 -readonly statistics.sqlite3 < scripts/reading.sql | jq --slurpfile cur data/books.json -f scripts/reading.jq
($cur[0]) as $c
| ["", "N/A", "Unknown"] as $anon
| def shown: . as $b | ($c[$b.title]) as $e
    | if $e then ($e.hide // false) | not else ($anon | index([$b.author])) == null end;
.books |= map(select(shown))
| (.books | map({key: .title, value: true}) | from_entries) as $keep
| .sessions |= map(select($keep[.b]))
