// REC-09 Pure helpers for screenshots: blackout rectangles in image pixels, retention pruning, file names. No chrome.*.

/** REC-09 defaults (both editable in Settings, SEC-08). */
export const SHOT_MAX_MB_DEFAULT = 200;
export const SHOT_MAX_DAYS_DEFAULT = 30;
export const SHOT_DELAY_MS = 400;
/** Chrome's quota: at most 2 captureVisibleTab calls per second. */
export const SHOT_MIN_GAP_MS = 500;
export const SHOT_QUALITY = 60;

/**
 * REC-09 Viewport rectangles (CSS pixels) to image rectangles (device pixels), padded, clipped to the image, rounded
 * outward. Rectangles fully outside the image are dropped.
 * @param {{x:number, y:number, w:number, h:number}[]} rects
 * @param {{w:number, h:number}} viewport
 * @param {{w:number, h:number}} image
 * @param {number} [pad] CSS pixels added on every side
 */
export function deviceRects(rects, viewport, image, pad = 2) {
  const sx = viewport && viewport.w ? image.w / viewport.w : 1;
  const sy = viewport && viewport.h ? image.h / viewport.h : sx;
  const out = [];
  for (const r of rects || []) {
    const x0 = Math.max(0, Math.floor((r.x - pad) * sx));
    const y0 = Math.max(0, Math.floor((r.y - pad) * sy));
    const x1 = Math.min(image.w, Math.ceil((r.x + r.w + pad) * sx));
    const y1 = Math.min(image.h, Math.ceil((r.y + r.h + pad) * sy));
    if (x1 > x0 && y1 > y0) out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return out;
}

/**
 * REC-09 / SEC-08 Which screenshots to delete: older than the age cap, then the oldest until the total fits the size
 * cap. Metadata only (the images are never loaded for this).
 * @param {{id:string, size:number, capturedAt:number}[]} metas
 * @param {{maxBytes:number, maxAgeMs:number, now:number}} caps
 * @returns {string[]}
 */
export function pruneShots(metas, caps) {
  const list = (metas || []).slice().sort((a, b) => a.capturedAt - b.capturedAt);
  const drop = new Set();
  for (const m of list) if (caps.maxAgeMs > 0 && caps.now - m.capturedAt > caps.maxAgeMs) drop.add(m.id);
  let total = list.filter((m) => !drop.has(m.id)).reduce((n, m) => n + (m.size || 0), 0);
  for (const m of list) {
    if (total <= caps.maxBytes) break;
    if (drop.has(m.id)) continue;
    drop.add(m.id);
    total -= m.size || 0;
  }
  return [...drop];
}

/** SEC-08 "34 MB in 412 screenshots". */
export function shotUsageText(metas) {
  const ok = (metas || []).filter((m) => m.status === 'ok');
  const bytes = ok.reduce((n, m) => n + (m.size || 0), 0);
  const size = bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${size} in ${ok.length} screenshot${ok.length === 1 ? '' : 's'}`;
}

/** REC-09 Why a step has no screenshot, in words for the step list. */
export const SKIP_TEXT = {
  rate: 'no screenshot (steps came faster than Chrome allows captures)',
  hidden: 'no screenshot (the tab was not visible)',
  permission: 'no screenshot (access to all sites is not granted)',
  maskedFrame: 'no screenshot (a masked field in a frame could not be located, so nothing was stored)',
  error: 'no screenshot (the capture failed)',
};
