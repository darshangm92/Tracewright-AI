// GEN-13 Compare two runs: cases added, removed and changed, matched by case ID. Pure module.
import { caseHash } from './case-edit.js';

/**
 * GEN-13 "Compare two runs (added, removed, changed case titles)". A case whose title is the same but whose content
 * differs is listed under `contentChanged`, so an edit is not hidden.
 * @param {any[]} a cases of the first (older) run
 * @param {any[]} b cases of the second run
 */
export function compareRuns(a, b) {
  const A = new Map((a || []).map((c) => [c.id, c]));
  const B = new Map((b || []).map((c) => [c.id, c]));
  const added = [];
  const removed = [];
  const changed = [];
  const contentChanged = [];
  let same = 0;
  for (const [id, c] of A) {
    const d = B.get(id);
    if (!d) { removed.push({ id, title: c.title }); continue; }
    if (c.title !== d.title) changed.push({ id, before: c.title, after: d.title });
    else if (caseHash(c) !== caseHash(d)) contentChanged.push({ id, title: d.title });
    else same++;
  }
  for (const [id, c] of B) if (!A.has(id)) added.push({ id, title: c.title });
  const byId = (x, y) => (Number(x.id.replace(/\D/g, '')) || 0) - (Number(y.id.replace(/\D/g, '')) || 0);
  return { added: added.sort(byId), removed: removed.sort(byId), changed: changed.sort(byId), contentChanged: contentChanged.sort(byId), same };
}
