// Safe Zones - Premiere Pro UXP panel
// Places a transparent safe-zone overlay for 9:16, 4:5 or 1:1 on a new top
// video track of the active sequence, sized to the sequence's frame.
//
// Premiere's UXP API has no access to Program Monitor guides, so the guide
// is a PNG clip. Remove it (or hide it) before export.

"use strict";

const VERSION = "1.0.0";

const ppro = require("premierepro");
const { storage } = require("uxp");
const fs = storage.localFileSystem;
const { RATIOS, detectRatio, renderOverlay, overlayName } = require("./lib/zones.js");

const BIN_NAME = "Safe Zone Overlays";
const PREFIX = "SAFE ZONE";

const $ = (id) => document.getElementById(id);

function status(msg, kind = "") {
  const el = $("status");
  el.textContent = msg;
  el.className = kind;
}

// ---------------------------------------------------------------- helpers

async function getContext() {
  const project = await ppro.Project.getActiveProject();
  if (!project) throw new Error("Open a project first.");
  const sequence = await project.getActiveSequence();
  if (!sequence) throw new Error("Open a sequence first.");
  const size = await sequence.getFrameSize();
  return { project, sequence, W: Math.round(size.width), H: Math.round(size.height) };
}

function runTransaction(project, label, build) {
  let ok = false;
  project.lockedAccess(() => {
    ok = project.executeTransaction((compound) => build(compound), label);
  });
  if (!ok) throw new Error(`Premiere refused: ${label}`);
}

async function findInFolder(folder, test) {
  const items = await folder.getItems();
  for (const item of items) {
    if (await test(item)) return item;
  }
  return null;
}

async function getOrCreateBin(project) {
  const root = await project.getRootItem();
  const byName = async (item) => item.name === BIN_NAME && !!ppro.FolderItem.cast(item);
  let bin = await findInFolder(root, byName);
  if (!bin) {
    runTransaction(project, "Create safe zone bin", (c) => c.addAction(root.createBinAction(BIN_NAME, false)));
    bin = await findInFolder(root, byName);
  }
  return bin ? ppro.FolderItem.cast(bin) : root;
}

async function writeOverlayFile(name, bytes) {
  const folder = await fs.getDataFolder();
  const file = await folder.createFile(name, { overwrite: true });
  await file.write(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    { format: storage.formats.binary });
  return file.nativePath;
}

async function getOverlayProjectItem(project, name, bytesFactory) {
  const bin = await getOrCreateBin(project);
  const byName = async (item) => item.name === name;
  let item = await findInFolder(bin, byName);
  if (item) return item;
  const path = await writeOverlayFile(name, bytesFactory());
  const imported = await project.importFiles([path], true, ppro.ProjectItem.cast(bin), false);
  if (!imported) throw new Error("Premiere could not import the overlay image.");
  item = await findInFolder(bin, byName);
  if (!item) {
    // Some versions import to the root regardless of target bin.
    item = await findInFolder(await project.getRootItem(), byName);
  }
  if (!item) throw new Error("Overlay imported but could not be found in the project.");
  return item;
}

async function overlayTrackItems(sequence) {
  const found = [];
  const count = await sequence.getVideoTrackCount();
  for (let i = 0; i < count; i++) {
    const track = await sequence.getVideoTrack(i);
    const items = track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false) || [];
    for (const ti of items) {
      const name = await ti.getName();
      if (name && name.startsWith(PREFIX)) found.push(ti);
    }
  }
  return found;
}

// ---------------------------------------------------------------- actions

function readOptions(W, H) {
  let ratio = $("ratio").value;
  if (ratio === "auto") {
    ratio = detectRatio(W, H);
    if (!ratio) throw new Error(`Sequence is ${W}x${H}, which isn't 9:16, 4:5 or 1:1.`);
  }
  const want = RATIOS[ratio];
  if (Math.abs(W / H - want.w / want.h) > 0.02 * (want.w / want.h)) {
    throw new Error(`Sequence is ${W}x${H}, not ${want.w}:${want.h}. Pick Auto or change the sequence.`);
  }
  return {
    ratio,
    reelMode: $("reelMode").value,
    feedCrop: $("feedCrop").checked,
    gridCrop: $("gridCrop").checked,
  };
}

