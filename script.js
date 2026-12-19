/* Navigation, public contact links, and accessible site controls. No dependencies. */
(() => {
  'use strict';

  const config = window.LOLA_SITE_CONFIG || {};
  const menuButton = document.querySelector('#menu-button');
  const navigation = document.querySelector('#site-navigation');
  const mobile = window.matchMedia('(max-width: 980px)');

  function setMenu(open, restoreFocus = false) {
    menuButton.setAttribute('aria-expanded', String(open));
    menuButton.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
    navigation.classList.toggle('is-open', open);
    if (restoreFocus) menuButton.focus();
  }
  menuButton.hidden = false;
  document.documentElement.classList.add('js');
  menuButton.addEventListener('click', () => setMenu(menuButton.getAttribute('aria-expanded') !== 'true'));
  navigation.addEventListener('click', event => {
    if (event.target.closest('a')) setMenu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menuButton.getAttribute('aria-expanded') === 'true') setMenu(false, true);
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.header-inner')) setMenu(false);
  });
  mobile.addEventListener('change', () => setMenu(false));

  // Valid configuration updates every contact link; the HTML also works without JavaScript.
  const email = typeof config.contactEmail === 'string' ? config.contactEmail.trim() : '';
  if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) && !/[?&#]/.test(email)) {
    document.querySelectorAll('[data-contact-email]').forEach(link => {
      link.href = `mailto:${email}`;
      const value = link.querySelector('[data-contact-value]');
      if (value) value.textContent = email;
    });
  }
  document.querySelectorAll('[data-current-year]').forEach(node => { node.textContent = new Date().getFullYear(); });
})();
