// EXP-11 Filenames: tracewright-<artifact>-<object-or-page>-<YYYYMMDD-HHmm>.<ext>, lowercase, safe characters only.
import { APP_SLUG } from '../constants.js';

/** Lowercase, [a-z0-9-] only, collapsed dashes, at most 40 characters. */
export function slugPart(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
    .replace(/-$/, '');
}

function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/**
 * EXP-11 Build an export filename.
 * @param {string} artifact e.g. "testcases"
 * @param {string} objectOrPage e.g. "SBQQ__Quote__c" or "record-view"
 * @param {string} ext without dot
 * @param {Date} [date]
 */
export function exportFilename(artifact, objectOrPage, ext, date = new Date()) {
  const a = slugPart(artifact) || 'export';
  const o = slugPart(objectOrPage) || 'page';
  const e = String(ext || 'txt').toLowerCase().replace(/[^a-z0-9]/g, '') || 'txt';
  return `${APP_SLUG}-${a}-${o}-${stamp(date)}.${e}`;
}

/** AUTO-10 The base name of a script path: no folder, no extension, no `.spec`/`.test` suffix, no `test_` prefix. */
export function scriptBaseName(path) {
  const base = String(path || '').split(/[\/]/).pop() || '';
  return base.replace(/\.(ts|tsx|js|mjs|cjs|py|java|cs|txt)$/i, '').replace(/\.(spec|test)$/i, '').replace(/^test_/i, '');
}

/** AUTO-10 The class a Java or C# file declares (the public one first), or ''. */
export function classNameIn(code) {
  const src = String(code || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const pub = /^\s*public\s+(?:(?:final|abstract|sealed|static|partial)\s+)*class\s+([A-Za-z_]\w*)/m.exec(src);
  if (pub) return pub[1];
  const any = /^\s*(?:(?:internal|final|abstract|sealed|static|partial)\s+)*class\s+([A-Za-z_]\w*)/m.exec(src);
  return any ? any[1] : '';
}

function pascal(s) {
  return slugPart(s).split('-').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('') || 'TracewrightTest';
}

/**
 * AUTO-10 Native filename for a generated file: TypeScript `<name>.spec.ts`; JavaScript `<name>.spec.js`
 * (Playwright) or `<name>.test.js` (Selenium); Python `test_<name>.py`; Java and C# the class name found in the code.
 * Files that are not specs keep their own name when it has the language's extension (for example `conftest.py`).
 * @param {{path:string, role?:string, content:string}} file
 * @param {'playwright'|'selenium'} framework
 * @param {string} language
 * @param {string} [fallbackName] used when the path gives no name
 */
export function nativeFilename(file, framework, language, fallbackName) {
  const name = scriptBaseName(file.path) || fallbackName || 'tracewright';
  const kebab = slugPart(name) || 'tracewright';
  const spec = (file.role || 'spec') === 'spec';
  const own = String(file.path || '').split(/[\/]/).pop() || '';
  // AUTO-04 data files keep their own .json or .csv name (CSV for JUnit @CsvFileSource, JSON elsewhere).
  if (file.role === 'data') return /^[\w.-]+\.(json|csv)$/i.test(own) ? own : `${kebab}.${language === 'Java' ? 'csv' : 'json'}`;
  switch (language) {
    case 'Java': return `${classNameIn(file.content) || pascal(name)}.java`;
    case 'C#': return `${classNameIn(file.content) || pascal(name)}.cs`;
    case 'Python':
      if (!spec && /^[\w-]+\.py$/.test(own)) return own;
      return spec ? `test_${kebab.replace(/-/g, '_')}.py` : `${kebab.replace(/-/g, '_')}.py`;
    case 'TypeScript':
      if (!spec && /^[\w.-]+\.ts$/.test(own)) return own;
      return spec ? `${kebab}.spec.ts` : `${kebab}.ts`;
    case 'JavaScript':
      if (!spec && /^[\w.-]+\.js$/.test(own)) return own;
      if (!spec) return `${kebab}.js`;
      return framework === 'selenium' ? `${kebab}.test.js` : `${kebab}.spec.js`;
    default: return `${kebab}.txt`;
  }
}
