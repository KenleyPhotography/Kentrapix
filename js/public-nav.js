const toggle = document.querySelector('.nav-toggle');
const header = document.querySelector('.top');
const nav = document.getElementById('site-nav');
if (toggle && header) {
  header.classList.add('nav-ready');
  const closeNav = () => toggle.setAttribute('aria-expanded', 'false');
  toggle.addEventListener('click', () => {
    toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
  });
  if (nav) nav.addEventListener('click', closeNav);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      closeNav();
      toggle.focus();
    }
  });
}
