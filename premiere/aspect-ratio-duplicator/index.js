/*
 * Aspect Ratio Duplicator - Premiere Pro UXP panel
 * Duplicates the active sequence into chosen aspect ratios, optionally
 * applying Auto Reframe to every video clip in each copy.
 *
 * Version 1.0.0
 */

const ppro = require("premierepro");

const VERSION = "1.0.0";
const BIN_NAME = "Aspect Ratio Versions";

// Frame sizes from the Pensara delivery spec.
const RATIOS = [
  { id: "16x9", label: "16x9", hd: [1920, 1080], uhd: [3840, 2160] },
  { id: "1x1",  label: "1x1",  hd: [1080, 1080], uhd: [2160, 2160] },
  { id: "4x5",  label: "4x5",  hd: [1080, 1350], uhd: [1728, 2160], uhdVertical: [2160, 2700] },
  { id: "9x16", label: "9x16", hd: [1080, 1920], uhd: [1215, 2160], uhdVertical: [2160, 3840] },
];

// ---------------------------------------------------------------- UI helpers

const $ = (id) => document.getElementById(id);
const isChecked = (id) => {
  const el = $(id);
  return !!(el && el.checked);
};

function log(msg, cls) {
  const line = document.createElement("div");
  line.textContent = msg;
  if (cls) line.className = cls;
  $("log").appendChild(line);
  $("log").scrollTop = $("log").scrollHeight;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- Premiere helpers

// Runs one undoable transaction. Actions are created inside the locked
// access block, as Premiere 26.3+ requires.
function run(project, undoLabel, makeActions) {
  let ok = false;
  project.lockedAccess(() => {
    ok = project.executeTransaction((compound) => {
      for (const a of makeActions()) if (a) compound.addAction(a);
    }, undoLabel);
  });
  return ok;
}

const guidStr = (seq) => String(seq.guid && seq.guid.toString ? seq.guid.toString() : seq.guid);

async function sequenceGuids(project) {
  const seqs = await project.getSequences();
  return new Set(seqs.map(guidStr));
}

async function findNewSequence(project, before) {
  // The clone can take a moment to appear, so poll for up to ~5 seconds.
  for (let i = 0; i < 25; i++) {
    const seqs = await project.getSequences();
    const fresh = seqs.find((s) => !before.has(guidStr(s)));
    if (fresh) return fresh;
    await sleep(200);
  }
  return null;
}

async function frameSize(seq) {
  const r = await seq.getFrameSize();
  return [Math.round(r.width), Math.round(r.height)];
}

async function setFrameSize(project, seq, w, h) {
  const settings = await seq.getSettings();
  let rect = await settings.getVideoFrameRect();
  if (!rect) rect = new ppro.RectF();
  rect.width = w;
  rect.height = h;
  await settings.setVideoFrameRect(rect);
  try {
    let prev = await settings.getPreviewFrameRect();
    if (prev) {
      prev.width = w;
      prev.height = h;
      await settings.setPreviewFrameRect(prev);
    }
  } catch (e) { /* preview size is not essential */ }
  run(project, "Set frame size", () => [seq.createSetSettingsAction(settings)]);
  return frameSize(seq);
}

let cachedReframeName;
async function autoReframeMatchName() {
  if (cachedReframeName !== undefined) return cachedReframeName;
  const factory = ppro.VideoFilterFactory;
  const matchNames = await factory.getMatchNames();
  let found = matchNames.find((n) => /reframe/i.test(n));
  if (!found) {
    const display = await factory.getDisplayNames();
    const i = display.findIndex((n) => /auto\s*reframe/i.test(n));
    if (i >= 0 && display.length === matchNames.length) found = matchNames[i];
  }
  cachedReframeName = found || null;
  return cachedReframeName;
}

async function hasEffect(chain, matchName) {
  try {
    const count = await chain.getComponentCount();
    for (let i = 0; i < count; i++) {
      const c = await chain.getComponentAtIndex(i);
      const name = c && c.getMatchName ? await c.getMatchName() : "";
      if (name === matchName) return true;
    }
  } catch (e) { /* if we cannot tell, assume not */ }
  return false;
}

async function applyAutoReframe(project, seq) {
  const matchName = await autoReframeMatchName();
  if (!matchName) throw new Error("Auto Reframe effect not found in this Premiere version");

  const CLIP = (ppro.Constants && ppro.Constants.TrackItemType && ppro.Constants.TrackItemType.CLIP) || 1;
  const trackCount = await seq.getVideoTrackCount();
  const jobs = [];
  let skipped = 0;

  for (let t = 0; t < trackCount; t++) {
    const track = await seq.getVideoTrack(t);
    const items = await track.getTrackItems(CLIP, false);
    for (const item of items) {
      try {
        if (item.isAdjustmentLayer && (await item.isAdjustmentLayer())) { skipped++; continue; }
        const chain = await item.getComponentChain();
        if (await hasEffect(chain, matchName)) { skipped++; continue; }
        const component = await ppro.VideoFilterFactory.createComponent(matchName);
        jobs.push({ chain, component });
      } catch (e) {
        skipped++;
      }
    }
  }

  if (jobs.length) {
    run(project, "Apply Auto Reframe", () =>
      jobs.map((j) => j.chain.createAppendComponentAction(j.component)));
  }
  return { applied: jobs.length, skipped };
}

async function getOrCreateBin(project) {
  const root = await project.getRootItem();
  const findBin = async () => {
    const items = await root.getItems();
    for (const it of items) {
      if (it.name === BIN_NAME) {
        const folder = ppro.FolderItem.cast(it);
        if (folder) return folder;
      }
    }
    return null;
  };
  let bin = await findBin();
  if (!bin) {
    run(project, "Create bin", () => [root.createBinAction(BIN_NAME, true)]);
    for (let i = 0; i < 10 && !bin; i++) { await sleep(100); bin = await findBin(); }
  }
  return { root, bin };
}

// ---------------------------------------------------------------- Main

function chosenResolution(srcW, srcH) {
  if (isChecked("res-uhd")) return "uhd";
  if (isChecked("res-hd")) return "hd";
  return Math.max(srcW, srcH) >= 3840 || Math.min(srcW, srcH) >= 2160 ? "uhd" : "hd";
}

function targetSize(ratio, res, vertical) {
  if (res === "hd") return ratio.hd;
  if (vertical && ratio.uhdVertical) return ratio.uhdVertical;
  return ratio.uhd;
}

async function duplicate() {
  $("log").innerHTML = "";
  const button = $("go");
  button.disabled = true;

  try {
    const chosen = RATIOS.filter((r) => isChecked("r-" + r.id));
    if (!chosen.length) { log("Tick at least one aspect ratio.", "err"); return; }

    const project = await ppro.Project.getActiveProject();
    if (!project) { log("No project open.", "err"); return; }
    const source = await project.getActiveSequence();
    if (!source) { log("Open the timeline you want to duplicate first.", "err"); return; }

    const [srcW, srcH] = await frameSize(source);
    const res = chosenResolution(srcW, srcH);
    const vertical = isChecked("opt-vertical");
    const reframe = isChecked("opt-reframe");
    const useBin = isChecked("opt-bin");
    log(`Source: ${source.name} (${srcW}x${srcH}) - output ${res === "uhd" ? "4K" : "HD"}`);

    let binInfo = null;
    if (useBin) {
      try { binInfo = await getOrCreateBin(project); }
      catch (e) { log(`Could not create bin: ${e.message}`, "err"); }
    }

    for (const ratio of chosen) {
      const [w, h] = targetSize(ratio, res, vertical);
      const newName = `${source.name} - ${ratio.label} ${w}x${h}`;
      try {
        const before = await sequenceGuids(project);
        run(project, `Duplicate ${ratio.label}`, () => [source.createCloneAction()]);
        const copy = await findNewSequence(project, before);
        if (!copy) throw new Error("duplicate did not appear in the project");

        const item = await copy.getProjectItem();
        run(project, "Rename timeline", () => [item.createSetNameAction(newName)]);

        const [gotW, gotH] = await setFrameSize(project, copy, w, h);
        if (gotW !== w || gotH !== h) {
          log(`${ratio.label}: Premiere set ${gotW}x${gotH}, expected ${w}x${h}`, "err");
        }

        if (binInfo && binInfo.bin) {
          try {
            run(project, "Move to bin", () => [binInfo.root.createMoveItemAction(item, binInfo.bin)]);
          } catch (e) { log(`${ratio.label}: could not move to bin`, "err"); }
        }

        let note = "";
        if (reframe) {
          const r = await applyAutoReframe(project, copy);
          note = ` - Auto Reframe on ${r.applied} clip(s)` + (r.skipped ? `, ${r.skipped} skipped` : "");
        }
        log(`Created ${newName}${note}`, "ok");
      } catch (e) {
        log(`${ratio.label} failed: ${e.message || e}`, "err");
      }
    }

    // Leave the editor where they started.
    try { await project.setActiveSequence(source); } catch (e) { /* not essential */ }
    if (reframe) log("Auto Reframe analyses in the background; give it a minute before reviewing.");
    log("Done.");
  } catch (e) {
    log(`Error: ${e.message || e}`, "err");
  } finally {
    button.disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $("version").textContent = `Aspect Ratio Duplicator v${VERSION}`;
  $("go").addEventListener("click", duplicate);
});
