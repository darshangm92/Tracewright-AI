// Fixture custom elements: one with an OPEN shadow root, one with a CLOSED shadow root (REC-02, NFR-03).
(function () {
  'use strict';
  const rnd = () => Math.floor(Math.random() * 900) + 100;

  class AmountInput extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      const root = this.attachShadow({ mode: 'open' });
      const id = `input-${rnd()}`; // auto-generated id, must never be used as a locator
      root.innerHTML = `<style>label{color:#475467;margin-right:8px}</style>
        <label for="${id}">Amount</label><input id="${id}" name="amount" type="number" step="0.01">`;
    }
  }

  class SecretNote extends HTMLElement {
    connectedCallback() {
      if (this._root) return;
      this._root = this.attachShadow({ mode: 'closed' });
      const id = `textarea-${rnd()}`;
      this._root.innerHTML = `<style>label{color:#475467;margin-right:8px;display:block}</style>
        <label for="${id}">Private Note</label><textarea id="${id}" name="privateNote" rows="2"></textarea>
        <button type="button" data-testid="note-clear">Clear note</button>`;
      this._root.querySelector('[data-testid=note-clear]').addEventListener('click', () => {
        this._root.querySelector('textarea').value = '';
      });
    }
  }

  customElements.define('c-amount-input', AmountInput);
  customElements.define('c-secret-note', SecretNote);
})();
