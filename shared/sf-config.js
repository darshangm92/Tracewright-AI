// Every Salesforce selector, URL pattern and attribute name the product relies on.
// These are STARTING VALUES (SPEC section 16). Verify on a real org before relying on them.
// Users can override any key from Settings > Salesforce selector config (JSON, deep-merged).
//
// Dual script: no import/export. Runs as a classic content script and as an ES module.
(function (root) {
  'use strict';
  const TW = (root.TW = root.TW || {});

  TW.sfConfig = {
    // SF-01 Salesforce hosts (suffix match on the top frame host). A6 / section 16.
    hostSuffixes: ['.force.com', '.salesforce.com', '.salesforce-setup.com', '.visualforce.com', '.site.com', '.my.site.com'],
    // SF-01 org type markers, evaluated in order on the top frame host. Anything else on a Salesforce host: Production.
    orgTypeMarkers: [
      { pattern: '\\.sandbox\\.', type: 'Sandbox' },
      { pattern: '\\.develop\\.', type: 'Developer' },
      { pattern: '\\.scratch\\.', type: 'Scratch' },
      { pattern: '\\.trailblaze\\.', type: 'Trailhead' },
      { pattern: '^cs\\d+\\.', type: 'Sandbox' },
    ],

    // SF-03 URL patterns (path only). Order matters: the first match wins.
    urlPatterns: [
      { pageType: 'related-list', pattern: '^/lightning/r/([^/]+)/([a-zA-Z0-9]{15,18})/related/([^/]+)/view' },
      { pageType: 'record-edit', pattern: '^/lightning/r/([^/]+)/([a-zA-Z0-9]{15,18})/edit' },
      { pageType: 'record-view', pattern: '^/lightning/r/([^/]+)/([a-zA-Z0-9]{15,18})/view' },
      { pageType: 'list-view', pattern: '^/lightning/o/([^/]+)/list' },
      { pageType: 'new-record', pattern: '^/lightning/o/([^/]+)/new' },
      { pageType: 'object-home', pattern: '^/lightning/o/([^/]+)/home' },
      { pageType: 'custom-tab', pattern: '^/lightning/n/([^/]+)' },
      { pageType: 'home', pattern: '^/lightning/page/home' },
      { pageType: 'setup', pattern: '^/lightning/setup/([^/]+)' },
      { pageType: 'visualforce', pattern: '^/apex/([^/?#]+)' },
    ],
    // SF-03 / SF-06: Visualforce page names that are the CPQ Quote Line Editor (case-insensitive).
    cpqLineEditorPages: ['sbqq__sb'],
    cpqHostMarker: '--sbqq.',

    // REC-04 unstable values (regex source strings, case-insensitive). A2 / section 16.
    unstablePatterns: [
      '^\\d+:\\d+;a$',            // Aura global ids
      '-\\d+$',                   // input-123, combobox-button-45, help-message-12
      '^window-\\d+',
      '\\d{3,}',                  // any run of 3+ digits
      '(?=[0-9a-f]*\\d)[0-9a-f]{8,}', // hex hashes of 8+ characters
    ],
    // REC-04 attributes ignored entirely (prefix match).
    ignoredAttributePrefixes: ['lwc-', 'data-aura-', 'data-lwc'],
    // REC-03 test attributes, in priority order.
    testAttributes: ['data-testid', 'data-test', 'data-cy', 'data-id'],
    // Owner decision 7: stable attributes the app itself sets, used as locators. CPQ puts the SBQQ field API name in
    // `field` (not data-field) on Quote Line Editor cells; configurator items use `label`; text-less line actions use
    // `name` (already a candidate) or `tooltip`.
    stableAttributes: ['field', 'label', 'tooltip'],
    stableAncestorAttributes: ['field'],
    // Owner decision 7: containers used to scope a candidate that is not unique on the page ("scope first, then
    // match"). Nearest ancestor wins; it must itself be unique among visible containers (by its name or heading).
    // Lightning keeps a hidden #auraError dialog on every page; it is excluded.
    scopeContainers: [
      '[role="dialog"]:not(#auraError)',
      '.slds-modal:not(#auraError)',
      'runtime_platform_actions-actions-ribbon',
      'records-highlights2',
      '.slds-page-header',
      'lst-related-list-single-container',
      'article',
      '.slds-card',
      '.quoteFieldsContainer',
      '.groupFieldsContainer',
      '[role="toolbar"]',
      '[role="tabpanel"]',
      'fieldset',
      'form',
    ],
    // REC-03 custom element host tag prefixes recorded as ancestors.
    customElementPrefixes: ['lightning-', 'c-', 'sb-', 'force-', 'records-', 'runtime_', 'lst-', 'one-', 'forcegenerated-'],

    // SF-05 record page fields. A1 / section 16.
    selectionNameAttr: 'data-target-selection-name',
    recordFieldPrefix: 'sfdc:RecordField.',
    field: {
      label: ['.test-id__field-label', '.slds-form-element__label', 'label'],
      value: ['.test-id__field-value', '.slds-form-element__static', 'lightning-formatted-text', 'lightning-formatted-number'],
      required: ['abbr.slds-required', '.required', '[aria-required="true"]', '[required]'],
      editButton: ['button[title^="Edit"]', 'button.inline-edit-trigger'],
    },

    // SF-04 context selectors.
    context: {
      recordName: [
        'records-highlights2 .slds-page-header__title',
        '.slds-page-header__title',
        'h1 .uiOutputText',
        'h1',
      ],
      appName: ['.appName span[title]', '.slds-context-bar__app-name span', '.appName'],
      activeTab: ['[role="tablist"] [role="tab"][aria-selected="true"]'],
      pathCurrent: ['.slds-path__item.slds-is-current .slds-path__title', '.slds-path__item[aria-selected="true"] .slds-path__title'],
      pathStages: ['.slds-path__item .slds-path__title'],
      quickActions: [
        'records-highlights2 button',
        '.slds-page-header button',
        'runtime_platform_actions-actions-ribbon button',
        '.forceActionsContainer button',
      ],
      relatedLists: [
        'lst-related-list-single-container .slds-card__header-title',
        '.forceRelatedListSingleContainer .slds-card__header-title',
        'article.slds-card .slds-card__header-title',
      ],
    },

    // REC-06 starting selectors (used from Phase 2). A3 / section 16.
    observe: {
      toast: ['.slds-notify_toast', '.forceToastMessage'],
      // Owner decision 15: toast variant, matched on the toast element found by `toast` or inside it. A13, verify.
      toastSelectors: {
        success: ['.slds-theme_success', '.slds-theme--success'],
        error: ['.slds-theme_error', '.slds-theme--error'],
        warning: ['.slds-theme_warning', '.slds-theme--warning'],
        info: ['.slds-theme_info', '.slds-theme--info'],
      },
      // REC-06 the message inside a toast (else the toast's whole text). A13, verify.
      toastText: ['.toastMessage', '.slds-notify__content'],
      spinner: ['lightning-spinner', '.slds-spinner_container'],
      modal: ['section[role="dialog"]', '.slds-modal'],
      fieldError: ['.slds-has-error .slds-form-element__help'],
      // Owner decision 15: page-level error summaries (the banner above a record form). A13, verify.
      errorSummarySelectors: ['.pageLevelErrors', 'records-record-edit-error'],
    },

    // REC-13 date pickers (A15). NOT YET CONFIRMED (owner decision 20): clicks inside a container collapse into one
    // `pickDate` step when the date input of the same field changes. `fields` are the wrappers that tie a picker to
    // its input (nearest one holding both).
    datePicker: {
      containers: ['.slds-datepicker', 'lightning-calendar'],
      fields: ['lightning-datepicker', 'lightning-input', '.slds-form-element'],
    },

    // REC-14 grid edits (A16). NOT YET CONFIRMED (owner decision 20). Inside a grid, clicks that open a cell editor and
    // the change that follows become one `gridEdit`. Row key: the first cell whose column header (or `field`) is in
    // `rowKeyColumns`, else `aria-rowindex`. The CPQ Quote Line Editor puts the SBQQ field API name in `field`.
    grid: {
      roots: ['[role="grid"]', '[role="treegrid"]', 'lightning-datatable'],
      rows: ['[role="row"]', 'tr'],
      cells: ['[role="gridcell"]', '[role="cell"]', '[role="rowheader"]', 'td', 'th[scope="row"]'],
      headers: ['[role="columnheader"]', 'th[scope="col"]', 'thead th'],
      columnFieldAttr: 'field',
      editTriggers: ['button.slds-cell-edit__button'],
      rowKeyColumns: ['Product Code', 'SBQQ__ProductCode__c', 'ProductCode'],
      rowLabelColumns: ['Product Name', 'Product', 'SBQQ__ProductName__c', 'SBQQ__Product__c', 'Name'],
    },

    // SF-06 CPQ Quote Line Editor (A4, A5, A17). NOT YET CONFIRMED (owner decision 20): labels can be customized per
    // org. A click inside the line editor frame that matches an action is recorded as that named step.
    cpq: {
      actions: [
        { name: 'Add Products', labels: ['Add Products'], selectors: [] },
        { name: 'Save', labels: ['Save'], selectors: ['paper-button#pcSave'] },
        { name: 'Quick Save', labels: ['Quick Save'], selectors: [] },
        { name: 'Calculate', labels: ['Calculate'], selectors: [] },
        { name: 'Cancel', labels: ['Cancel'], selectors: ['paper-button#pcCancel'] },
        { name: 'Add Group', labels: ['Add Group'], selectors: [] },
        { name: 'Delete Lines', labels: ['Delete Lines', 'Delete lines'], selectors: [] },
        { name: 'Clone Lines', labels: ['Clone Lines', 'Clone lines'], selectors: [] },
        { name: 'Reconfigure Line', labels: ['Reconfigure Line', 'Reconfigure line'], selectors: ['sf-line-actions button[name="Reconfigure Line"]'] },
        { name: 'Edit Lines', labels: ['Edit Lines'], selectors: [] },
        { name: 'Select', labels: ['Select', 'Add to Quote'], selectors: [], screens: ['productSelection'] },
      ],
      // A screen is current when one of its markers is visible in the line editor frame (first match wins).
      screens: {
        configureProducts: ['sb-attribute-item', 'sb-feature', '[data-cpq-screen="configure"]'],
        productSelection: ['[placeholder="Search Products"]', '[data-cpq-screen="product-selection"]'],
      },
      // SF-06 line editor snapshot columns (header text or `field` value, case-insensitive).
      quantityColumns: ['Quantity', 'SBQQ__Quantity__c'],
      priceColumns: [
        'List Unit Price', 'Special Price', 'Prorated List Price', 'Regular Unit Price', 'Customer Unit Price',
        'Partner Unit Price', 'Net Unit Price', 'Net Total', 'Additional Disc. (%)', 'Additional Discount',
        'SBQQ__ListPrice__c', 'SBQQ__SpecialPrice__c', 'SBQQ__ProratedListPrice__c', 'SBQQ__RegularPrice__c',
        'SBQQ__CustomerPrice__c', 'SBQQ__PartnerPrice__c', 'SBQQ__NetPrice__c', 'SBQQ__NetTotal__c',
        'SBQQ__AdditionalDiscount__c',
      ],
      maxLines: 50,
    },

    // SF-07 Revenue Cloud Advanced (A12). NOT YET CONFIRMED (owner decision 20): a line editor grid on a Quote, Order,
    // Contract or Asset page, outside related-list containers, tags the context `product: "revenue-cloud"`.
    revenueCloud: {
      objects: ['Quote', 'Order', 'Contract', 'Asset'],
      lineEditor: ['[role="grid"]', '[role="treegrid"]'],
      notInside: ['lst-related-list-single-container', '.forceRelatedListSingleContainer', 'article.slds-card'],
    },

    // TOOL-01 / owner decision 45 data setup. NOT YET CONFIRMED (A18). `executableOrgTypes` are the SF-01 org types
    // whose recordings get run commands; any other type (Production, or a host that is not classified) gets artifacts
    // labeled "not executable through Tracewright". `apexGuard`: the generated setup and cleanup Apex stop unless the
    // org it runs in is a sandbox or scratch org (IsSandbox) or one of these Organization types.
    dataSetup: {
      executableOrgTypes: ['Sandbox', 'Developer', 'Scratch', 'Trailhead'],
      apexGuard: { allowedOrganizationTypes: ['Developer Edition'] },
    },

    // AUTO-05 login pages. Recorded steps on them are never replayed in generated code; the login strategy replaces
    // them. A14 / section 16, verify.
    login: {
      // Full-URL patterns (case-insensitive) of login pages.
      urlPatterns: ['^https://(login|test)\\.salesforce\\.com(/|$)', '/secur/frontdoor\\.jsp', '/login(\\.\\w+)?([?#]|$)'],
      // Paths where the standard login form also appears (a My Domain root before sign-in).
      formPaths: ['^/$'],
      // The standard login form controls; also given to the generated login helper.
      form: { username: '#username', password: '#password', submit: '#Login' },
    },
  };
})(globalThis);
