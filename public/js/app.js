'use strict';

const button = document.querySelector('.menu-button');
const nav = document.querySelector('#site-nav');
if (button && nav) {
  button.addEventListener('click', () => {
    const open = nav.classList.toggle('is-open');
    button.setAttribute('aria-expanded', String(open));
  });
}

function syncDoiDeclaration(root) {
  const choice = root.querySelector('input[name="doi_choice"]:checked');
  const doiField = root.querySelector('[data-doi-field]');
  const doiInput = doiField ? doiField.querySelector('input[name="doi"]') : null;
  const zenodo = root.querySelector('[data-zenodo-consent]');
  const zenodoInput = zenodo ? zenodo.querySelector('input[name="consent_zenodo"]') : null;
  const hasDoi = choice && choice.value === 'has';
  const noDoi = choice && choice.value === 'none';
  if (doiField) doiField.hidden = !hasDoi;
  if (doiInput) doiInput.required = Boolean(hasDoi);
  if (zenodo) zenodo.hidden = !noDoi;
  if (zenodoInput) zenodoInput.required = Boolean(noDoi);
}

document.querySelectorAll('[data-doi-declaration]').forEach((root) => {
  syncDoiDeclaration(root);
  root.addEventListener('change', () => syncDoiDeclaration(root));
});

document.querySelectorAll('.copy-button').forEach((copyButton) => {
  copyButton.addEventListener('click', async () => {
    const target = document.getElementById(copyButton.getAttribute('data-copy-target') || '');
    if (!target) return;
    const text = (target.textContent || '').trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(target);
      const selection = window.getSelection();
      if (!selection) return;
      selection.removeAllRanges();
      selection.addRange(range);
    }
  });
});
