const mobileMenu = document.querySelector('black-menu-button button');
const drawer = document.querySelector('.mobile-nav');

if (mobileMenu && drawer) {
  drawer.id = 'docs-mobile-navigation';
  drawer.setAttribute('role', 'navigation');
  drawer.setAttribute('aria-label', 'Documentation');
  mobileMenu.setAttribute('aria-controls', drawer.id);
  mobileMenu.querySelector('.label')?.setAttribute('aria-hidden', 'true');

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (mobileMenu.getAttribute('aria-expanded') === 'true') {
      mobileMenu.click();
      mobileMenu.focus();
    }
  });
}