async function addOverlay() {
  try {
    const { project, sequence, W, H } = await getContext();
    const opts = readOptions(W, H);
    const name = overlayName(W, H, opts);
    status("Building overlay...");

    const end = await sequence.getEndTime();
    const endSeconds = end && end.seconds > 0 ? end.seconds : 60;

    const item = await getOverlayProjectItem(project, name, () => renderOverlay(W, H, opts));
    const trackCount = await sequence.getVideoTrackCount();
    const editor = ppro.SequenceEditor.getEditor(sequence);

    // Insert on a track index past the last one: Premiere creates a new top track.
    runTransaction(project, "Add safe zone overlay", (c) => {
      c.addAction(editor.createInsertProjectItemAction(item, ppro.TickTime.TIME_ZERO, trackCount, 0, true));
    });

    // Stretch the still to the end of the sequence.
    const newCount = await sequence.getVideoTrackCount();
    const top = await sequence.getVideoTrack(newCount - 1);
    const placed = (top.getTrackItems(ppro.Constants.TrackItemType.CLIP, false) || [])[0];
    if (placed) {
      const endTime = ppro.TickTime.createWithSeconds(endSeconds);
      runTransaction(project, "Extend safe zone overlay", (c) => c.addAction(placed.createSetEndAction(endTime)));
    }
    status(`Added ${name.replace(".png", "")} on V${newCount}. Remove it before export.`, "ok");
  } catch (e) {
    status(String(e.message || e), "err");
  }
}

async function setHidden(hidden) {
  try {
    const { project, sequence } = await getContext();
    const items = await overlayTrackItems(sequence);
    if (!items.length) return status("No safe zone overlays in this sequence.");
    runTransaction(project, hidden ? "Hide safe zones" : "Show safe zones", (c) => {
      for (const ti of items) c.addAction(ti.createSetDisabledAction(hidden));
    });
    status(`${hidden ? "Hidden" : "Showing"} ${items.length} overlay(s).`, "ok");
  } catch (e) {
    status(String(e.message || e), "err");
  }
}

async function removeOverlays() {
  try {
    const { project, sequence } = await getContext();
    const items = await overlayTrackItems(sequence);
    if (!items.length) return status("No safe zone overlays in this sequence.");
    const editor = ppro.SequenceEditor.getEditor(sequence);
    let ok = false;
    ppro.TrackItemSelection.createEmptySelection((sel) => {
      for (const ti of items) sel.addItem(ti, true);
      project.lockedAccess(() => {
        ok = project.executeTransaction((c) => {
          c.addAction(editor.createRemoveItemsAction(sel, false, ppro.Constants.MediaType.VIDEO));
        }, "Remove safe zones");
      });
    });
    if (!ok) throw new Error("Premiere refused to remove the overlays.");
    status(`Removed ${items.length} overlay(s). Empty tracks are left in place.`, "ok");
  } catch (e) {
    status(String(e.message || e), "err");
  }
}

// ---------------------------------------------------------------- UI

function refreshOptions() {
  const ratio = $("ratio").value;
  const detected = $("ratio").dataset.detected;
  const effective = ratio === "auto" ? detected : ratio;
  const is916 = effective === "9x16";
  $("reelRow").style.display = is916 ? "" : "none";
  $("feedRow").style.display = is916 ? "" : "none";
}

async function detect() {
  try {
    const { W, H } = await getContext();
    const r = detectRatio(W, H);
    $("ratio").dataset.detected = r || "";
    $("seqInfo").textContent = `Sequence: ${W} x ${H}` + (r ? ` (${RATIOS[r].w}:${RATIOS[r].h})` : " (not a supported ratio)");
  } catch (e) {
    $("ratio").dataset.detected = "";
    $("seqInfo").textContent = String(e.message || e);
  }
  refreshOptions();
}

document.addEventListener("DOMContentLoaded", () => {
  $("version").textContent = `v${VERSION}`;
  $("ratio").addEventListener("change", refreshOptions);
  $("btnAdd").addEventListener("click", addOverlay);
  $("btnHide").addEventListener("click", () => setHidden(true));
  $("btnShow").addEventListener("click", () => setHidden(false));
  $("btnRemove").addEventListener("click", removeOverlays);
  $("btnRefresh").addEventListener("click", detect);
  detect();
});
