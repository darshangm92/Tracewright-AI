// AUTO-05, AUTO-07, AUTO-09, AUTO-10, owner decisions 13 and 16: pure helpers around generated scripts.
// No DOM, no chrome.*: used by the worker (job), the panel (tab) and the unit tests.
import { LANGUAGE_INFO } from './constants.js';
import { validate, AUTOMATION_SCHEMA, AUTOMATION_FILE_SCHEMA, AUTOMATION_LOCATOR_SCHEMA } from './schema.js';
import { nativeFilename, slugPart, exportFilename } from './exporters/filenames.js';
import { masking } from './dual.js';
import { safeZipPath } from './zip.js';

// ------------------------------------------------------------------ login steps (AUTO-05)

function regexList(list) {
  const out = [];
  for (const src of list || []) {
    try { out.push(new RegExp(src, 'i')); } catch { /* invalid user pattern: skipped */ }
  }
  return out;
}

/** The id from a `#id` selector in the login form config. */
function idOf(sel) {
  const m = /^#([\w-]+)$/.exec(String(sel || '').trim());
  return m ? m[1] : '';
}

/**
 * AUTO-05 Is this recorded event part of a login? True on a login URL (`login.urlPatterns`), or on a login-form path
 * (`login.formPaths`) when the target is one of the standard login form controls (`login.form`).
 * @param {any} event
 * @param {{urlPatterns?:string[], formPaths?:string[], form?:Record<string,string>}} loginCfg sfConfig.login
 */
export function isLoginEvent(event, loginCfg) {
  if (!event || !loginCfg) return false;
  const url = String(event.url || '');
  if (regexList(loginCfg.urlPatterns).some((re) => re.test(url))) return true;
  let path = '';
  try { path = new URL(url).pathname; } catch { return false; }
  if (!regexList(loginCfg.formPaths).some((re) => re.test(path))) return false;
  const ids = new Set(Object.values(loginCfg.form || {}).map(idOf).filter(Boolean));
  const t = event.target;
  return !!t && (ids.has(t.id) || ids.has(t.name));
}

/**
 * AUTO-05 Split recorded events into the ones to automate and the login steps the login strategy replaces.
 * Values typed during login (a username) are returned so the code checks can flag them if they leak into code.
 */
export function splitLoginSteps(events, loginCfg) {
  const page = (url) => { try { const u = new URL(url); return u.origin + u.pathname; } catch { return ''; } };
  const all = events || [];
  // A navigation to a page where login steps happened (a My Domain root before sign-in) is part of the login.
  const loginPages = new Set(all.filter((e) => e.type !== 'navigate' && isLoginEvent(e, loginCfg)).map((e) => page(e.url)).filter(Boolean));
  const kept = [];
  const removed = [];
  for (const e of all) (isLoginEvent(e, loginCfg) || (e.type === 'navigate' && loginPages.has(page(e.url))) ? removed : kept).push(e);
  const typed = removed
    .filter((e) => (e.type === 'change' || e.type === 'select') && !e.masked && e.value && String(e.value).length >= 3)
    .map((e) => String(e.value));
  return { kept, removed, typedValues: [...new Set(typed)] };
}

// ------------------------------------------------------------------ code checks (decision 13)

