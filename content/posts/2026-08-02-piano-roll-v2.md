---
author: d093w1z
title: 'Piano Roll v2: Rebuilding My Browser Piano DAW'
date: 2026-08-02T00:00:00.000Z
publishDate: 2026-08-02T00:00:00.000Z
description: >-
  My browser piano DAW, rebuilt: real note lengths, velocity, chords, scales,
  undo, and MIDI import and export that keep the timing right.
tags:
  - piano
  - daw
  - audio
  - music
  - midi
  - javascript
categories:
  - Projects
slug: piano-roll-v2
draft: false
toc: true
---
# Piano Roll v2

Last year I posted a small [interactive piano DAW]({{< ref "2025-07-11-interactive-piano-daw.md" >}}): a grid of cells you could switch on and off, with a play button. This is the new version. It still runs entirely in the browser with nothing to install, but it now works like a proper piano roll.

<iframe src="/piano-roll.html" title="Piano Roll v2" width="100%" height="1220" style="border:1px solid #ccc;">
    Your browser does not support iframes.
</iframe>

It's more comfortable with the whole window: [open the piano roll full screen](/piano-roll.html).

---

## Try It in a Minute

1. With **Draw** selected, drag along a row to add a note. The longer the drag, the longer the note.
2. Pick a **Root** and a **Scale** to highlight the rows that belong to it.
3. Switch to **Chord**, choose a type, and click the grid to stamp one.
4. Drag in the lane under the grid to make notes louder or softer.
5. Press **Space** to play. Click the ruler to start from somewhere else.

To remove notes, use **Erase** (it works on a touchscreen too) or right-click with any tool.

---

## What's New

| | First version | v2 |
| --- | --- | --- |
| Length | 2 bars | 2, 4, 8 or 16 bars |
| Grid | 1/8 notes | 1/16 notes |
| Notes | Cells, on or off | Any length on the grid, can be moved and resized |
| Velocity | None | Per note |
| Piano sound | One sample, stretched across the keyboard | 13 samples, one every three semitones |
| Instruments | Synth, piano | Piano, synth, pluck |
| Scales and chords | None | 8 scales, 8 chord types |
| Undo | None | Up to 100 steps |
| Saving | By hand | By hand, plus autosave |
| MIDI | Export | Import and export |

There's also copy and paste, duplicate, mute, quantize, zoom, and a "humanize" button that varies the velocities slightly so a pattern sounds less mechanical.

---

## From Cells to Notes

The biggest change is the data behind the grid. The first version stored a table of true/false values, one per cell. That can say "C4 is on at step 3", but not "C4 starts at step 3 and lasts six steps, played softly."

In v2, each note is an object:

```js
{ id, row, col, len, vel, muted, selected }
```

Most of the new features follow from that. Resizing changes `len`, moving changes `row` and `col`, and the velocity lane edits `vel`. Undo saves a copy of the notes and the bar count before each edit.

---

## Fixing MIDI Export

Export was the part of the first version that was really wrong. It wrote every note as an eighth note, one after another on a single track. Gaps disappeared, and chords came out as a run of separate notes.

The cause is how the MIDI library, MidiWriterJS, places notes: each one waits a given time after the *previous* note on its track ends. One track therefore can't hold two notes that overlap.

v2 splits the notes into voices. Each note goes to the first voice that is free when it starts, and if none is free, it gets a new one:

```js
sorted.forEach(n => {
  const startTicks = n.col * TICKS_PER_16TH;
  const durTicks = n.len * TICKS_PER_16TH;
  let vi = voiceEndTicks.findIndex(end => end <= startTicks);
  if (vi === -1) { vi = voices.length; voices.push([]); voiceEndTicks.push(0); }
  voices[vi].push({ startTicks, durTicks, pitch: notes[n.row], vel: n.vel });
  voiceEndTicks[vi] = startTicks + durTicks;
});
```

Each voice becomes its own MIDI track with no overlaps, so chords and held notes keep their timing. The exported file also carries the tempo, the velocities and a matching instrument.

---

## Shortcuts

| Input | Action |
| --- | --- |
| `Space` | Play / stop |
| `B` / `S` / `C` / `M` / `E` | Draw / Select / Chord / Mute / Erase |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `Ctrl+C` / `Ctrl+V` / `Ctrl+D` | Copy / paste / duplicate |
| `Ctrl+A` | Select all |
| Arrow keys | Nudge the selection (`Shift` + up/down for an octave) |
| `Ctrl+Q` | Quantize |
| `Del` | Delete the selection |
| `Ctrl` + drag a note | Clone it |
| `Alt` while drawing or moving | Ignore snap |
| `Ctrl` + wheel | Zoom |

---

## Current Limits

- **Three octaves**, C3 to B5. Imported notes outside that range are skipped, and the import message tells you how many.
- **16 bars at most.** Longer MIDI files are cut off there.
- **One saved pattern**, kept in your browser. Your current work is autosaved separately, but export a MIDI file for anything you want to keep.
- **Imports are rounded to 1/16 notes**, so triplets and loose timing get straightened.

---

## Built With

Plain HTML, CSS and JavaScript, plus three libraries: [Tone.js](https://tonejs.github.io/) for sound, MidiWriterJS for export and @tonejs/midi for import. The code is on GitHub: [piano-roll.html](https://github.com/d093w1z/hugo.d093w1z.com/blob/main/static/piano-roll.html) and [piano-roll.js](https://github.com/d093w1z/hugo.d093w1z.com/blob/main/static/piano-roll.js).
