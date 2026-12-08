Ungraded Copy - Premiere Pro UXP panel
Version 1.0.0

Makes a colourist-ready copy of your timeline: duplicates the active sequence,
names it "<name>_UNGRADED" and removes every Lumetri Color effect from every
video clip in the copy. Nothing else changes, and the original is never touched.

Load it (one-time):
1. Premiere Pro > Settings > Plugins > tick "Enable developer mode", restart Premiere.
2. Open "UXP Developer Tools" (from the Creative Cloud app).
3. Click "Add Plugin", choose this folder's manifest.json, then click "Load".
4. In Premiere: Window > UXP Plugins > Ungraded Copy.

Use it:
1. Open the graded timeline so it is the active sequence.
2. Click "Make ungraded copy".
3. Read the log. It reports how many Lumetri effects were removed and warns if any remain.

Limits:
- Grading inside NESTED sequences is not removed (it would alter the original). The log flags nests.
- Lumetri applied as a Master Clip effect (in the Source Monitor) lives on the source clip, not the
  timeline, so it carries into the copy. Remove those by hand if used.
- Other colour effects (e.g. LUTs via other plug-ins, Fast Color Corrector) are left alone by design.

Changelog:
1.0.0 (2026-11-30) - First version.
