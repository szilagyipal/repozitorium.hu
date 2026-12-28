'use strict';

const button = document.querySelector('.menu-button');
const nav = document.querySelector('#site-nav');
if (button && nav) {
  button.addEventListener('click', () => {
    const open = nav.classList.toggle('is-open');
    button.setAttribute('aria-expanded', String(open));
  });
}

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
