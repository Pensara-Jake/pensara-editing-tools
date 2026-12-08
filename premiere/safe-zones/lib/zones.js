// zones.js - safe-zone geometry and overlay drawing.
// All margins are fractions of the frame, so one layout serves 1080p and 4K.

"use strict";

const { encodePNG } = require("./png.js");

const RATIOS = {
  "9x16": { label: "9:16 (Reels / Stories)", w: 9, h: 16 },
  "4x5": { label: "4:5 (feed post)", w: 4, h: 5 },
  "1x1": { label: "1:1 (square)", w: 1, h: 1 },
};

// 9:16 interface margins.
// organic: Instagram/Facebook Reels as posted (about 1080 x 1420 clear centre).
// ads:     Meta's stricter guidance for Reels/Stories ads (14% top, 35% bottom, 6% sides).
const REEL_MARGINS = {
  organic: { top: 0.13, bottom: 0.13, left: 0.06, right: 0.06 },
  ads: { top: 0.14, bottom: 0.35, left: 0.06, right: 0.06 },
};
// Like / comment / share column, bottom right of a Reel.
const BUTTONS = { width: 0.12, fromBottom: 0.40 };

const COLOURS = {
  blocked: [230, 40, 40, 80],   // covered by interface
  buttons: [255, 140, 0, 100],  // action buttons column
  safe: [40, 220, 90, 255],     // safe area outline
  feed: [0, 200, 255, 255],     // 4:5 feed crop (dashed)
  grid: [255, 215, 0, 255],     // 3:4 profile grid crop (dashed)
  gridShade: [255, 215, 0, 45], // outside the grid crop on 4:5 / 1:1
};

function detectRatio(width, height) {
  const r = width / height;
  let best = null, bestErr = Infinity;
  for (const [key, v] of Object.entries(RATIOS)) {
    const err = Math.abs(r - v.w / v.h) / (v.w / v.h);
    if (err < bestErr) { best = key; bestErr = err; }
  }
  return bestErr <= 0.02 ? best : null;
}

/**
 * Work out the rectangles and lines for one overlay.
 * opts: { ratio: "9x16"|"4x5"|"1x1", reelMode: "organic"|"ads", feedCrop: bool, gridCrop: bool }
 */
function layout(W, H, opts) {
  const L = { shades: [], rects: [], hLines: [], vLines: [] };
  const R = (x0, y0, x1, y1) => ({ x0: Math.round(x0), y0: Math.round(y0), x1: Math.round(x1), y1: Math.round(y1) });

  if (opts.ratio === "9x16") {
    const m = REEL_MARGINS[opts.reelMode] || REEL_MARGINS.organic;
    const safe = R(W * m.left, H * m.top, W * (1 - m.right), H * (1 - m.bottom));
    L.safe = safe;
    L.shades.push({ r: R(0, 0, W, safe.y0), c: COLOURS.blocked });
    L.shades.push({ r: R(0, safe.y1, W, H), c: COLOURS.blocked });
    L.shades.push({ r: R(0, safe.y0, safe.x0, safe.y1), c: COLOURS.blocked });
    L.shades.push({ r: R(safe.x1, safe.y0, W, safe.y1), c: COLOURS.blocked });
    L.shades.push({ r: R(W * (1 - BUTTONS.width), H * (1 - BUTTONS.fromBottom), W, H), c: COLOURS.buttons });
    L.rects.push({ r: safe, c: COLOURS.safe });
    if (opts.feedCrop) {
      const h45 = W * 5 / 4, top = (H - h45) / 2;
      L.hLines.push({ y: Math.round(top), c: COLOURS.feed }, { y: Math.round(top + h45), c: COLOURS.feed });
    }
    if (opts.gridCrop) {
      const h34 = W * 4 / 3, top = (H - h34) / 2;
      L.hLines.push({ y: Math.round(top), c: COLOURS.grid }, { y: Math.round(top + h34), c: COLOURS.grid });
    }
  } else {
    // 4:5 and 1:1: the profile grid shows a centred 3:4 crop, trimming the sides.
    if (opts.gridCrop) {
      const w34 = H * 3 / 4, left = (W - w34) / 2;
      const safe = R(left, 0, left + w34, H);
      L.safe = safe;
      L.shades.push({ r: R(0, 0, safe.x0, H), c: COLOURS.gridShade });
      L.shades.push({ r: R(safe.x1, 0, W, H), c: COLOURS.gridShade });
      L.vLines.push({ x: safe.x0, c: COLOURS.grid }, { x: safe.x1, c: COLOURS.grid });
    }
  }
  return L;
}

function blend(row, x0, x1, c) {
  const a = c[3] / 255;
  for (let x = Math.max(0, x0); x < x1; x++) {
    const i = x * 4;
    const da = row[i + 3] / 255;
    const oa = a + da * (1 - a);
    if (oa <= 0) continue;
    for (let k = 0; k < 3; k++) row[i + k] = Math.round((c[k] * a + row[i + k] * da * (1 - a)) / oa);
    row[i + 3] = Math.round(oa * 255);
  }
}

/** Render the overlay to PNG bytes at the sequence's exact frame size. */
function renderOverlay(W, H, opts) {
  const L = layout(W, H, opts);
  const t = Math.max(2, Math.round(Math.min(W, H) / 400)); // line thickness
  const dash = Math.max(8, Math.round(Math.min(W, H) / 36));
  const inSpan = (v, a, b) => v >= a && v < b;
  const dashed = (row, x0, x1, c) => {
    for (let x = x0; x < x1; x += dash * 2) blend(row, x, Math.min(x + dash, x1), c);
  };

  return encodePNG(W, H, (y, row) => {
    for (const s of L.shades) if (inSpan(y, s.r.y0, s.r.y1)) blend(row, s.r.x0, s.r.x1, s.c);
    for (const { r, c } of L.rects) {
      if (inSpan(y, r.y0, r.y0 + t) || inSpan(y, r.y1 - t, r.y1)) {
        if (inSpan(y, r.y0, r.y1)) blend(row, r.x0, r.x1, c);
      } else if (inSpan(y, r.y0, r.y1)) {
        blend(row, r.x0, r.x0 + t, c);
        blend(row, r.x1 - t, r.x1, c);
      }
    }
    for (const l of L.hLines) {
      const y0 = l.y - Math.floor(t / 2);
      if (inSpan(y, y0, y0 + t)) dashed(row, 0, W, l.c);
    }
    for (const l of L.vLines) {
      const x0 = Math.min(W - t, Math.max(0, l.x - Math.floor(t / 2)));
      if (Math.floor(y / dash) % 2 === 0) blend(row, x0, x0 + t, l.c);
    }
  });
}

function overlayName(W, H, opts) {
  const parts = ["SAFE ZONE", opts.ratio];
  if (opts.ratio === "9x16") parts.push(opts.reelMode);
  if (opts.ratio === "9x16" && opts.feedCrop) parts.push("feed");
  if (opts.gridCrop) parts.push("grid");
  parts.push(`${W}x${H}`);
  return parts.join(" ") + ".png";
}

module.exports = { RATIOS, REEL_MARGINS, COLOURS, detectRatio, layout, renderOverlay, overlayName };
