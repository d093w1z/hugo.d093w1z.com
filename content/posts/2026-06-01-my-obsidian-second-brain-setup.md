---
author: d093w1z
title: 'My Obsidian Second Brain: PARA, a Work/Personal Split and a Few Scripts'
date: 2026-06-01T00:00:00.000Z
publishDate: 2026-06-01T00:00:00.000Z
description: >-
  How I turned an Obsidian vault that had become a filing cabinet into a second
  brain: PARA, a hard Work/Personal split, generated hub notes, scoped task
  boards and Syncthing instead of git.
tags:
  - obsidian
  - pkm
  - para
  - productivity
  - syncthing
  - self-hosted
categories:
  - Productivity
slug: my-obsidian-second-brain-setup
draft: false
toc: true
---
# My Obsidian Second Brain: PARA, a Work/Personal Split and a Few Scripts

I have used Obsidian for years, and for most of them I used it as a filing cabinet. Notes went in, folders kept growing, and almost nothing came back out.

This post covers how I restructured the vault into something closer to a "second brain": what was wrong, the layout I settled on, the plugins and small scripts that hold it together, and how it stays in sync across my devices without git.

---

## The Problem: A Filing Cabinet, Not a Graph

Before changing anything I ran a quick analysis over the vault. The numbers were worse than I expected:

| Metric | Value |
| --- | --- |
| Notes (excluding daily notes) | ~280 |
| Notes with **no inbound links** | 271 |
| Notes with no links at all | 238 |
| Daily notes that were **empty** | 49 of 57 |
| Open checkboxes | 482, spread over 61 files |
| Syncthing conflict files | 86 |

A few things stood out:

* **Folders were the only structure.** Links, the whole point of Obsidian, were basically unused.
* **The capture loop was broken.** Obsidian opened a daily note on launch and created it whether or not I wrote anything. Real capture happened in loose notes called `Mind Dump`, `scratch notes` and `Untitled 3`.
* **Tasks were everywhere.** Several separate kanban boards plus hundreds of checkboxes in old school notes, so no view could ever be trusted.
* **Dead plugins left debris.** A plugin I had uninstalled long ago still had its hidden folders in the vault, and they were generating most of the sync conflicts.
* **Work and personal notes were mixed**, which made every search and every task list noisier than it needed to be.

---

## The Layout: Two Silos, PARA Inside Each

