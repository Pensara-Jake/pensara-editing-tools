# Safe Zones

Version 1.0.0 · Premiere Pro 25.6+ (UXP panel)

Adds a transparent safe-zone overlay to the active sequence for 9:16, 4:5 or 1:1 delivery. The overlay is drawn at the sequence's exact frame size, so it works on 1080 and 4K timelines alike.

## Why an overlay and not guides

Premiere's UXP API has no access to Program Monitor guides, so a panel cannot create them. The panel draws the safe zones as a PNG and places it on a new top video track instead. It sits in a bin called **Safe Zone Overlays**, and every overlay clip name starts with `SAFE ZONE`.

**The overlay will render if you leave it in. Click Remove all (or Hide) before export.**

## Install (UXP Developer Tool)

1. Open Adobe UXP Developer Tool (install it from the Creative Cloud app if needed).
2. Click **Add Plugin**, then choose `manifest.json` in this folder.
3. With Premiere Pro open, click **•••** > **Load** on the Safe Zones row.
4. In Premiere: **Window > UXP Plugins > Safe Zones**.

## Use

1. Open the sequence. The panel reads its size (click **Re-read sequence** after switching).
2. Leave **Aspect ratio** on Auto, or pick one. The panel will not draw a 9:16 overlay on a 4:5 sequence.
3. For 9:16, choose **Organic Reel** or **Meta ad** (stricter bottom margin).
4. Tick the crops you want to see, then **Add overlay**.
5. **Hide** / **Show** disables or enables every overlay clip. **Remove all** deletes them from the sequence (empty tracks are left in place).

## What the overlay shows

| Ratio | Shaded red | Orange | Green outline | Dashed lines |
|---|---|---|---|---|
| 9:16 organic | Top 13%, bottom 13%, sides 6% | Buttons column: right 12%, bottom 40% | Safe area | Blue: 4:5 feed crop. Yellow: 3:4 profile grid crop |
| 9:16 Meta ad | Top 14%, bottom 35%, sides 6% | As above | Safe area | As above |
| 4:5 | Light yellow outside the 3:4 grid crop | - | - | Yellow: 3:4 profile grid crop |
| 1:1 | Light yellow outside the 3:4 grid crop | - | - | Yellow: 3:4 profile grid crop |

Sources disagree on whether square posts are cropped or letterboxed on the 3:4 profile grid, so the 1:1 grid crop is a worst case. Untick it if you don't need it.

Platform interfaces change. The margins live in `lib/zones.js` (`REEL_MARGINS`, `BUTTONS`) if they need updating.

## Files

| File | Purpose |
|---|---|
| `manifest.json` | Plugin definition (id `com.pensara.safezones`) |
| `index.html` | Panel layout |
| `main.js` | Premiere actions: import, place, hide, remove |
| `lib/zones.js` | Safe-zone geometry and overlay drawing |
| `lib/png.js` | PNG writer (UXP has no canvas) |
