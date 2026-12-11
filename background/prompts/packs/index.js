// SF-09 Prompt packs (section 7.1). Each fragment is at most 1,500 characters (PROMPT_PACK_MAX).
// Owner decision 12: every pack follows one structure: Focus on, Verify, "Expected results must include", then the
// evidence clause. TOOL-04: packs are edited and added in Tools. Owner decision 26: the evidence clause is not part of
// the editable text; it is appended to every pack (built-in, edited or custom) here, and counts toward the limit.
import { PROMPT_PACK_MAX } from '../../../shared/constants.js';

/** Owner decision 12: the expected-result items every pack lists. */
export const PACK_EXPECTED_BASE = ['visible messages', 'field values', 'record status changes', 'created or updated records'];

/** Owner decision 26 (supersedes the decision 12 wording): the read-only clause closing every pack. */
export const PACK_EVIDENCE_CLAUSE = 'Only generate tests for functionality that is visible, executed, or clearly evidenced in the recording. '
  + 'Do not infer configuration, metadata, permissions, workflows, package customizations, or business rules that are not shown.';

/** TOOL-04 / decision 26 The longest editable part: the clause and its line break count toward the 1,500 limit. */
export const PACK_BODY_MAX = PROMPT_PACK_MAX - PACK_EVIDENCE_CLAUSE.length - 1;
export const PACK_NAME_MAX = 60;
export const CUSTOM_PACKS_MAX = 30;

/** The editable part of a pack text (the clause removed from the end, if present). */
export function stripClause(text) {
  const t = String(text || '').trimEnd();
  return (t.endsWith(PACK_EVIDENCE_CLAUSE) ? t.slice(0, -PACK_EVIDENCE_CLAUSE.length) : t).trimEnd();
}

/** Decision 26 The text sent for a pack: its body, then the clause. A clause the body already ends with is not doubled. */
export function withClause(body) {
  return `${stripClause(body)}\n${PACK_EVIDENCE_CLAUSE}`;
}

const bullets = (items) => items.map((x) => (Array.isArray(x) ? x.map((s) => `  - ${s}`).join('\n') : `- ${x}`)).join('\n');

/**
 * SF-09 / owner decision 12: build a pack's text in the fixed structure.
 * A nested array in `verify` becomes sub-bullets of the item before it.
 * @param {{heading:string, focus:string[], verify:(string|string[])[], expected?:string[]}} p
 */
export function composePack(p) {
  return [
    p.heading,
    'Focus on:',
    bullets(p.focus),
    'Verify:',
    bullets(p.verify),
    'Expected results must include:',
    bullets([...PACK_EXPECTED_BASE, ...(p.expected || [])]),
  ].join('\n');
}