The fix that mattered most was structural. The vault is now split into two independent halves, and each half uses [PARA](https://fortelabs.com/blog/para/) (Projects, Areas, Resources, Archive) plus an inbox:

```txt
Personal/
├── Home.md            entry point, opens on launch
├── Tasks.md           personal task board
├── 0 Inbox/           everything new lands here
├── 1 Projects/        has a goal and an end
├── 2 Areas/           ongoing responsibilities
├── 3 Resources/       reference and knowledge
├── 4 Archive/         done or inactive
├── Daily/ (+ Weekly/)
└── Blog/              Draft/, Published/, Projects/
Work/
├── Work Home.md
├── Work Tasks.md      work task board
├── 0 Inbox/ … 4 Archive/
└── Log/               one work log per day
Attachments/           shared by both halves
_System/               Templates/, scripts/, plugin data
```

Three rules keep it working:

1. **No links between `Work/` and `Personal/`.** Each half is self-contained, so I can mentally "switch modes" and nothing leaks across.
2. **Attachments are shared.** One attachment folder is simpler than two, and an image doesn't carry context the way a note does.
3. **Everything that isn't a note lives in `_System/`.** Templates, scripts and plugin data stay out of search and out of the way.

The Work half doesn't only change folder names. It also has its own capture: a Templater folder template stamps work notes, and a hotkey opens (or creates) today's work log in `Work/Log/`. Personal daily notes and work logs never mix.

---

## Capture: Fix the Front Door First

Most "second brain" setups fail at capture, and mine did too. The changes:

* **New notes go to `0 Inbox`** (Obsidian's "default location for new notes").
* **`Home.md` opens on launch** instead of today's daily note. That one change stopped the flood of empty daily notes.
* **Daily notes are minimal:** a `# Log` and a `# Tasks` heading, nothing else. If a template has ten sections, you skip all ten.
* **A weekly review** (Periodic Notes plus a template) empties both inboxes, updates project statuses and picks the top three tasks for next week. The inbox only works if something empties it.

---

## Structure: Generated Hub Notes

271 orphan notes don't get linked by hand. Every folder directly under a PARA folder now has a hub note with the folder's name (`CP/CP.md`, `Books/Books.md`, …), and its `## Index` section is **generated**:

```txt
python3 _System/scripts/hubs.py
```

The script walks each folder, writes a link to every note into the hub's `## Index` block, and leaves anything I wrote above that block alone. It's safe to re-run after moving things around. It also tags heading-only notes with `status: stub`, so unfinished notes are easy to find instead of quietly rotting.

The graph went from a cloud of disconnected dots to clusters around each hub. More importantly, every note is now reachable from `Home.md` in two or three clicks.

---

## Projects and Tasks: Bases and Scoped Boards

**Projects** use Obsidian's core [Bases](https://help.obsidian.md/bases) feature. Each project folder has a hub note with frontmatter:

```yaml
status: active   # active | paused | done
area: "[[Finance]]"
```

A `Projects.base` file lists them as a table. When a project is marked `done`, it moves to `4 Archive/`.

**Tasks** use the **Task List Kanban** community plugin, which builds a board from checkboxes across the vault. The key setting is the **scope**: each board only reads specific folders.

* `Personal/Tasks.md` reads `Personal/1 Projects`, `Personal/2 Areas` and `Personal/Blog`.
* `Work/Work Tasks.md` reads only `Work/1 Projects` and `Work/2 Areas`.

Archive and Resources are excluded, which dropped hundreds of ancient checkboxes from old school notes out of view. Both boards are now short enough to actually read.

---

## Sync: Syncthing, Without Git

The vault syncs between my desktop, my Android phone and a small server in my homelab using [Syncthing](https://syncthing.net/). The server copy is also what feeds my blog pipeline.

I tried tracking the vault in git as an undo button, and dropped it. Git and live sync don't play well together, and I never used the history. What I use instead:

* **Syncthing file versioning** (trash can mode, 180 days) on the desktop. Anything another device deletes or overwrites is kept in `.stversions/`.
* **Obsidian's own `.trash/`** for deletes made inside the app (`trashOption: local`).
* **A tarball before any bulk change** (`tar czf ~/obsidian-backup-<date>.tgz …`), plus pausing sync while the change runs. Moving hundreds of files while three devices sync is how you get conflict files.

### The Android attachment problem

Attachments kept disappearing, and the cause was Android. Gallery and "cleaner" apps see the images in the vault, so deleting a "junk" screenshot on the phone deleted it everywhere through Syncthing. The fixes:

* a `.nomedia` file in `Attachments/`, so media apps don't index it at all
* "confirm before delete" turned on in the Android Obsidian config (which lives separately in `.obsidian-android/`)
* Syncthing versioning on the desktop as a safety net for anything that slips through

---

## Templates and Small Automations

[Templater](https://github.com/SilentVoid13/Templater) does most of the quiet work through **folder templates**: a new note in `Books/` gets the book review template, a new note in `Blog/` gets the blog frontmatter, and a new note in the work inbox gets the work template. I never pick a template by hand.

One gotcha cost me some time. Templater evaluates its tags in **any** newly created file, not just templates. If a script writes a note containing template syntax outside the templates folder, the tags get executed and replaced with `undefined`. Anything that generates notes needs to know this.

Two more small scripts live in `_System/scripts/`:

* `fix_mdlinks.py` repairs relative Markdown links after files are moved outside Obsidian, by turning them into wikilinks (which don't care about paths)
* `sync.js` is the blog publishing script. That's its own post.

---

## What I'd Tell Myself Earlier

* **Fix capture before organisation.** A perfect folder tree doesn't help if notes land in `Untitled 3`.
* **Separate contexts physically.** Tags and filters always leak. Two folders with a rule never to link across them don't.
* **Generate structure, don't maintain it.** Hand-maintained index notes go stale within a month. A re-runnable script doesn't.
* **Scope your task lists.** A board with 482 items is a board you stop opening.
* **Have an undo story before bulk changes.** Backup, pause sync, then move things.

The vault isn't "done" (it never will be), but for the first time it gives back more than I put in.
