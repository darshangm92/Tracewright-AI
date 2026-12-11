// AUTO-07 / LLM-07 Model text to a validated automation run; salvage complete files from truncated JSON (AUTO-09).
import { processAutomation } from '../shared/automation.js';
import { LlmError } from './llm/groq.js';
import { parseModelJson, salvageArrayItems } from './llm/json.js';

/**
 * AUTO-07 Turn model text into files, locators, gaps, assumptions and deviations.
 * @param {string} text
 * @param {Parameters<typeof processAutomation>[1]} opts
 */
export function automationFromText(text, opts) {
  const parsed = parseModelJson(text);
  if (parsed.ok && parsed.value && Array.isArray(parsed.value.files)) {
    const run = processAutomation(parsed.value, opts);
    if (parsed.repaired) run.warnings.unshift('The response needed a JSON repair pass.');
    return run;
  }
  const files = salvageArrayItems(text, 'files');
  if (files.length || opts.truncated) {
    const run = processAutomation({ files }, { ...opts, truncated: true });
    run.warnings.unshift('The response was incomplete JSON. Complete files were kept; gaps and assumptions may be missing.');
    return run;
  }
  throw new LlmError('bad_json', 'The model response could not be read as scripts. Generate again, or pick another model.');
}