/** @type {{id:string, name:string, body:string}[]} */
export const DEFAULT_PACKS = [
  {
    id: 'core-lightning',
    name: 'Core Lightning',
    body: composePack({
      heading: 'Core Lightning focus areas.',
      focus: [
        'record create, edit, clone and delete',
        'required fields',
        'validation rules',
        'record types and page layouts',
        'inline edit on the record detail',
        'list views and filters',
        'related lists',
        'Path',
        'field-level security and sharing',
        'duplicate rules',
      ],
      verify: [
        'save is blocked when a required field is empty, with the field-level error',
        'validation rule error text at the field or page level',
        'fields shown, hidden or read-only per record type, page layout or field-level security',
        'inline edit Save and Cancel keep or discard the value',
        'list view filters and related list rows show the expected records',
        'Path stage changes and the key fields shown for each stage',
        'duplicate rule alert vs block, and the duplicate warning text',
      ],
      expected: ['the toast message', 'field values after save', 'any validation or error text shown'],
    }),
  },
  {
    id: 'sales-cloud',
    name: 'Sales Cloud',
    body: composePack({
      heading: 'Sales Cloud focus areas. Use the exact stage names, field labels, picklist values, and statuses shown in the recording.',
      focus: [
        'lead conversion',
        'opportunity stages and probability',
        'products and price books on opportunities',
        'forecasting fields',
      ],
      verify: [
        'lead conversion creates or matches the account, contact and optional opportunity, and the lead becomes read-only',
        'probability and forecast category follow the stage',
        'Closed Won and Closed Lost behavior, and required fields per stage',
        'adding products with quantity, sales price and discount updates Amount',
        'changing the price book removes existing products',
        'close date and amount on forecasting fields',
      ],
    }),
  },
  {
    id: 'service-cloud',
    name: 'Service Cloud',
    body: composePack({
      heading: 'Service Cloud focus areas.',
      focus: [
        'case creation and assignment',
        'escalation',
        'entitlements and milestones',
        'case comments and emails',
        'case feed activity',
        'omni-channel routing',
        'case closure',
      ],
      verify: [
        'origin, priority, status, contact and account on the new case',
        'the owner after assignment rules or a queue',
        'the escalated flag after an escalation rule fires',
        'milestone timers, and completed or violated milestones',
        'public vs internal comments, and emails sent from the case feed',
        'feed items added for each action',
        'work routed to the expected queue or agent',
        'status and required fields when closing the case',
      ],
      expected: ['case owner, status and milestone state'],
    }),
  },
  {
    id: 'cpq-quote-lifecycle',
    name: 'CPQ: Quote lifecycle',
    body: composePack({
      heading: 'Salesforce CPQ (SBQQ namespace) quote lifecycle focus areas.',
      focus: [
        'quote creation from an opportunity',
        'primary quote (SBQQ__Primary__c)',
        'synchronization of quote lines to opportunity products',
        'quote status',
        'ordering from a quote',
        'contracting from the opportunity or order',
      ],
      verify: [
        'the new quote links to the opportunity and its price book',
        'the first quote becomes Primary, and switching the primary quote re-syncs products',
        'opportunity products match the primary quote lines',
        'quote status values and transitions shown in the recording',
        'Ordered creates an order and order products',
        'Contracted creates a contract and subscriptions',
        'field values on the quote, opportunity, order or contract after each step',
      ],
    }),
  },
  {
    id: 'cpq-products-bundles',
    name: 'CPQ: Products and bundles',
    body: composePack({
      heading: 'Salesforce CPQ products and bundles focus areas.',
      focus: [
        'Product Selection: search, filters, product checkboxes, Select',
        'bundle features and options',
        'option constraints and dependencies',
        'product rules',
        'configuration attributes',
      ],
      verify: [
        'bundle settings:',
        ['required options', 'option min and max quantity', 'feature min and max options', 'default selected options', 'quantity editable flags'],
        'dependent and exclusive options',
        'product rules by type:',
        ['Validation: blocks save with a message', 'Selection: adds, removes, shows or hides options', 'Alert: a warning the user can dismiss', 'Filter: limits the products shown'],
        'configuration attributes that drive options or fields',
        'the quote lines created after Save',
      ],
      expected: ['the option state and resulting quote lines'],
    }),
  },
  {
    id: 'cpq-pricing',
    name: 'CPQ: Pricing',
    body: composePack({
      heading: 'Salesforce CPQ pricing focus areas.',
      focus: [
        'the price waterfall in order: List Price, Special Price, Prorated List Price, Regular Price, Customer Price, Partner Price, Net Price (SBQQ__ListPrice__c through SBQQ__NetPrice__c)',
        'price rules',
        'discount schedules',
        'block pricing',
        'contracted prices',
        'additional discount',
        'partner and distributor discounts',
        'markup',
        'rounding',
      ],
      verify: [
        'price rule conditions, price actions and evaluation event',
        'discount schedules: range vs slab, volume vs term',
        'boundary values at exact tier limits',
        'block prices per quantity block',
        'contracted prices for the account',
        'additional discount as percent vs amount',
        'markup on cost-plus products',
        'rounding of unit and total prices',
        'Compute expected values only when sufficient inputs are visible in the recording.',
      ],
    }),
  },
  {
    id: 'cpq-subscriptions',
    name: 'CPQ: Subscriptions',
    body: composePack({
      heading: 'Salesforce CPQ subscriptions focus areas.',
      focus: [
        'subscription term on the quote and on the line',
        'start and end dates',
        'proration',
        'MDQ (segmented) products',
      ],
      verify: [
        'pricing method and subscription term on each line',
        'end date from the start date and term',
        'prorate multiplier and prorated prices',
        'MDQ segments by year or custom, with per-segment quantity, price and dates',
        'Only calculate proration when the required term or date inputs are visible.',
      ],
    }),
  },
  {
    id: 'cpq-amend-renew',
    name: 'CPQ: Amendments and renewals',
    body: composePack({
      heading: 'Salesforce CPQ amendments and renewals focus areas.',
      focus: [
        'amendment opportunity and quote from a contract',
        'co-termination to the contract end date',
        'quantity changes on amendment (delta lines)',
        'renewal quote and opportunity',
        'renewal uplift',
        'renewal pricing method',
      ],
      verify: [
        'quantity increases and decreases appear as delta lines',
        'new products are prorated to the contract end date',
        'renewal forecast and renewal quoted flags',
        'renewal uplift percentage and renewal pricing method (same, list, uplift) applied to prices',
        'resulting quantities, dates, pricing, and subscription impacts',
      ],
    }),
  },
  {
    id: 'cpq-approvals-docs',
    name: 'CPQ: Approvals and documents',
    body: composePack({
      heading: 'Salesforce CPQ approvals and documents focus areas.',
      focus: [
        'approval rules and chains (Advanced Approvals)',
        'quote templates and document generation',
        'e-signature handoff (if used)',
      ],
      verify: [
        'approval conditions, such as a discount above a threshold, and the approver sequence',
        'Submit for Approval, Recall, Approve and Reject',
        'approval rejection and resubmission paths',
        'quote status changes and edits locked during approval',
        'Preview Document and Generate Document, template sections and line columns',
        'the document saved to the quote and its output format',
      ],
      expected: ['approval status, approver and document name'],
    }),
  },
  {
    id: 'revenue-cloud',
    name: 'Revenue Cloud Advanced',
    body: composePack({
      heading: 'Revenue Cloud Advanced (native Lightning) focus areas.',
      focus: [
        'Product configuration: catalog, bundles, attributes, configurator rules and messages',
        'Pricing procedures: the price waterfall shown for each line',
        'Transaction Line Editor: add products, edit quantity, discount and dates in the grid, recalculate',
        'Ramp deals: segments with different quantities or prices per period',
        'Asset lifecycle changes: amend, renew and cancel; asset state periods and change orders',
        'Orders: created from quotes',
        'Billing: billing schedules and invoices (if in scope)',
      ],
      verify: [
        'configuration rule messages and the resulting lines',
        'price waterfall values per line after recalculation',
        'grid values and totals after each edit',
        'ramp segment dates, quantities and prices',
        'asset quantities and dates after amend, renew or cancel',
        'orders and order products created from the quote',
        'billing schedule amounts and dates',
      ],
    }),
  },
];

