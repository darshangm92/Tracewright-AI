// EXP-03 Plain text export, 100-character wrap. Pure module.

export const WRAP = 100;

/** Word-wrap one paragraph to `width`, indenting continuation lines by `indent` spaces. */
export function wrap(text, width = WRAP, indent = 0) {
  const words = String(text == null ? '' : text).split(/\s+/).filter(Boolean);
  const pad = ' '.repeat(indent);
  const out = [];
  // The first line has the full width; continuation lines lose the indent.
  const limit = () => (out.length ? width - indent : width);
  let line = '';
  for (let w of words) {
    if (line && line.length + 1 + w.length <= limit()) { line += ' ' + w; continue; }
    if (line) { out.push(line); line = ''; }
    while (w.length > limit()) {
      const l = limit();
      out.push(w.slice(0, l));
      w = w.slice(l);
    }
    line = w;
  }
  if (line) out.push(line);
  return out.map((l, i) => (i === 0 ? l : pad + l)).join('\n');
}

/**
 * Wrap text that may contain newlines (each line wrapped on its own). The first line is assumed to follow
 * a prefix of `indent` characters, so it gets `width - indent` too.
 */
function wrapBlock(text, width, indent) {
  return String(text == null ? '' : text)
    .split('\n')
    .map((l) => wrap(l, width - indent, 0).split('\n').join('\n' + ' '.repeat(indent)))
    .join('\n' + ' '.repeat(indent));
}

function field(label, value) {
  const prefix = `${label}: `;
  return prefix + wrapBlock(value, WRAP, prefix.length);
}

function list(label, arr) {
  if (!arr || !arr.length) return `${label}: -`;
  return `${label}:\n` + arr.map((x) => '  - ' + wrapBlock(x, WRAP, 4)).join('\n');
}

const SEPARATOR = '-'.repeat(WRAP);

/**
 * EXP-03 Test cases to plain text.
 * @param {{summary?:string, testCases:object[], title?:string}} suite
 */
export function testCasesToTxt(suite) {
  const out = [];
  out.push(wrap(suite.title || 'Test cases'));
  if (suite.summary) out.push('', wrap(suite.summary));
  out.push('', '='.repeat(WRAP));
  for (const c of suite.testCases) {
    out.push('', wrap(`${c.id}  ${c.title}`, WRAP, c.id.length + 2));
    out.push(field('Module', c.module || '-'));
    out.push(field('Salesforce object', c.sfObject || '-'));
    out.push(field('Type', c.type));
    out.push(field('Priority', c.priority));
    if (c.tags && c.tags.length) out.push(field('Tags', c.tags.join(', ')));
    if (c.acceptanceCriteria && c.acceptanceCriteria.length) out.push(field('Acceptance criteria', c.acceptanceCriteria.join(', ')));
    if (c.userContext) out.push(field('User context', c.userContext));
    out.push(list('Preconditions', c.preconditions));
    out.push(list('Data setup', c.dataSetup));
    out.push(list('Test data', c.testData));
    out.push('Steps:');
    for (const s of c.steps || []) {
      const head = `  ${s.step}. `;
      out.push(head + wrapBlock(s.action, WRAP, head.length));
      if (s.expected) {
        const ex = ' '.repeat(head.length) + 'Expected: ';
        out.push(ex + wrapBlock(s.expected, WRAP, ex.length));
      }
    }
    out.push(field('Expected result', c.expectedResult));
    if (c.automationCandidate) {
      out.push(field('Automation candidate', `${c.automationCandidate.value ? 'Yes' : 'No'}${c.automationCandidate.reason ? ' - ' + c.automationCandidate.reason : ''}`));
    }
    out.push('', SEPARATOR);
  }
  return out.join('\n') + '\n';
}
