// GEN-05 / LLM-07 Model text to a validated test suite. Pure module.
import { processSuite } from '../shared/testcases.js';
import { LlmError } from './llm/groq.js';
import { parseModelJson, salvageArrayItems } from './llm/json.js';

/**
 * GEN-05 Turn model text into a validated suite; salvage complete cases from truncated JSON.
 * @param {string} text
 * @param {{requested:number, truncated:boolean}} opts
 */
export function suiteFromText(text, opts) {
  const parsed = parseModelJson(text);
  if (parsed.ok && parsed.value && Array.isArray(parsed.value.testCases)) {
    const suite = processSuite(parsed.value, opts);
    if (parsed.repaired) suite.warnings.unshift('The response needed a JSON repair pass.');
    return suite;
  }
  const items = salvageArrayItems(text, 'testCases');
  if (items.length) {
    const suite = processSuite({ summary: '', testCases: items }, { ...opts, truncated: true });
    suite.warnings.unshift('The response was incomplete JSON. Complete cases were kept.');
    return suite;
  }
  throw new LlmError('bad_json', 'The model response could not be read as test cases. Generate again, or pick another model.');
}
