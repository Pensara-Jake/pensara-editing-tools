// Ungraded Copy - Premiere Pro UXP panel
// Version 1.0.0
//
// Duplicates the active sequence, names the copy "<original name>_UNGRADED" and
// removes every Lumetri Color effect from every video clip in the COPY.
// Nothing else is changed: edits, Motion, Opacity, other effects, audio,
// markers and sequence settings stay exactly as they were. The original
// sequence is never modified.

const VERSION = "1.0.0";
const SUFFIX = "_UNGRADED";
const ppro = require("premierepro");

// ---------------------------------------------------------------- helpers
const isLumetri = (matchName, displayName) =>
  /lumetri/i.test(matchName || "") || /lumetri/i.test(displayName || "");

async function lumetriComponents(chain) {
  const found = [];
  const n = chain.getComponentCount();
  for (let i = 0; i < n; i++) {
    const c = chain.getComponentAtIndex(i);
    let mn = "", dn = "";
    try { mn = await c.getMatchName(); } catch (e) {}
    try { dn = await c.getDisplayName(); } catch (e) {}
    if (isLumetri(mn, dn)) found.push(c);
  }
  return found;
}

async function allVideoClips(seq) {
  const clips = [];
  const trackCount = await seq.getVideoTrackCount();
  for (let t = 0; t < trackCount; t++) {
    const track = await seq.getVideoTrack(t);
    const items = await track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false);
    for (const item of items) clips.push({ item, track: t + 1 });
  }
  return clips;
}

async function isNest(clip) {
  try {
    const pi = await clip.getProjectItem();
    if (!pi) return false;
    const cpi = ppro.ClipProjectItem.cast(pi);
    return !!(cpi && (await cpi.isSequence()));
  } catch (e) { return false; }
}

function runTransaction(project, label, build) {
  let ok = false;
  project.lockedAccess(() => {
    ok = project.executeTransaction((ca) => build(ca), label);
  });
  return ok;
}

// ---------------------------------------------------------------- main
async function makeUngradedCopy(opts, log) {
  const project = await ppro.Project.getActiveProject();
  if (!project) { log("No project open."); return; }
  const original = await project.getActiveSequence();
  if (!original) { log("Open the graded timeline first."); return; }

  const originalName = original.name;
  const newName = originalName + SUFFIX;
  const originalGuid = original.guid.toString();

  // ---- 1. Duplicate the sequence
  const before = new Set((await project.getSequences()).map((s) => s.guid.toString()));
  const cloned = runTransaction(project, "Ungraded Copy: duplicate sequence", (ca) => {
    ca.addAction(original.createCloneAction());
  });
  if (!cloned) { log("Premiere refused to duplicate the sequence. Nothing was changed."); return; }

  const added = (await project.getSequences()).filter((s) => !before.has(s.guid.toString()));
  if (added.length !== 1) {
    log(`Duplicated, but couldn't identify the new copy (${added.length} new sequences found). Stopped before removing any effects, to be safe.`);
    return;
  }
  const copy = added[0];
  if (copy.guid.toString() === originalGuid) { log("Safety stop: copy matched the original. Nothing removed."); return; }

  // ---- 2. Rename the copy
  const copyItem = await copy.getProjectItem();
  const renamed = runTransaction(project, "Ungraded Copy: rename", (ca) => {
    ca.addAction(copyItem.createSetNameAction(newName));
  });
  log(renamed ? `Created "${newName}"` : `Created the copy but couldn't rename it. Rename it to "${newName}" by hand.`);

  // ---- 3. Find every Lumetri Color in the copy
  const clips = await allVideoClips(copy);
  const removals = [];
  let nests = 0, adjustmentLayers = 0;
  for (const { item, track } of clips) {
    if (await isNest(item)) nests++;
    const chain = await item.getComponentChain();
    const lumetris = await lumetriComponents(chain);
    if (!lumetris.length) continue;
    try { if (await item.isAdjustmentLayer()) adjustmentLayers++; } catch (e) {}
    for (const comp of lumetris) removals.push({ chain, comp, item, track });
  }

  if (!removals.length) {
    log(`No Lumetri Color found on ${clips.length} video clip(s). The copy is identical to the original.`);
  } else {
    // ---- 4. Remove them in one undoable step
    let ok = runTransaction(project, "Ungraded Copy: remove Lumetri", (ca) => {
      for (const r of removals) ca.addAction(r.chain.createRemoveComponentAction(r.comp));
    });

    // ---- 5. Check the copy and mop up anything left, clip by clip
    let remaining = await countLumetri(copy);
    if (remaining > 0) {
      for (const { item } of await allVideoClips(copy)) {
        const chain = await item.getComponentChain();
        for (const comp of await lumetriComponents(chain)) {
          runTransaction(project, "Ungraded Copy: remove Lumetri", (ca) => {
            ca.addAction(chain.createRemoveComponentAction(comp));
          });
        }
      }
      remaining = await countLumetri(copy);
    }

    const removed = removals.length - remaining;
    log(`Removed ${removed} Lumetri Color effect(s) from ${clips.length} video clip(s).`);
    if (adjustmentLayers) log(`  ${adjustmentLayers} of those clips were adjustment layers (left in place, now empty of Lumetri).`);
    if (remaining > 0) log(`WARNING: ${remaining} Lumetri Color effect(s) could not be removed. Check the copy before sending.`);
    else if (!ok) log("  (Needed a second pass, but the copy is now clean.)");
  }

  if (nests) log(`NOTE: ${nests} nested sequence clip(s) found. Grading INSIDE nests is not removed, because that would change the original too.`);

  // ---- 6. Open the copy
  if (opts.openCopy) {
    try { await project.openSequence(copy); } catch (e) {}
  }
  log("Done. The original timeline was not modified.");
}

async function countLumetri(seq) {
  let n = 0;
  for (const { item } of await allVideoClips(seq)) {
    n += (await lumetriComponents(await item.getComponentChain())).length;
  }
  return n;
}

// ---------------------------------------------------------------- UI
if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    const logEl = document.getElementById("log");
    const log = (m) => { logEl.textContent += m + "\n"; };
    document.getElementById("ver").textContent = "Ungraded Copy v" + VERSION;
    const btn = document.getElementById("run");
    btn.addEventListener("click", async () => {
      logEl.textContent = "";
      btn.setAttribute("disabled", "");
      try {
        await makeUngradedCopy({ openCopy: !!document.getElementById("openCopy").checked }, log);
      } catch (err) {
        log("Error: " + (err && err.message ? err.message : err));
      } finally {
        btn.removeAttribute("disabled");
      }
    });
  });
}

if (typeof module !== "undefined") module.exports = { makeUngradedCopy, isLumetri, VERSION };