/**
 * SF-09 / TOOL-04 Effective packs: the built-in packs with the user's edits, then the custom packs. `body` is the
 * editable part; `text` (what is sent) always ends with the evidence clause (decision 26).
 * @param {Record<string, {text:string}>} [overrides] edited bodies of built-in packs, by id
 * @param {{id:string, name:string, body:string}[]} [custom]
 * @returns {{id:string, name:string, body:string, text:string, builtIn:boolean, edited:boolean}[]}
 */
export function effectivePacks(overrides, custom) {
  const o = overrides || {};
  const builtIn = DEFAULT_PACKS.map((p) => {
    const edited = !!(o[p.id] && o[p.id].text);
    const body = edited ? stripClause(o[p.id].text) : p.body;
    return { id: p.id, name: p.name, body, text: withClause(body), builtIn: true, edited };
  });
  const own = (custom || []).filter((c) => c && c.id && c.name)
    .map((c) => ({ id: c.id, name: c.name, body: stripClause(c.body), text: withClause(c.body), builtIn: false, edited: false }));
  return [...builtIn, ...own];
}

/** TOOL-04 Check a pack before saving: a name, a body, and the 1,500-character limit with the clause. */
export function packProblem(name, body) {
  if (!String(name || '').trim()) return 'Give the pack a name.';
  if (String(name).trim().length > PACK_NAME_MAX) return `The name is longer than ${PACK_NAME_MAX} characters.`;
  const b = stripClause(body);
  if (!b.trim()) return 'Write the focus areas first.';
  if (b.length > PACK_BODY_MAX) return `The pack is ${b.length} characters; at most ${PACK_BODY_MAX} fit with the evidence clause (1,500 in all).`;
  return '';
}

/** TOOL-04 A custom pack id from its name, unique among `taken`. */
export function customPackId(name, taken) {
  const base = `custom-${String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'pack'}`;
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
  return id;
}

/**
 * TOOL-04 Packs as Markdown: one `## <name>` heading per pack, then its editable text. The evidence clause is not
 * exported: it is added on every machine (decision 26).
 */
export function packsToMarkdown(packs) {
  const out = ['# Tracewright prompt packs', '', '<!-- The evidence clause is added to every pack automatically and is not part of this file. -->', ''];
  for (const p of packs) out.push(`## ${p.name}`, '', stripClause(p.body != null ? p.body : p.text), '');
  return out.join('\n');
}

/**
 * TOOL-04 Read packs from Markdown written by `packsToMarkdown` (or by hand): every `## ` heading starts a pack.
 * A pack that is too long or empty is reported, not imported.
 * @returns {{packs:{name:string, body:string}[], problems:string[]}}
 */
export function packsFromMarkdown(md) {
  const packs = [];
  const problems = [];
  let cur = null;
  const flush = () => {
    if (!cur) return;
    const body = stripClause(cur.lines.join('\n').replace(/<!--[\s\S]*?-->/g, '').trim());
    const why = packProblem(cur.name, body);
    if (why) problems.push(`"${cur.name || '(no name)'}": ${why}`);
    else packs.push({ name: cur.name, body });
  };
  for (const line of String(md || '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m) { flush(); cur = { name: m[1], lines: [] }; } else if (cur) cur.lines.push(line);
  }
  flush();
  if (!packs.length && !problems.length) problems.push('No packs found. Each pack starts with a "## Name" heading.');
  return { packs, problems };
}
