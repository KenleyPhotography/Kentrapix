const section = document.getElementById('site-carousel');
if (section && !new URLSearchParams(location.search).has('id')) {
  const track = section.querySelector('.site-carousel-track');
  const pause = section.querySelector('[data-carousel-pause]');
  const status = section.querySelector('[role="status"]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let stopped = reduced.matches;
  const update = () => { section.classList.toggle('is-paused', stopped); pause.textContent = stopped ? 'Reprendre' : 'Pause'; pause.setAttribute('aria-pressed', String(stopped)); };
  pause.onclick = () => { stopped = !stopped; update(); };
  reduced.addEventListener('change', () => { stopped = reduced.matches; update(); });
  fetch('/api/public/carousel').then(response => {
    if (!response.ok) throw Error('Photos indisponibles'); return response.json();
  }).then(({ photos }) => {
    if (!photos.length) return;
    const belt = document.createElement('div'); belt.className = 'photo-ribbon-belt';
    const group = document.createElement('div'); group.className = 'photo-ribbon-group';
    const repeats = Math.max(1, Math.ceil(1800 / (photos.length * 300)));
    for (let repeat = 0; repeat < repeats; repeat++) for (const photo of photos) {
      const figure = document.createElement('figure');
      if (repeat) figure.setAttribute('aria-hidden', 'true');
      const img = document.createElement('img'); img.src = photo.src; img.alt = photo.caption || 'Photographie KentraPix'; img.decoding = 'async'; img.loading = 'eager';
      figure.append(img);
      if (photo.caption) { const caption = document.createElement('figcaption'); caption.textContent = photo.caption; figure.append(caption); }
      group.append(figure);
    }
    const clone = group.cloneNode(true); clone.setAttribute('aria-hidden', 'true'); clone.inert = true;
    belt.append(group, clone); belt.style.setProperty('--ribbon-duration', `${Math.max(25, photos.length * repeats * 7)}s`);
    track.replaceChildren(belt); track.setAttribute('aria-label', 'Photos en défilement continu');
    section.hidden = false; status.textContent = ''; update();
  }).catch(() => { section.hidden = true; });
}
