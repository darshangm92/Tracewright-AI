// Release 7.1 first run (SPEC section 18): UX-01 ready line (owner decision 58) and UX-02 getting-started checklist
// (owner decisions 59 and 60). Pure module: the panel renders it, the worker stores the milestones.

/**
 * Owner decision 58: the local test pages Tracewright recognizes as ready, explicitly: the fixture server of this
 * repository (`npm run fixtures`, TEST-02) on its two ports. Nothing else that is not Salesforce is ever "ready".
 */
export const LOCAL_TEST_ORIGINS = Object.freeze([
  'http://localhost:4310', 'http://localhost:4311', 'http://127.0.0.1:4310', 'http://127.0.0.1:4311',
]);

/** UX-02 step 1: the org types a user may start with (never Production). */
export const SUPPORTED_ORG_TYPES = Object.freeze(['Sandbox', 'Developer', 'Scratch', 'Trailhead']);

/** UX-02 / owner decision 60: the durable milestones, one per checklist step. */
export const MILESTONES = Object.freeze(['org', 'recorded', 'provider', 'generated']);

/** UX-02 step 2: a stopped recording counts once it has at least this many steps. */
export const MIN_RECORDED_STEPS = 3;

/** UX-01 / owner decision 58 Is this URL one of the approved local test pages? */
export function isLocalTestPage(url) {
  let u;
  try { u = new URL(String(url || '')); } catch { return false; }
  return LOCAL_TEST_ORIGINS.includes(u.origin);
}

/**
 * UX-01 / owner decision 58 The compact ready line of the Record tab, or null when the page is not ready (another
 * message explains why) or a recording runs.
 * - A Salesforce page where recording can start: `Ready to record · <Org type> org · <host>`.
 * - An approved local test page: `Ready · Local test page`.
 * - Any other page: null (never labeled ready because Start happens to be enabled).
 * @param {{url:string, org:{isSalesforce:boolean, orgType:string, host:string}, guard:{blocked:boolean}, active:boolean}} o
 * @returns {{text:string, hint:string}|null}
 */
export function readyLine(o) {
  if (o.active || !/^https?:/.test(o.url || '')) return null;
  const hint = 'Steps appear below as you work.';
  if (o.org.isSalesforce) {
    if (o.guard.blocked) return null;
    return { text: `Ready to record · ${o.org.orgType} org · ${o.org.host}`, hint };
  }
  return isLocalTestPage(o.url) ? { text: 'Ready · Local test page', hint } : null;
}

/**
 * UX-02 / owner decision 60 The checklist from real state. A step is done when its durable milestone is stored, or,
 * for steps 1 and 3, when the live state shows it now (the panel then asks the worker to store the milestone).
 * Steps 2 and 4 come from milestones only: clearing the recording or the results never unticks them.
 * @param {{orgType:string, milestones:any, keySaved:boolean, localReady:boolean}} s
 */
export function checklistState(s) {
  const m = (s.milestones && s.milestones.done) || {};
  const live = { org: SUPPORTED_ORG_TYPES.includes(s.orgType), provider: !!s.keySaved || !!s.localReady };
  const steps = [
    { id: 'org', title: 'Open a Salesforce sandbox, Developer, scratch or Trailhead page', done: !!m.org || live.org },
    { id: 'recorded', title: 'Record a short flow', done: !!m.recorded },
    { id: 'provider', title: 'Choose how to generate', done: !!m.provider || live.provider },
    { id: 'generated', title: 'Generate test cases', done: !!m.generated },
  ];
  const doneCount = steps.filter((x) => x.done).length;
  // Live states not stored yet: the panel asks the worker to store them (the worker checks them again).
  const toStore = ['org', 'provider'].filter((id) => live[id] && !m[id]);
  return { steps, doneCount, allDone: doneCount === steps.length, toStore };
}

/**
 * UX-02 / owner decision 60 Is the card shown? Dismissal wins; Help > Show getting started shows it again; otherwise
 * only on a first run (the worker found no prior activity) until all four steps are done. Unknown milestones (not
 * loaded yet) show nothing, so the card never flashes for an existing user.
 * @param {{onboarding:{dismissed?:boolean, reopened?:boolean}, milestones:any, allDone:boolean}} o
 */
export function showChecklist(o) {
  const ob = o.onboarding || {};
  if (ob.dismissed) return false;
  if (ob.reopened) return true;
  if (!o.milestones) return false;
  if (o.milestones.existingUser) return false;
  return !o.allDone;
}

/**
 * UX-02 / owner decision 60 The milestones record the worker creates once. `existingUser` is true only on evidence of
 * a prior recording or run; no milestone is ticked from that evidence (none is fabricated). `activity` says how the
 * evidence was read: 'none', 'found' or 'unknown' (a store could not be read: treated as no evidence for the card).
 * @param {{recordingSteps:number, resultCases:number, libraryCount:number|null, historyCount:number|null, usageCalls:number}} e
 */
export function initialMilestones(e, now = Date.now()) {
  const known = [e.recordingSteps, e.resultCases, e.usageCalls].concat(e.libraryCount == null ? [] : [e.libraryCount], e.historyCount == null ? [] : [e.historyCount]);
  const found = known.some((n) => n > 0);
  const unknown = e.libraryCount == null || e.historyCount == null;
  return { v: 1, createdAt: now, existingUser: found, activity: found ? 'found' : unknown ? 'unknown' : 'none', done: {} };
}

/**
 * UX-02 / owner decision 60 Add one milestone (kept forever, first time wins). Unknown ids are ignored.
 * @returns {any} the new record, or the same object when nothing changed
 */
export function withMilestone(record, id, now = Date.now()) {
  if (!MILESTONES.includes(id)) return record;
  const r = record || initialMilestones({ recordingSteps: 0, resultCases: 0, libraryCount: null, historyCount: null, usageCalls: 0 }, now);
  if (r.done && r.done[id]) return r;
  return { ...r, done: { ...(r.done || {}), [id]: now } };
}
