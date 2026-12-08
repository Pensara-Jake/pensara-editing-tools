# Aspect Ratio Duplicator

Version 1.0.0 · Premiere Pro 25.6 or later · UXP panel

Duplicates the active timeline into the aspect ratios you tick, sets each copy to the correct frame size and can apply Auto Reframe to every video clip.

## Frame sizes

| Ratio | HD | 4K | 4K, footage shot vertically |
|---|---|---|---|
| 16:9 | 1920 x 1080 | 3840 x 2160 | 3840 x 2160 |
| 1:1 | 1080 x 1080 | 2160 x 2160 | 2160 x 2160 |
| 4:5 | 1080 x 1350 | 1728 x 2160 | 2160 x 2700 |
| 9:16 | 1080 x 1920 | 1215 x 2160 | 2160 x 3840 |

"Match source" uses 4K when the source timeline is 4K, otherwise HD.

## Install

1. Install the Adobe UXP Developer Tool from the Creative Cloud app (Apps > All apps > UXP Developer Tool).
2. Open Premiere Pro.
3. In the UXP Developer Tool choose Add Plugin and select `manifest.json` in this folder.
4. Click the ••• menu on the plugin and choose Load.
5. In Premiere: Window > UXP Plugins > Aspect Ratio Duplicator.

## Use

1. Open the timeline you want to duplicate so it is the active sequence.
2. Tick the aspect ratios and choose the resolution.
3. Leave Auto Reframe ticked to reframe every clip, or untick it to keep clips at their original scale, centred.
4. Click Duplicate active timeline.

New timelines are named `<original> - 9x16 1080x1920` and so on, and go into an "Aspect Ratio Versions" bin unless that option is unticked. Every step appears in Premiere's History panel and can be undone.

## Notes

- Auto Reframe skips adjustment layers and clips that already carry the effect. Premiere's Auto Reframe does not work on still images.
- 1215 x 2160 has an odd width. Some H.264 encoders reject odd widths; if an export fails, use 1216 x 2160.
- The effect analyses in the background after it is applied. Let it finish before reviewing.

## Files

- `manifest.json` - plugin definition and version
- `index.html`, `style.css` - panel layout
- `index.js` - logic