/** Owner decision 13: patterns the generated code must not contain, even when a reference script uses them. */
export const CODE_CHECKS = [
  {
    id: 'first',
    re: /\.(?:first|last)\b(?!\s*=)|\.(?:First|Last)(?:Async)?\b|\.[nN]th\s*\(/,
    text: 'takes the first, last or n-th match. Decision 7: filter on visibility and scope to a container instead.',
  },
  {
    id: 'sleep',
    re: /\b(?:waitForTimeout|wait_for_timeout|WaitForTimeoutAsync|sleep|Sleep)\s*\(|\bTask\.Delay\s*\(|(?<![.\w])setTimeout\s*\(/,
    text: 'waits a fixed time. AUTO-01: no fixed sleeps; wait for the outcome (spinner hidden, toast shown).',
  },
  {
    id: 'contains',
    re: /contains\(\s*(?:text\(\)|\.\s*,|string\(\)|normalize-space\(\s*(?:\.|text\(\))?\s*\)\s*,)/,
    text: 'matches text with XPath contains(). Decision 7: exact text with normalize-space(.)= only.',
  },
  {
    id: 'implicit',
    re: /implicitlyWait|implicitly_wait|ImplicitWait|\bimplicit\s*:/,
    text: 'sets an implicit wait. Decision 7: explicit waits only; never mix implicit and explicit waits.',
  },
  {
    id: 'session',
    re: /\/secur\/frontdoor\.jsp\?|[?&]sid=[\w!.]/,
    text: 'contains a session URL. AUTO-05: read SF_FRONTDOOR_URL from the environment.',
  },
];

const ID_IN_CODE = /#([A-Za-z_][\w-]*)|\[id\s*=\s*\\?["']([^"'\\]+)|@id\s*=\s*\\?["']([^"'\\]+)|By\.(?:id|Id)\s*\(\s*["']([^"']+)|By\.ID\s*,\s*["']([^"']+)/g;

/**
 * Owner decision 13 / AUTO-06 / AUTO-05 Check generated code. Returns one issue per offending line.
 * @param {{name:string, content:string}[]} files
 * @param {{unstablePatterns?:string[], loginValues?:string[]}} opts
 * @returns {{file:string, line:number, check:string, text:string}[]}
 */
export function codeIssues(files, opts = {}) {
  const unstable = regexList(opts.unstablePatterns);
  const secrets = (opts.loginValues || []).filter(Boolean);
  const issues = [];
  for (const f of files || []) {
    String(f.content || '').split('\n').forEach((line, i) => {
      const code = line.replace(/^\s*(?:\/\/|#(?![\w-])|\*|\/\*).*$/, ''); // whole-line comments are not code
      if (!code.trim()) return;
      for (const c of CODE_CHECKS) {
        if (c.re.test(code)) issues.push({ file: f.name, line: i + 1, check: c.id, text: c.text });
      }
      for (const m of code.matchAll(ID_IN_CODE)) {
        const id = m.slice(1).find(Boolean);
        if (id && unstable.some((re) => re.test(id))) {
          issues.push({ file: f.name, line: i + 1, check: 'unstable', text: `uses the id "${id}", which matches an unstable pattern (REC-04). Use a stable attribute, role or label.` });
        }
      }
      for (const v of secrets) {
        if (code.includes(v)) issues.push({ file: f.name, line: i + 1, check: 'credential', text: 'contains a value typed on the login page. AUTO-05: credentials come from environment variables only.' });
      }
    });
  }
  return issues;
}

// ------------------------------------------------------------------ gaps as TODO comments (AUTO-07)

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The text after TODO in every TODO comment of the code. */
export function todoComments(content) {
  const out = [];
  for (const m of String(content || '').matchAll(/(?:\/\/|#|\/\*|\*)\s*TODO\b[\s:().-]*([^\n]*)/g)) out.push(m[1].replace(/\*\/\s*$/, '').trim());
  return out;
}

/** Is a gap written as a TODO somewhere in the code? Compared on letters and digits, by the gap's first 40. */
export function gapHasTodo(gap, todos) {
  const g = norm(gap);
  if (!g) return true;
  const head = g.slice(0, 40);
  return todos.some((t) => {
    const n = norm(t);
    return n && (n.includes(head) || (n.length >= 20 && g.includes(n)));
  });
}

/**
 * AUTO-07 Every gap must also be a TODO comment in the code. Gaps the model left out of the code are added as TODO
 * comments at the top of the spec file (or the first file), with a warning.
 * @returns {{files:object[], added:string[]}}
 */
export function ensureGapTodos(files, gaps, language) {
  const todos = files.flatMap((f) => todoComments(f.content));
  const missing = (gaps || []).filter((g) => !gapHasTodo(g, todos));
  if (!missing.length || !files.length) return { files, added: [] };
  const c = (LANGUAGE_INFO[language] || LANGUAGE_INFO.TypeScript).comment;
  const idx = Math.max(0, files.findIndex((f) => f.role === 'spec'));
  const header = [`${c} TODO: gaps reported for this script (added by Tracewright, AUTO-07):`, ...missing.map((g) => `${c} TODO: ${String(g).replace(/\s*\n\s*/g, ' ')}`), ''].join('\n');
  const out = files.map((f, i) => (i === idx ? { ...f, content: header + '\n' + f.content } : f));
  return { files: out, added: missing };
}

// ------------------------------------------------------------------ the A.2 output

/**
 * AUTO-09 Selected case ids that no file mentions. Test names carry the case id: "TC-001" in a title, tc_001 or TC001
 * in a function or method name.
 */
export function missingCases(files, caseIds) {
  const text = (files || []).map((f) => f.content).join('\n');
  return (caseIds || []).filter((id) => {
    const m = /^([A-Za-z]+)-(\d+)$/.exec(id);
    const re = m ? new RegExp(`(?<![A-Za-z0-9])${m[1]}[-_]?${m[2]}(?!\\d)`, 'i') : new RegExp(`\\b${id.replace(/[^\w-]/g, '')}\\b`);
    return !re.test(text);
  });
}

/** Give every file its AUTO-10 native filename, unique within the run. */
function nameFiles(files, framework, language, fallbackName, taken = new Set()) {
  return files.map((f) => {
    let name = nativeFilename(f, framework, language, fallbackName);
    if (taken.has(name)) {
      const dot = name.indexOf('.') > 0 ? name.indexOf('.') : name.length;
      let n = 2;
      while (taken.has(`${name.slice(0, dot)}${language === 'Python' ? '_' : '-'}${n}${name.slice(dot)}`)) n++;
      name = `${name.slice(0, dot)}${language === 'Python' ? '_' : '-'}${n}${name.slice(dot)}`;
    }
    taken.add(name);
    return { ...f, name };
  });
}

const strList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : []);

/**
 * AUTO-07 / AUTO-09 / AUTO-10 / decision 13 Validate and normalize the Appendix A.2 output.
 * @param {any} parsed parsed model JSON (or `{files}` salvaged from truncated output)
 * @param {{framework:'playwright'|'selenium', language:string, caseIds:string[], truncated?:boolean,
 *   hasReference?:boolean, unstablePatterns?:string[], loginValues?:string[], fallbackName?:string}} opts
 */
export function processAutomation(parsed, opts) {
  const warnings = [];
  const errs = validate(parsed, AUTOMATION_SCHEMA);
  if (errs.length) {
    return { files: [], locators: [], gaps: [], assumptions: [], deviations: [], followsReference: false, issues: [], missingCases: opts.caseIds.slice(), warnings: ['The response does not match the script format: ' + errs.slice(0, 3).join('; ')] };
  }
  if (parsed.framework && parsed.framework !== opts.framework) warnings.push(`The response says framework "${parsed.framework}"; ${opts.framework} was requested.`);
  if (parsed.language && parsed.language !== opts.language) warnings.push(`The response says language "${parsed.language}"; ${opts.language} was requested.`);

  let files = [];
  parsed.files.forEach((raw, i) => {
    const f = raw && typeof raw === 'object' ? { path: String(raw.path || '').trim(), role: ['spec', 'page', 'data', 'setup'].includes(raw.role) ? raw.role : 'spec', content: typeof raw.content === 'string' ? raw.content.replace(/\r\n/g, '\n') : '' } : null;
    const e = f ? validate(f, AUTOMATION_FILE_SCHEMA) : ['not an object'];
    if (e.length) warnings.push(`Dropped file #${i + 1}: ${e.slice(0, 2).join('; ')}`);
    else files.push(f);
  });
  const locators = (parsed.locators || []).filter((l) => l && typeof l === 'object' && !validate(l, AUTOMATION_LOCATOR_SCHEMA).length);
  if (parsed.locators && locators.length < parsed.locators.length) warnings.push(`${parsed.locators.length - locators.length} structured locator(s) did not match the format and were dropped.`);
  const gaps = strList(parsed.gaps);
  const assumptions = strList(parsed.assumptions);
  let deviations = strList(parsed.deviations);
  if (!opts.hasReference && deviations.length) {
    warnings.push('The response listed deviations, but no reference script was given. They were dropped.');
    deviations = [];
  }

  const todo = ensureGapTodos(files, gaps, opts.language);
  files = nameFiles(todo.files, opts.framework, opts.language, opts.fallbackName);
  if (todo.added.length) warnings.push(`${todo.added.length} gap(s) had no TODO comment in the code. They were added at the top of ${files[Math.max(0, files.findIndex((f) => f.role === 'spec'))].name}.`);

  const missing = missingCases(files, opts.caseIds);
  if (opts.truncated) warnings.push('The response was cut off at the output limit. Files that were not complete were dropped.');
  if (!files.length) warnings.push('No complete file in the response.');
  if (missing.length && files.length) warnings.push(`No test was found for ${missing.join(', ')}.`);

  return {
    files,
    locators,
    gaps,
    assumptions,
    deviations,
    followsReference: !!opts.hasReference && parsed.followsReference !== false,
    issues: codeIssues(files, { unstablePatterns: opts.unstablePatterns, loginValues: opts.loginValues }),
    missingCases: missing,
    warnings,
  };
}

/**
 * AUTO-09 Append a follow-up run ("Generate the remaining cases") to the run it continues: files are added with
 * unique names; lists are merged without duplicates; the missing cases are the follow-up's.
 */
export function mergeRuns(prev, next) {
  const union = (a, b) => [...new Set([...(a || []), ...(b || [])])];
  const taken = new Set(prev.files.map((f) => f.name));
  const added = next.files.map((f) => {
    if (!taken.has(f.name)) { taken.add(f.name); return f; }
    const dot = f.name.indexOf('.') > 0 ? f.name.indexOf('.') : f.name.length;
    const sep = next.language === 'Python' ? '_' : '-';
    let n = 2;
    while (taken.has(`${f.name.slice(0, dot)}${sep}${n}${f.name.slice(dot)}`)) n++;
    const name = `${f.name.slice(0, dot)}${sep}${n}${f.name.slice(dot)}`;
    taken.add(name);
    return { ...f, name };
  });
  return {
    ...next,
    id: prev.id,
    createdAt: prev.createdAt,
    caseIds: union(prev.caseIds, next.caseIds),
    files: [...prev.files, ...added],
    locators: [...(prev.locators || []), ...(next.locators || [])],
    gaps: union(prev.gaps, next.gaps),
    recordingGaps: union(prev.recordingGaps, next.recordingGaps),
    assumptions: union(prev.assumptions, next.assumptions),
    deviations: union(prev.deviations, next.deviations),
    issues: [...(prev.issues || []), ...(next.issues || [])],
    maskMap: next.maskMap && next.maskMap.length >= (prev.maskMap || []).length ? next.maskMap : prev.maskMap,
    // Owner decision 34: an unknown cost stays unknown (null), never zero.
    costUsd: prev.costUsd === null || next.costUsd === null ? null : (prev.costUsd || 0) + (next.costUsd || 0),
    calls: [...(prev.calls || []), ...(next.calls || [])],
    durationMs: (prev.durationMs || 0) + (next.durationMs || 0),
    usage: {
      inputTokens: ((prev.usage && prev.usage.inputTokens) || 0) + ((next.usage && next.usage.inputTokens) || 0),
      outputTokens: ((prev.usage && prev.usage.outputTokens) || 0) + ((next.usage && next.usage.outputTokens) || 0),
      reasoningTokens: ((prev.usage && prev.usage.reasoningTokens) || 0) + ((next.usage && next.usage.reasoningTokens) || 0),
      estimated: !!((prev.usage && prev.usage.estimated) || (next.usage && next.usage.estimated)),
    },
    continuations: (prev.continuations || 0) + 1,
  };
}

// ------------------------------------------------------------------ value mode and exports

/**
 * Owner decision 16: the files as shown and downloaded. "original" restores SEC-02 placeholders such as <EMAIL_1>
 * from the run's local mapping; `<MASKED>` has no original and stays.
 */
export function filesForMode(run, valueMode) {
  if (!run || !run.files) return [];
  if (valueMode !== 'original' || !run.maskMap || !run.maskMap.length) return run.files;
  return run.files.map((f) => ({ ...f, content: masking.unmaskText(f.content, run.maskMap) }));
}

function fence(content) {
  let f = '```';
  while (content.includes(f)) f += '`';
  return f;
}

/** AUTO-10 "All files as .md": one fenced block per file with its path, then gaps, assumptions and deviations. */
export function filesToMarkdown(run, files) {
  const info = LANGUAGE_INFO[run.language] || { fence: '' };
  const out = [`# Automation: ${run.frameworkLabel || run.framework} ${run.language}`, ''];
  if (run.caseIds && run.caseIds.length) out.push(`Cases: ${run.caseIds.join(', ')}`, '');
  for (const f of files) {
    const fe = fence(f.content);
    out.push(`## ${f.path || f.name}`, '', `File: \`${f.name}\` (${f.role})`, '', `${fe}${info.fence}`, f.content.replace(/\n+$/, ''), fe, '');
  }
  const section = (title, list) => { if (list && list.length) out.push(`## ${title}`, '', ...list.map((x) => `- ${x}`), ''); };
  section('Gaps', run.gaps);
  section('Gaps in the recording', run.recordingGaps);
  section('Assumptions', run.assumptions);
  section('Deviations from reference', run.deviations);
  return out.join('\n');
}

/**
 * Phase 6 zip export (decision 48) / AUTO-03 / AUTO-10 / EXP-07: the archive file name,
 * `tracewright-scripts-<framework>-<language>-<YYYYMMDD-HHmm>.zip` (EXP-11).
 */
export function scriptZipName(run, date = new Date()) {
  const lang = String(run.language || '').replace(/#/g, 'sharp');
  return exportFilename('scripts', `${run.framework || 'scripts'}-${lang}`, 'zip', date);
}

/**
 * Phase 6 zip export (decision 48) / AUTO-03 / AUTO-10 / EXP-07: what goes into the script archive. Each file keeps
 * the folder of the path the model gave (cleaned with `safeZipPath`, so nothing lands outside the archive folder)
 * and its native name (AUTO-10). Data files keep exact values (decision 35). The files come from `filesForMode`, so
 * the value mode applies (decision 16). A README.txt lists the files, the value mode, code checks, gaps,
 * assumptions and deviations; it is named TRACEWRIGHT-README.txt when the run has its own README.txt.
 * @param {any} run the automation run
 * @param {{name:string, path?:string, role?:string, content:string}[]} files from `filesForMode(run, valueMode)`
 * @param {{valueMode?:string}} [opts]
 * @returns {{entries:{path:string, data:string}[], readme:string, renamed:string[]}}
 */
export function scriptArchive(run, files, opts = {}) {
  const taken = new Set();
  const renamed = [];
  const entries = files.map((f) => {
    const rawDir = String(f.path || '').replace(/\\/g, '/').split('/').slice(0, -1).join('/');
    const dir = safeZipPath(rawDir);
    const name = safeZipPath(f.name).replace(/\//g, '-') || 'file.txt';
    let path = dir ? `${dir}/${name}` : name;
    if (taken.has(path.toLowerCase())) {
      const dot = path.lastIndexOf('.') > path.lastIndexOf('/') + 1 ? path.lastIndexOf('.') : path.length;
      let n = 2;
      while (taken.has(`${path.slice(0, dot)}-${n}${path.slice(dot)}`.toLowerCase())) n++;
      path = `${path.slice(0, dot)}-${n}${path.slice(dot)}`;
    }
    taken.add(path.toLowerCase());
    if (dir !== rawDir.split('/').filter((s) => s && s !== '.').join('/')) renamed.push(`${f.path} -> ${path}`);
    return { path, data: f.content, role: f.role || 'spec' };
  });
  const readmeName = taken.has('readme.txt') ? 'TRACEWRIGHT-README.txt' : 'README.txt';
  const original = opts.valueMode === 'original' && run.maskMap && run.maskMap.length;
  const out = [`Tracewright AI: ${run.frameworkLabel || run.framework} ${run.language} scripts`, ''];
  if (run.caseIds && run.caseIds.length) out.push(`Cases: ${run.caseIds.join(', ')}`);
  if (run.model) out.push(`Model: ${run.model}`);
  out.push(original
    ? 'Values: original values restored on this computer. The model saw placeholders such as <EMAIL_1>. <MASKED> values have no original and stay masked. Share this archive only where those values may go.'
    : 'Values: masked placeholders such as <EMAIL_1>, exactly as the model wrote them. <MASKED> values have no original.', '');
  const section = (title, list, empty) => {
    if (list && list.length) out.push(title, ...list.map((x) => `- ${x}`), '');
    else if (empty) out.push(title, `- ${empty}`, '');
  };
  section('Files', entries.map((e) => (e.role === 'data'
    ? `${e.path} (test data: values are exact, so a value starting with =, +, - or @ is data; not protected for spreadsheet apps, edit it in a code editor)`
    : `${e.path} (${e.role})`)));
  if (run.structure === 'pom') out.push('Locators in the page classes are marked NOT YET CONFIRMED. Add a dated CONFIRMED note after running each one on your org.', '');
  section('Not covered (generate the remaining cases in Tracewright)', run.missingCases);
  section('Code checks: fix these lines before running the script', (run.issues || []).map((i) => `${i.file} line ${i.line}: ${i.text}`));
  section('Gaps (each is also a TODO comment in the code)', run.gaps, 'None reported.');
  section('Gaps in the recording', run.recordingGaps);
  section('Assumptions', run.assumptions);
  section('Deviations from reference', run.deviations);
  section('Folders changed so every file stays inside the archive', renamed);
  const readme = out.join('\n').replace(/\n+$/, '\n');
  return { entries: [...entries.map(({ path, data }) => ({ path, data })), { path: readmeName, data: readme }], readme, renamed };
}

/** A name for the run's files when the model gives no usable path: the object or page from the context. */
export function fallbackScriptName(context) {
  const c = context || {};
  return slugPart([c.objectApiName, c.pageType].filter(Boolean).join(' ')) || 'salesforce-flow';
}

// ------------------------------------------------------------------ AUTO-08 Fix with AI

/** AUTO-08 The files a locator is used in (matched on path or name), or every file when `usedIn` names none. */
export function filesUsing(run, loc) {
  const used = ((loc && loc.usedIn) || []).map((u) => String(u).replace(/\.[a-z]+$/i, '')).filter(Boolean);
  const hit = (run.files || []).filter((f) => used.some((u) => String(f.path || '').includes(u) || String(f.name || '').includes(u.split('/').pop())));
  return hit.length ? hit : run.files || [];
}

/** AUTO-08 How often the old code text occurs in the files that use the locator. */
export function fixOccurrences(run, loc, oldCode) {
  if (!oldCode) return 0;
  return filesUsing(run, loc).reduce((n, f) => n + (String(f.content).split(oldCode).length - 1), 0);
}

/**
 * AUTO-08 / plan assumption 11 Apply an accepted fix by exact string replacement: every occurrence of the old code
 * text in the files that use the locator. Refused when the text is not found. The structured locator is replaced.
 * @param {any} run automation run
 * @param {{locatorId:string, locator:any, oldCode:string, newCode:string}} fix
 * @param {{unstablePatterns?:string[], loginValues?:string[]}} [checks] for the code checks
 * @returns {{ok:true, run:any, replaced:number}|{ok:false, error:string}}
 */
export function applyLocatorFix(run, fix, checks = {}) {
  const loc = (run.locators || []).find((l) => l.id === fix.locatorId);
  if (!loc) return { ok: false, error: `Locator ${fix.locatorId} is no longer in this run.` };
  const targets = new Set(filesUsing(run, loc).map((f) => f.name));
  let replaced = 0;
  const files = run.files.map((f) => {
    if (!targets.has(f.name)) return f;
    const parts = String(f.content).split(fix.oldCode);
    if (parts.length < 2) return f;
    replaced += parts.length - 1;
    return { ...f, content: parts.join(fix.newCode) };
  });
  if (!replaced) return { ok: false, error: 'The code to replace was not found in the files that use this locator, so nothing was changed. Try again.' };
  const locators = run.locators.map((l) => (l.id === fix.locatorId ? { ...fix.locator, id: l.id, usedIn: fix.locator.usedIn && fix.locator.usedIn.length ? fix.locator.usedIn : l.usedIn, fixedAt: Date.now() } : l));
  return {
    ok: true,
    replaced,
    run: {
      ...run,
      files,
      locators,
      issues: codeIssues(files, checks),
      fixes: [...(run.fixes || []), { at: Date.now(), locatorId: fix.locatorId, from: loc, to: fix.locator, oldCode: fix.oldCode, newCode: fix.newCode, replaced }],
    },
  };
}
