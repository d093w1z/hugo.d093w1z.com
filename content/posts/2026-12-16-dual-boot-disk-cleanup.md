---
author: d093w1z
title: 'Freeing Space on a Dual-Boot Laptop, and a Partition for AI Models'
date: 2026-12-16T00:00:00.000Z
publishDate: 2026-12-16T00:00:00.000Z
description: >-
  My laptop's Windows drive was 92% full. Clearing it, then carving out an ext4
  partition so local AI models stop filling the Linux side.
tags:
  - windows
  - linux
  - dual-boot
  - ollama
categories:
  - tech
slug: dual-boot-disk-cleanup
draft: false
toc: true
---
My laptop, the same MSI Katana from my [tuning post](/posts/tuning-my-msi-katana-gf76-from-thermal-bottlenecks-to-stable-performance/), dual-boots Windows and EndeavourOS from one 476.9 GB NVMe drive. In December the Windows side was nearly full, and the Linux side was filling up with local AI models. This is what I cleared, and how I gave the models a partition of their own.

## Where it started

| Partition | Size | Used | Free |
|---|---|---|---|
| Windows `C:` | 200 GB | 184 GB (92%) | 17 GB |
| Data `D:` | 155 GB | 131 GB (85%) | 25 GB |
| EndeavourOS `/` | 121 GB | 88 GB (75%) | 31 GB |

The biggest things on `C:` were my user's `AppData` (44 GB), `Program Files` (35 GB), Windows itself (29 GB), the paging file (16 GB) and the hibernation file (6.3 GB). On `D:`, Steam was 107 GB on its own.

The Linux side was already tidy: Docker pruned, caches cleared, old boot entries from my [Kali days](/posts/migrating-from-kali-linux-to-endeavouros/) removed.

## Windows: the easy gigabytes

All of these run in an admin terminal.

**Turn off hibernation**, which frees about 6.3 GB:

```powershell
powercfg /h off
```

This also turns off Fast Startup, and on a dual-boot machine you want that anyway. With Fast Startup on, Windows doesn't really shut down. It leaves its NTFS partitions marked in use, so Linux can't safely write to them.

**Shrink the paging file**, which frees about 10 GB. I had two: 16 GB on `C:` and 2.9 GB on `D:`. In `sysdm.cpl` → Advanced → Performance Settings → Advanced → Virtual memory, I unticked "Automatically manage", set `C:` to 4096 MB initial and 8192 MB maximum, set `D:` to no paging file, and rebooted.

**Remove old Windows Update files** (2 to 8 GB):

```powershell
Dism /Online /Cleanup-Image /StartComponentCleanup
```

Then **Disk Cleanup** (`cleanmgr` → Clean up system files), ticking Windows Update Cleanup, Delivery Optimization and Temporary files.

**Compact OS** is optional. It compresses Windows' own files for another 2 to 4 GB, at a small CPU cost:

```powershell
Compact /CompactOS:Always
```

## AppData: 44 GB of caches

`AppData` grows without anyone noticing. [WizTree](https://diskanalyzer.com/) shows what's in it in seconds. The usual suspects, and what's safe:

- **WSL and Docker Desktop disks** (`ext4.vhdx` under `Local\Packages`). They grow and never shrink on their own. Run `wsl --shutdown`, then `wsl --manage <distro> --set-sparse true`. `wsl --unregister` removes a distro you don't use, **along with all its data**.
- **Temp files** (`Local\Temp`): safe to empty.
- **Package caches** (`npm-cache`, `pip\cache`, `.gradle`): safe, they rebuild.
- **GPU shader caches** (`NVIDIA\DXCache`, `GLCache`): safe.
- **App caches** like Discord's and Spotify's: safe.
- **Browser caches**: clear them from the browser's settings rather than deleting folders.
- **Android emulator images**: remove the ones you don't use from Android Studio.

## D: drive

Most of `D:` was Steam, so the biggest win was uninstalling games I no longer play. I also removed a benchmark I'd finished with (3.9 GB) and a leftover installer. Visual Studio (6.3 GB) has to be removed through the Visual Studio Installer: deleting its folder isn't enough.

## A partition for AI models

The models were the real reason the Linux side kept filling up. I run [ollama](https://ollama.com) and ComfyUI on an RTX 3050 Laptop GPU with 4 GB of VRAM and 16 GB of RAM. That's a sweet spot of 7 to 8B models at 4-bit, around 4 to 5 GB each. 12 to 14B models run, slowly, and anything bigger doesn't fit in RAM. About 70 GB covers six to ten language models plus ComfyUI's checkpoints.

Rather than grow the Linux partition, I carved a new ext4 partition out of the end of `D:`. Nothing that already exists moves, so there's no risk to existing data and no need for a live USB. And models can never fill the root partition again.

### In Windows

Windows can't shrink a partition past its paging file, so the `D:` paging file had to go first (done above). Then, in Disk Management (`diskmgmt.msc`): right-click `D:` → Shrink Volume → about 70,000 MB. If it offers less, unmovable files are in the way. Reboot and retry, or run `defrag D: /X` first.

Leave the new space unallocated. Don't format it in Windows.

### In Linux

Check that the free space sits where you expect:

```sh
sudo parted /dev/nvme0n1 unit GiB print free
```

Create the partition in `cfdisk` (select the free space → New → full size → type "Linux filesystem" → Write). It gets the next free number, `nvme0n1p6` in my case, even though it sits before p5 on the disk. That's normal.

Format it with no reserved blocks, since it only holds data:

```sh
sudo mkfs.ext4 -L models -m 0 /dev/nvme0n1p6
```

Mount it at boot. `nofail` means Linux still boots if the partition is ever missing:

```sh
mkdir -p ~/models
echo 'LABEL=models /home/d093w1z/models ext4 noatime,nofail 0 2' | sudo tee -a /etc/fstab
sudo systemctl daemon-reload && sudo mount ~/models
sudo chown d093w1z:d093w1z ~/models
```

Then move the models over and leave symlinks behind, so neither tool needs reconfiguring:

```sh
mv ~/.ollama/models ~/models/ollama && ln -s ~/models/ollama ~/.ollama/models
mv ~/comfy/ComfyUI/models ~/models/comfyui && ln -s ~/models/comfyui ~/comfy/ComfyUI/models
```

Move only `~/.ollama/models`, not all of `~/.ollama`. The rest of that folder holds ollama's identity key.

Finally, check everything still works: `df -h / ~/models`, `ollama list`, and one ComfyUI workflow.

### The other option

`D:` sits right before the Linux partition on the disk, so I could have grown the Linux partition to the left with GParted from a live USB instead. But that moves the start of the partition, which means rewriting all of it. It's slow and needs a full backup first. A separate partition avoids both.

## The result

The Windows steps alone should leave `C:` with 35 to 40 GB free, without uninstalling anything. The models partition gives about 70 GB for models and should take about 25 GB off the Linux root partition.

For the yearly version of this, I keep a shorter checklist: uninstall what I don't use, check startup apps and scheduled tasks, update drivers, run a malware scan, clear temporary files, and run the update cleanup above.
