// TOOL-03 Match case titles across two suites by similarity: normalized words, Jaccard index of at least 0.6, best
// pairs first, one match per title. Pure module.

export const TITLE_MATCH_MIN = 0.6;
const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'be', 'it', 'its', 'by', 'at', 'from', 'when', 'that', 'this']);

/** The comparable words of a title: lowercase, letters and digits, no stop words. */
export function titleWords(title) {
  return new Set(String(title || '').toLowerCase().replace(/[^a-z0-9À-ɏ]+/g, ' ').split(' ').filter((w) => w && !STOP.has(w)));
}

/** Jaccard similarity of two titles (0 to 1). */
export function titleSimilarity(a, b) {
  const x = titleWords(a);
  const y = titleWords(b);
  if (!x.size && !y.size) return 1;
  let inter = 0;
  for (const w of x) if (y.has(w)) inter++;
  return inter / (x.size + y.size - inter);
}

/**
 * TOOL-03 Pair titles of A and B.
 * @param {{id:string, title:string}[]} a
 * @param {{id:string, title:string}[]} b
 * @returns {{both:{a:string, b:string, aTitle:string, bTitle:string, score:number}[], onlyA:{id:string, title:string}[], onlyB:{id:string, title:string}[]}}
 */
export function matchTitles(a, b, min = TITLE_MATCH_MIN) {
  const pairs = [];
  a.forEach((x, i) => b.forEach((y, j) => { const s = titleSimilarity(x.title, y.title); if (s >= min) pairs.push({ i, j, s }); }));
  pairs.sort((p, q) => q.s - p.s || p.i - q.i || p.j - q.j);
  const usedA = new Set();
  const usedB = new Set();
  const both = [];
  for (const p of pairs) {
    if (usedA.has(p.i) || usedB.has(p.j)) continue;
    usedA.add(p.i);
    usedB.add(p.j);
    both.push({ a: a[p.i].id, b: b[p.j].id, aTitle: a[p.i].title, bTitle: b[p.j].title, score: Math.round(p.s * 100) / 100 });
  }
  both.sort((p, q) => a.findIndex((x) => x.id === p.a) - a.findIndex((x) => x.id === q.a));
  return {
    both,
    onlyA: a.filter((_, i) => !usedA.has(i)).map((x) => ({ id: x.id, title: x.title })),
    onlyB: b.filter((_, j) => !usedB.has(j)).map((x) => ({ id: x.id, title: x.title })),
  };
}
