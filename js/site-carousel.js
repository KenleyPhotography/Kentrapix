const section = document.getElementById('site-carousel');
if (section && !new URLSearchParams(location.search).has('id')) {
  const track = section.querySelector('.site-carousel-track');
  const previous = section.querySelector('[data-carousel-prev]');
  const next = section.querySelector('[data-carousel-next]');
  const pause = section.querySelector('[data-carousel-pause]');
  const status = section.querySelector('[role="status"]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let stopped = reduced.matches, interacting = false, timer;
  const move = direction => {
    const cards = [...track.children];
    if (!cards.length) return;
    const current = cards.reduce((best, card, index) => Math.abs(card.offsetLeft - track.scrollLeft) < Math.abs(cards[best].offsetLeft - track.scrollLeft) ? index : best, 0);
    const target = (current + direction + cards.length) % cards.length;
    track.scrollTo({ left: cards[target].offsetLeft, behavior: reduced.matches ? 'instant' : 'smooth' });
  };
  const update = () => {
    const cards = [...track.children];
    const index = cards.reduce((best, card, i) => Math.abs(card.offsetLeft - track.scrollLeft) < Math.abs(cards[best].offsetLeft - track.scrollLeft) ? i : best, 0);
    status.textContent = cards.length ? `${Math.max(0, index) + 1} / ${cards.length}` : '';
  };
  const refresh = () => {
    clearInterval(timer);
    pause.textContent = stopped ? 'Reprendre' : 'Pause';
    if (!stopped && !reduced.matches) timer = setInterval(() => {
      if (!document.hidden && !interacting && !section.matches(':hover') && !section.contains(document.activeElement)) move(1);
    }, 5000);
  };
  previous.onclick = () => { stopped = true; refresh(); move(-1); };
  next.onclick = () => { stopped = true; refresh(); move(1); };
  pause.onclick = () => { stopped = !stopped; refresh(); };
  track.addEventListener('pointerdown', () => { interacting = true; stopped = true; refresh(); });
  window.addEventListener('pointerup', () => { interacting = false; });
  track.addEventListener('scroll', update, { passive: true });
  track.addEventListener('keydown', event => {
    if (['ArrowLeft', 'ArrowRight'].includes(event.key)) { event.preventDefault(); stopped = true; refresh(); move(event.key === 'ArrowLeft' ? -1 : 1); }
  });
  reduced.addEventListener('change', () => { stopped = reduced.matches; refresh(); });
  fetch('/api/public/carousel').then(response => {
    if (!response.ok) throw Error('Caroussel indisponible');
    return response.json();
  }).then(({ photos }) => {
    for (const [index, photo] of photos.entries()) {
      const figure = document.createElement('figure');
      figure.setAttribute('aria-roledescription', 'diapositive');
      figure.setAttribute('aria-label', `${index + 1} sur ${photos.length}`);
      const img = document.createElement('img');
      img.src = photo.src; img.alt = photo.caption || 'Photographie KentraPix'; img.loading = 'lazy'; img.decoding = 'async';
      figure.append(img);
      if (photo.caption) { const caption = document.createElement('figcaption'); caption.textContent = photo.caption; figure.append(caption); }
      img.onerror = () => { figure.remove(); if (!track.children.length) { section.hidden = true; clearInterval(timer); } update(); };
      track.append(figure);
    }
    section.hidden = !photos.length;
    section.querySelector('.site-carousel-controls').hidden = photos.length < 2;
    update(); refresh();
  }).catch(() => { section.hidden = true; });
  window.addEventListener('pagehide', () => clearInterval(timer));
}
