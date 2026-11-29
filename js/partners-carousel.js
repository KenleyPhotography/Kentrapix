(() => {
  const track = document.getElementById('partner-logos');
  if (!track) return;
  track.setAttribute('role', 'region');
  track.setAttribute('aria-label', 'Logos des partenaires, faites glisser pour voir la suite');
  track.tabIndex = 0;
  const mobile = matchMedia('(max-width: 700px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let pausedUntil = 0;
  let pointerDown = false;
  const pause = () => { pausedUntil = Date.now() + 6000; };
  track.addEventListener('pointerdown', () => { pointerDown = true; pause(); });
  window.addEventListener('pointerup', () => { pointerDown = false; pause(); });
  window.addEventListener('pointercancel', () => { pointerDown = false; pause(); });
  track.addEventListener('wheel', pause, { passive: true });
  track.addEventListener('keydown', pause);
  setInterval(() => {
    if (!mobile.matches || reduced.matches || document.hidden || pointerDown || Date.now() < pausedUntil || track.contains(document.activeElement)) return;
    if (track.scrollWidth <= track.clientWidth) return;
    const atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
    track.scrollTo({ left: atEnd ? 0 : track.scrollLeft + (track.firstElementChild?.getBoundingClientRect().width || 140) + 16, behavior: 'smooth' });
  }, 3000);
})();
