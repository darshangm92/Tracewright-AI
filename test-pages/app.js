// Fixture SPA that mimics Lightning patterns (TEST-02). Routes change with history.pushState like Lightning.
(function () {
  'use strict';
  const app = document.getElementById('app');
  // Unstable-looking generated numbers, but never repeated on one page: Salesforce's generated ids are unique, and a
  // repeat made two inputs share an id, moving a label to the wrong field (decision 57, a rare verifier E2E failure).
  const usedNumbers = new Set();
  const rnd = () => {
    for (let i = 0; i < 50; i++) {
      const n = Math.floor(Math.random() * 900) + 100;
      if (!usedNumbers.has(n)) { usedNumbers.add(n); return n; }
    }
    let n = 1000;
    while (usedNumbers.has(n)) n++;
    usedNumbers.add(n);
    return n;
  };
  const auraId = () => `${rnd()}:${rnd()};a`;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const records = {
    '006Hn00000AbCdEIAV': { name: 'Acme - 200 Widgets', account: 'Acme Corp', amount: '25000', closeDate: '12/31/2026', stage: 'Qualification', probability: '20' },
  };
  const STAGES = ['Prospecting', 'Qualification', 'Needs Analysis', 'Proposal', 'Closed Won', 'Closed Lost'];
  const ACCOUNTS = ['Acme Corp', 'Acme Industries', 'Globex', 'Initech'];

  function navigate(path) {
    history.pushState({}, '', path);
    route();
  }

  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-nav]');
    if (!a) return;
    e.preventDefault();
    navigate(a.getAttribute('href'));
  });
  window.addEventListener('popstate', route);
  // REC-05 test hook: every click the page itself receives (an Alt+click in assert mode must never get here).
  window.__pageClicks = 0;
  document.addEventListener('click', () => { window.__pageClicks++; }, true);

  /**
   * REC-06 toasts. `legacy` renders the older markup: a .forceToastMessage wrapper with the variant class
   * (double-dash form) on an inner element, and the message filled in a moment after insertion.
   */
  function toast(text, variant = 'success', legacy = false) {
    const t = document.createElement('div');
    if (legacy) {
      t.className = 'forceToastMessage';
      t.innerHTML = `<div class="slds-notify_toast slds-theme--${variant}" role="status"><span class="toastMessage"></span><button type="button" title="Close">x</button></div>`;
      setTimeout(() => { t.querySelector('.toastMessage').textContent = text; }, 150);
    } else {
      t.className = `slds-notify_toast slds-theme_${variant}`;
      t.setAttribute('role', 'status');
      t.innerHTML = `<span class="toastMessage">${esc(text)}</span>`;
    }
    document.getElementById('toasts').appendChild(t);
    setTimeout(() => t.remove(), 3000);
  }

  function withSpinner(ms) {
    return new Promise((resolve) => {
      const s = document.createElement('lightning-spinner');
      s.setAttribute('alternative-text', 'Loading');
      document.getElementById('spinner-host').appendChild(s);
      setTimeout(() => { s.remove(); resolve(); }, ms);
    });
  }

  // ---------------------------------------------------------------- list view
  function listView() {
    app.innerHTML = `
      <div class="slds-page-header"><h1><span class="slds-page-header__title">Recently Viewed</span></h1>
        <a href="/lightning/o/Opportunity/new" data-nav role="button">New</a></div>
      <table class="grid" role="grid" aria-label="Opportunities"><thead><tr><th>Opportunity Name</th><th>Stage</th></tr></thead>
      <tbody>${Object.entries(records).map(([id, r]) => `<tr><td><a href="/lightning/r/Opportunity/${id}/view" data-nav>${esc(r.name)}</a></td><td>${esc(r.stage)}</td></tr>`).join('')}</tbody></table>`;
  }

  // ---------------------------------------------------------------- record page
  function field(object, api, label, value, opts = {}) {
    return `<div class="slds-form-element" data-target-selection-name="sfdc:RecordField.${object}.${api}">
      <span class="test-id__field-label">${esc(label)}</span>${opts.required ? '<abbr class="slds-required" title="required">*</abbr>' : ''}
      <span class="test-id__field-value"><lightning-formatted-text>${esc(value)}</lightning-formatted-text></span>
      ${opts.readOnly ? '' : `<button class="inline-edit-trigger" title="Edit ${esc(label)}" type="button">✎</button>`}
    </div>`;
  }

  function recordView(id) {
    const r = records[id];
    if (!r) { app.innerHTML = '<p>Record not found.</p>'; return; }
    app.innerHTML = `
      <records-highlights2>
        <div class="slds-page-header">
          <div><p>Opportunity</p><h1><span class="slds-page-header__title">${esc(r.name)}</span></h1></div>
          <div class="actions"><button type="button" name="Edit">Edit</button><button type="button" name="Clone">Clone</button><button type="button" name="Delete">Delete</button></div>
        </div>
      </records-highlights2>
      <div class="slds-path"><ul role="listbox" aria-label="Path">${STAGES.slice(0, 5).map((s) => `<li class="slds-path__item${s === r.stage ? ' slds-is-current' : ''}" role="option" aria-selected="${s === r.stage}"><span class="slds-path__title">${s}</span></li>`).join('')}</ul>
        <button type="button" id="mark-complete-${rnd()}">Mark Stage as Complete</button></div>
      <div role="tablist"><a role="tab" aria-selected="true" href="#details">Details</a><a role="tab" aria-selected="false" href="#related">Related</a></div>
      <section id="details">
        ${field('Opportunity', 'Name', 'Opportunity Name', r.name, { required: true })}
        ${field('Opportunity', 'AccountId', 'Account Name', r.account)}
        ${field('Opportunity', 'Amount', 'Amount', r.amount)}
        ${field('Opportunity', 'CloseDate', 'Close Date', r.closeDate, { required: true })}
        ${field('Opportunity', 'StageName', 'Stage', r.stage, { required: true })}
        ${field('Opportunity', 'Probability', 'Probability (%)', r.probability, { readOnly: true })}
      </section>
      <article class="slds-card"><h2 class="slds-card__header-title">Contact Roles</h2><button type="button">New</button></article>
      <article class="slds-card"><h2 class="slds-card__header-title">Quotes</h2><button type="button">New</button></article>`;
    app.querySelectorAll('.inline-edit-trigger').forEach((b) => b.addEventListener('click', () => inlineEdit(b.closest('[data-target-selection-name]'), id)));
    app.querySelector('[name=Edit]').addEventListener('click', () => navigate(`/lightning/r/Opportunity/${id}/edit`));
    app.querySelector('[name=Delete]').addEventListener('click', () => toast("You don't have permission to delete this record.", 'error'));
    app.querySelector('[name=Clone]').addEventListener('click', () => toast('Clone is not available in this demo.', 'warning', true));
    app.querySelector('[id^=mark-complete-]').addEventListener('click', () => toast('The stage is already complete.', 'info'));
  }

  function inlineEdit(container, id) {
    const valueEl = container.querySelector('.test-id__field-value');
    const old = valueEl.textContent.trim();
    const inputId = `input-${rnd()}`;
    valueEl.innerHTML = `<label class="slds-assistive-text" for="${inputId}" style="position:absolute;left:-9999px">${esc(container.querySelector('.test-id__field-label').textContent)}</label>
      <input id="${inputId}" type="text" value="${esc(old)}"><button type="button" class="save">Save</button><button type="button" class="cancel">Cancel</button>`;
    valueEl.querySelector('.save').addEventListener('click', async () => {
      const v = valueEl.querySelector('input').value;
      await withSpinner(300);
      const api = container.getAttribute('data-target-selection-name').split('.').pop();
      const r = records[id];
      if (api === 'Name') r.name = v;
      if (api === 'Amount') r.amount = v;
      toast(`Opportunity "${r.name}" was saved.`);
      recordView(id);
    });
    valueEl.querySelector('.cancel').addEventListener('click', () => recordView(id));
  }

  // ---------------------------------------------------------------- new record modal
  function newRecord() {
    const ids = { name: `input-${rnd()}`, acct: `input-${rnd()}`, date: `input-${rnd()}`, stageLbl: `combobox-label-${rnd()}`, stageBtn: `combobox-button-${rnd()}`, desc: auraId(), help: `help-message-${rnd()}`, email: `input-${rnd()}` };
    app.innerHTML = `
      <section role="dialog" class="slds-modal" aria-labelledby="modal-heading-01" aria-modal="true">
        <h2 id="modal-heading-01">New Opportunity</h2>
        <div id="page-errors"></div>
        <form id="new-opp" novalidate>
          <div class="slds-form-element" id="f-name">
            <label class="slds-form-element__label" for="${ids.name}"><abbr class="slds-required" title="required">*</abbr>Opportunity Name</label>
            <input id="${ids.name}" type="text" required aria-required="true">
          </div>
          <div class="slds-form-element">
            <label class="slds-form-element__label" for="${ids.acct}">Account Name</label>
            <div><input id="${ids.acct}" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" placeholder="Search Accounts..." autocomplete="off">
            <div role="listbox" id="acct-list" hidden aria-label="Accounts"></div></div>
          </div>
          <div class="slds-form-element">
            <label class="slds-form-element__label" for="${ids.date}"><abbr class="slds-required" title="required">*</abbr>Close Date</label>
            <div><input id="${ids.date}" type="text" placeholder="MM/DD/YYYY" required aria-required="true">
            <button type="button" id="date-btn" title="Select a date for Close Date">📅</button>
            <div class="calendar slds-datepicker" role="grid" aria-label="December 2026" hidden></div></div>
          </div>
          <div class="slds-form-element" id="f-stage">
            <label class="slds-form-element__label" id="${ids.stageLbl}"><abbr class="slds-required" title="required">*</abbr>Stage</label>
            <div><button type="button" role="combobox" id="${ids.stageBtn}" aria-labelledby="${ids.stageLbl}" aria-haspopup="listbox" aria-expanded="false">--None--</button>
            <div role="listbox" hidden aria-labelledby="${ids.stageLbl}">${STAGES.map((s) => `<div role="option" data-value="${s}"><span>${s}</span></div>`).join('')}</div></div>
          </div>
          <div class="slds-form-element">
            <span class="slds-form-element__label">Amount</span><c-amount-input></c-amount-input>
          </div>
          <div class="slds-form-element">
            <label class="slds-form-element__label" for="${ids.desc}">Description</label>
            <textarea id="${ids.desc}" rows="2"></textarea>
          </div>
          <div class="slds-form-element">
            <label class="slds-form-element__label" for="${ids.email}">Contact Email</label>
            <input id="${ids.email}" type="email">
          </div>
          <div class="slds-form-element">
            <label class="slds-form-element__label" for="pw-field">Partner Portal Password</label>
            <input id="pw-field" type="password" name="partnerPassword">
          </div>
          <div class="slds-form-element">
            <label class="slds-form-element__label"><input type="checkbox" name="private" id="checkbox-${rnd()}"> Private</label>
          </div>
          <div class="slds-form-element">
            <label class="slds-form-element__label" for="lead-source">Lead Source</label>
            <select id="lead-source" name="LeadSource"><option value="">--None--</option><option value="Web">Web</option><option value="Partner Referral">Partner Referral</option></select>
          </div>
          <div class="slds-form-element"><span class="slds-form-element__label">Note</span><c-secret-note></c-secret-note></div>
        </form>
        <footer>
          <button type="button" name="CancelEdit">Cancel</button>
          <button type="button" name="SaveAndNew">Save &amp; New</button>
          <button type="button" name="SaveEdit" data-testid="save-opportunity">Save</button>
        </footer>
        <!-- Hidden mobile copy of the footer, as CPQ and some Lightning screens render (decision 7 visibility trap). -->
        <footer class="mobile-footer" style="display:none">
          <button type="button" name="CancelEdit">Cancel</button>
          <button type="button" name="SaveEdit">Save</button>
        </footer>
      </section>`;

    // Lookup: typing filters options; picking one fills the input.
    const acct = document.getElementById(ids.acct);
    const list = document.getElementById('acct-list');
    acct.addEventListener('input', () => {
      const q = acct.value.toLowerCase();
      const hits = ACCOUNTS.filter((a) => a.toLowerCase().includes(q));
      list.innerHTML = hits.map((a) => `<div role="option" data-value="${esc(a)}"><span title="${esc(a)}">${esc(a)}</span></div>`).join('');
      list.hidden = !q || !hits.length;
      acct.setAttribute('aria-expanded', String(!list.hidden));
    });
    list.addEventListener('click', (e) => {
      const opt = e.target.closest('[role=option]');
      if (!opt) return;
      acct.value = opt.dataset.value;
      acct.dispatchEvent(new Event('change', { bubbles: true }));
      list.hidden = true;
    });

    // Date picker.
    const dateInput = document.getElementById(ids.date);
    const cal = app.querySelector('.calendar');
    document.getElementById('date-btn').addEventListener('click', () => {
      cal.innerHTML = Array.from({ length: 31 }, (_, i) => `<button type="button" role="gridcell" data-day="${i + 1}">${i + 1}</button>`).join('');
      cal.hidden = !cal.hidden;
    });
    cal.addEventListener('click', (e) => {
      const b = e.target.closest('[data-day]');
      if (!b) return;
      dateInput.value = `12/${String(b.dataset.day).padStart(2, '0')}/2026`;
      dateInput.dispatchEvent(new Event('change', { bubbles: true }));
      cal.hidden = true;
    });

    // Combobox.
    const stageBtn = document.getElementById(ids.stageBtn);
    const stageList = stageBtn.nextElementSibling;
    stageBtn.addEventListener('click', () => {
      stageList.hidden = !stageList.hidden;
      stageBtn.setAttribute('aria-expanded', String(!stageList.hidden));
    });
    stageList.addEventListener('click', (e) => {
      const opt = e.target.closest('[role=option]');
      if (!opt) return;
      stageBtn.textContent = opt.dataset.value;
      stageList.hidden = true;
      stageBtn.setAttribute('aria-expanded', 'false');
    });

    app.querySelector('[name=CancelEdit]').addEventListener('click', () => navigate('/lightning/o/Opportunity/list'));
    app.querySelector('[name=SaveEdit]').addEventListener('click', async () => {
      const name = document.getElementById(ids.name).value.trim();
      const fName = document.getElementById('f-name');
      fName.classList.remove('slds-has-error');
      fName.querySelector('.slds-form-element__help')?.remove();
      document.getElementById('page-errors').innerHTML = '';
      await withSpinner(500);
      if (!name) {
        fName.classList.add('slds-has-error');
        fName.insertAdjacentHTML('beforeend', `<div class="slds-form-element__help" id="${ids.help}">Complete this field.</div>`);
        document.getElementById('page-errors').innerHTML = '<div class="pageLevelErrors" role="alert">We hit a snag. Review the errors on this page.</div>';
        return;
      }
      // E2E hook (decision 57): a test may hold the save here, so what is recorded before it stops does not depend
      // on timing. Unset in every other case.
      if (window.__twHoldSave) await window.__twHoldSave;
      const id = '006Hn00000XyZ12IAB';
      records[id] = { name, account: acct.value, amount: '', closeDate: dateInput.value, stage: stageBtn.textContent, probability: '10' };
      toast(`Opportunity "${name}" was created.`);
      navigate(`/lightning/r/Opportunity/${id}/view`);
    });
  }

  // ---------------------------------------------------------------- CPQ-like host page with a cross-origin iframe
  // `page` is the Visualforce page name: sbqq__sb (the original fixture) or sb (real markup, nested shadow roots).
  function lineEditorHost(page) {
    const port = Number(location.port || 80) + 1;
    app.innerHTML = `
      <div class="slds-page-header"><h1><span class="slds-page-header__title">Edit Quote Q-00042</span></h1></div>
      <iframe title="Quote Line Editor" name="sb-frame" src="http://127.0.0.1:${port}/apex/${page}?frame=1" style="width:100%;height:460px;border:1px solid #d0d5dd;background:#fff"></iframe>`;
  }

  // ---------------------------------------------------------------- REC-13 / REC-14 interactions page
  function interactionsPage() {
    app.innerHTML = `
      <div class="slds-page-header"><h1><span class="slds-page-header__title">Interactions</span></h1></div>
      <section class="demo"><h2>Actions menu</h2>
        <span id="menu-wrap"><button type="button" id="more-actions" aria-haspopup="menu" aria-expanded="false">More actions</button></span>
        <div role="button" tabindex="0" id="dbl" aria-label="Rename Acme Corp" class="dbl">Acme Corp</div></section>
      <section class="demo"><h2>Priorities</h2>
        <ul aria-label="Priorities" id="prio"><li draggable="true">High</li><li draggable="true">Medium</li><li draggable="true">Low</li></ul></section>
      <section class="demo"><h2>Board</h2><div class="board">
        <div role="list" aria-label="Open" class="col"><div role="listitem" class="card">Card A</div></div>
        <div role="list" aria-label="Won" class="col"></div></div></section>
      <section class="demo"><h2>Files</h2><label for="att">Attachment</label> <input type="file" id="att" name="attachment" multiple></section>
      <article class="slds-card"><h2 class="slds-card__header-title">Opportunity Products</h2>
        <lightning-datatable><table role="grid" aria-label="Opportunity Products">
          <thead><tr><th scope="col"></th><th scope="col">Product Code</th><th scope="col">Product Name</th><th scope="col">Quantity</th><th scope="col">Taxable</th></tr></thead>
          <tbody>
            ${[['WID-100', 'Widget Standard', 10, true], ['WID-200', 'Widget Premium', 5, false]].map(([code, name, qty, tax], i) => `
            <tr aria-rowindex="${i + 2}"><td><input type="checkbox" aria-label="Select item ${i + 1}"></td><td>${code}</td><td>${name}</td>
              <td class="qty"><span class="v">${qty}</span> <button type="button" class="slds-cell-edit__button" title="Edit Quantity: ${name}">&#9998;</button></td>
              <td><input type="checkbox" aria-label="Taxable" ${tax ? 'checked' : ''}></td></tr>`).join('')}
          </tbody></table></lightning-datatable></article>`;

    // Hover menu: opens 300 ms after the pointer enters, closes when it leaves the button and the menu.
    const wrap = document.getElementById('menu-wrap');
    const btn = document.getElementById('more-actions');
    let openT = null;
    let closeT = null;
    wrap.addEventListener('mouseenter', () => {
      clearTimeout(closeT);
      openT = setTimeout(() => {
        if (wrap.querySelector('[role=menu]')) return;
        wrap.insertAdjacentHTML('beforeend', '<div role="menu" aria-label="More actions" class="menu"><button type="button" role="menuitem">Change Owner</button><button type="button" role="menuitem">Submit for Approval</button></div>');
        btn.setAttribute('aria-expanded', 'true');
      }, 300);
    });
    wrap.addEventListener('mouseleave', () => {
      clearTimeout(openT);
      closeT = setTimeout(() => { const m = wrap.querySelector('[role=menu]'); if (m) m.remove(); btn.setAttribute('aria-expanded', 'false'); }, 400);
    });
    wrap.addEventListener('click', (e) => { const it = e.target.closest('[role=menuitem]'); if (it) toast(`${it.textContent} started.`, 'info'); });
    document.getElementById('dbl').addEventListener('dblclick', () => toast('Rename mode.', 'info'));

    // Native drag and drop list.
    const prio = document.getElementById('prio');
    let dragged = null;
    prio.addEventListener('dragstart', (e) => { dragged = e.target.closest('li'); e.dataTransfer.setData('text/plain', dragged.textContent); });
    prio.addEventListener('dragover', (e) => e.preventDefault());
    prio.addEventListener('drop', (e) => { e.preventDefault(); const to = e.target.closest('li'); if (dragged && to && to !== dragged) prio.insertBefore(dragged, to); dragged = null; });

    // Pointer-based board: press a card, release over another column.
    let held = null;
    app.querySelector('.board').addEventListener('pointerdown', (e) => { held = e.target.closest('.card'); });
    document.addEventListener('pointerup', (e) => {
      if (!held) return;
      const col = document.elementFromPoint(e.clientX, e.clientY)?.closest('.col');
      if (col && col !== held.parentElement) col.appendChild(held);
      held = null;
    }, { once: false });

    // Datatable-like inline edit: the pencil opens an editor panel at table level (not inside the cell).
    const dt = app.querySelector('lightning-datatable');
    dt.addEventListener('click', (e) => {
      const b = e.target.closest('.slds-cell-edit__button');
      if (!b) return;
      const cell = b.closest('td');
      const old = cell.querySelector('.v').textContent;
      dt.querySelector('.slds-popover_edit')?.remove();
      dt.insertAdjacentHTML('beforeend', `<div class="slds-popover slds-popover_edit"><label for="ie-input">Quantity</label><input id="ie-input" type="number" value="${old}"></div>`);
      const inp = dt.querySelector('#ie-input');
      inp.focus();
      inp.select();
      inp.addEventListener('keydown', (k) => {
        if (k.key === 'Enter') { cell.querySelector('.v').textContent = inp.value; inp.closest('.slds-popover').remove(); }
        if (k.key === 'Escape') inp.closest('.slds-popover').remove();
      });
    });
  }

  // ---------------------------------------------------------------- SF-07 Revenue-Cloud-like Quote page
  function quotePage(id) {
    app.innerHTML = `
      <records-highlights2><div class="slds-page-header"><div><p>Quote</p><h1><span class="slds-page-header__title">Q-00077 Acme Renewal</span></h1></div></div></records-highlights2>
      <div class="tle"><h2>Quote Line Items</h2>
        <div role="grid" aria-label="Transaction Line Editor">
          <div role="row" class="hdr"><span role="columnheader">Product Code</span><span role="columnheader">Product Name</span><span role="columnheader">Quantity</span><span role="columnheader">Net Unit Price</span></div>
          ${[['SUB-10', 'Analytics Seat', 25, '40.00'], ['SUB-20', 'Support Plan', 1, '1200.00']].map(([c, n, q, p], i) => `
          <div role="row" aria-rowindex="${i + 2}"><span role="gridcell">${c}</span><span role="gridcell">${n}</span>
            <span role="gridcell"><input type="number" aria-label="Quantity" value="${q}"></span><span role="gridcell">${p}</span></div>`).join('')}
        </div></div>`;
    app.dataset.quote = id;
  }

  // ---------------------------------------------------------------- errors page
  function errorsPage() {
    // REC-10 console error, failing request (HTTP 500) and an uncaught error; REC-12 a link that opens a new tab.
    app.innerHTML = '<h1>Errors fixture</h1><button type="button" id="boom">Trigger errors</button> '
      + '<button type="button" id="throw">Throw an error</button> '
      + '<a href="/lightning/o/Opportunity/new" target="_blank" id="newtab">Open the new opportunity form in a new tab</a>';
    document.getElementById('boom').addEventListener('click', () => {
      console.error('Fixture console error: something failed for jane.doe@example.com');
      fetch('/api/fail?sid=00D000000000001!AQ').catch(() => {});
    });
    document.getElementById('throw').addEventListener('click', () => {
      setTimeout(() => { throw new Error('Fixture uncaught error'); }, 0);
    });
  }

  function route() {
    const p = location.pathname;
    let m;
    if ((m = /^\/lightning\/r\/Opportunity\/([A-Za-z0-9]{15,18})\/(view|edit)/.exec(p))) return recordView(m[1]);
    if (/^\/lightning\/o\/Opportunity\/new/.test(p)) return newRecord();
    if (/^\/lightning\/o\/Opportunity\/list/.test(p)) return listView();
    if (/^\/apex\/sbqq__sb/i.test(p)) return lineEditorHost('sbqq__sb');
    if (/^\/apex\/sb(\/|$)/i.test(p)) return lineEditorHost('sb');
    if (/^\/lightning\/n\/Interactions/.test(p)) return interactionsPage();
    if ((m = /^\/lightning\/r\/Quote\/([A-Za-z0-9]{15,18})\/view/.exec(p))) return quotePage(m[1]);
    if (/^\/errors/.test(p)) return errorsPage();
    return listView();
  }

  document.documentElement.lang = new URLSearchParams(location.search).get('lang') || 'en-US';
  route();
})();
