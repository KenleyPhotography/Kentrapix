import { icon } from './icons.js';
let active = null;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export function openPublicGallery(links, start = 0, trigger = null) {
  const photos = links.map(link => ({ src: link.href, caption: link.dataset.caption || link.querySelector('img')?.alt || 'Photo du portfolio', name: link.dataset.photographerName || '', profile: link.dataset.photographerId ? '/photographes?id=' + encodeURIComponent(link.dataset.photographerId) : '' })).filter(photo => {
    const url = new URL(photo.src, location.origin); return url.origin === location.origin && url.pathname.startsWith('/portfolio-media/');
  });
  if (!photos.length) return;
  active?.close();
  const dialog = document.createElement('dialog'); dialog.className = 'public-gallery'; dialog.setAttribute('aria-label', 'Galerie du portfolio');
  dialog.innerHTML = `<header class="public-gallery-bar"><div><strong class="public-gallery-name"></strong><span class="public-gallery-counter" role="status" aria-live="polite"></span></div><button type="button" data-gallery="close" aria-label="Fermer la galerie" title="Fermer">${icon('close')}</button></header><div class="public-gallery-stage"><img alt="" draggable="false"><button type="button" data-gallery="previous" aria-label="Photo précédente" title="Photo précédente">${icon('photoPrevious')}</button><button type="button" data-gallery="next" aria-label="Photo suivante" title="Photo suivante">${icon('photoNext')}</button><div class="public-gallery-status" role="status"><span>Chargement de la photo…</span><button type="button" data-gallery="retry" hidden>Réessayer</button></div></div><footer class="public-gallery-footer"><div><p class="public-gallery-caption"></p><a class="public-gallery-profile">Voir le profil du photographe</a></div><div class="public-gallery-zoom" role="group" aria-label="Zoom"><button type="button" data-gallery="out" aria-label="Réduire">${icon('minus')}</button><button type="button" data-gallery="reset" aria-label="Réinitialiser le zoom">100 %</button><button type="button" data-gallery="in" aria-label="Agrandir">${icon('plus')}</button></div></footer>`;
  const stage = dialog.querySelector('.public-gallery-stage'), img = stage.querySelector('img'), status = dialog.querySelector('.public-gallery-status'), retry = status.querySelector('button');
  const pointers = new Map(); let index = clamp(start, 0, photos.length - 1), zoom = 1, x = 0, y = 0, down = null, pinch = null, hadPinch = false, timeout;
  const transform = () => {
    const maxX = Math.max(0, (img.clientWidth * zoom - stage.clientWidth) / 2), maxY = Math.max(0, (img.clientHeight * zoom - stage.clientHeight) / 2);
    x = clamp(x, -maxX, maxX); y = clamp(y, -maxY, maxY);
    img.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    dialog.querySelector('[data-gallery=reset]').textContent = Math.round(zoom * 100) + ' %';
    stage.classList.toggle('is-zoomed', zoom > 1);
    dialog.querySelector('[data-gallery=out]').disabled = zoom <= 1;
    dialog.querySelector('[data-gallery=in]').disabled = zoom >= 4;
  };
  const setZoom = value => { zoom = clamp(value, 1, 4); if (zoom === 1) x = y = 0; transform(); };
  const fail = () => { clearTimeout(timeout); status.hidden = false; status.querySelector('span').textContent = 'Cette photo ne peut pas être chargée. Vérifiez votre connexion.'; retry.hidden = false; img.hidden = true; stage.setAttribute('aria-busy', 'false'); };
  const load = (fresh = false) => {
    clearTimeout(timeout); zoom = 1; x = y = 0; transform(); img.hidden = true; retry.hidden = true; status.hidden = false; status.querySelector('span').textContent = 'Chargement de la photo…'; stage.setAttribute('aria-busy', 'true');
    const photo = photos[index];
    dialog.querySelector('.public-gallery-name').textContent = photo.name || 'Portfolio KentraPix';
    dialog.querySelector('.public-gallery-counter').textContent = `${index + 1} / ${photos.length}`;
    dialog.querySelector('.public-gallery-caption').textContent = photo.caption;
    const profile = dialog.querySelector('.public-gallery-profile'); profile.hidden = !photo.profile; if (photo.profile) profile.href = photo.profile;
    dialog.querySelector('[data-gallery=previous]').disabled = dialog.querySelector('[data-gallery=next]').disabled = photos.length < 2;
    img.alt = photo.caption;
    img.onload = () => { clearTimeout(timeout); status.hidden = true; img.hidden = false; stage.setAttribute('aria-busy', 'false'); transform(); };
    img.onerror = fail;
    const url = new URL(photo.src); if (fresh) url.searchParams.set('retry', Date.now()); img.src = url.href;
    if (img.complete && img.naturalWidth) img.onload(); else timeout = setTimeout(fail, 20000);
  };
  const move = direction => { index = (index + direction + photos.length) % photos.length; pointers.clear(); pinch = null; load(); };
  dialog.addEventListener('click', event => {
    const action = event.target.closest('[data-gallery]')?.dataset.gallery;
    if (action === 'close') dialog.close(); if (action === 'previous') move(-1); if (action === 'next') move(1); if (action === 'in') setZoom(zoom + .5); if (action === 'out') setZoom(zoom - .5); if (action === 'reset') setZoom(1); if (action === 'retry') load(true);
  });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); move(-1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); move(1); }
    if (event.key === '+' || event.key === '=') { event.preventDefault(); setZoom(zoom + .5); }
    if (event.key === '-') { event.preventDefault(); setZoom(zoom - .5); }
  });
  stage.addEventListener('dblclick', event => { if (!event.target.closest('button')) setZoom(zoom > 1 ? 1 : 2); });
  const distance = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  stage.addEventListener('pointerdown', event => {
    if (event.target.closest('button')) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY }); stage.setPointerCapture(event.pointerId);
    if (pointers.size === 1) { down = { x: event.clientX, y: event.clientY, panX: x, panY: y }; hadPinch = false; }
    if (pointers.size === 2) { pinch = { distance: distance(), zoom }; hadPinch = true; }
  });
  stage.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2 && pinch?.distance) setZoom(pinch.zoom * distance() / pinch.distance);
    else if (pointers.size === 1 && down && zoom > 1 && !hadPinch) { x = down.panX + event.clientX - down.x; y = down.panY + event.clientY - down.y; transform(); }
  });
  const release = event => {
    if (!pointers.has(event.pointerId)) return;
    if (event.type === 'pointerup' && pointers.size === 1 && !hadPinch && zoom === 1 && down) {
      const dx = event.clientX - down.x, dy = event.clientY - down.y;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) move(dx < 0 ? 1 : -1);
    }
    pointers.delete(event.pointerId); if (pointers.size < 2) pinch = null; if (!pointers.size) down = null;
  };
  stage.addEventListener('pointerup', release); stage.addEventListener('pointercancel', release);
  window.addEventListener('resize', transform);
  dialog.addEventListener('close', () => { clearTimeout(timeout); window.removeEventListener('resize', transform); img.onload = img.onerror = null; img.removeAttribute('src'); document.documentElement.classList.remove('public-gallery-open'); dialog.remove(); if (active === dialog) active = null; if (trigger?.isConnected) trigger.focus({ preventScroll: true }); }, { once: true });
  document.body.append(dialog); active = dialog; document.documentElement.classList.add('public-gallery-open'); dialog.showModal(); load();
}
document.addEventListener('click', event => {
  const link = event.target.closest('a[data-public-photo]');
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0) return;
  const group = link.dataset.photoGroup;
  const links = [...document.querySelectorAll('a[data-public-photo]')].filter(item => item.dataset.photoGroup === group);
  event.preventDefault(); openPublicGallery(links, links.indexOf(link), link);
});
