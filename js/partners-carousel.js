(() => {
  const track = document.getElementById('partner-logos');
  if (!track) return;
  track.setAttribute('role', 'region');
  track.setAttribute('aria-label', 'Logos des partenaires en défilement continu');
  track.tabIndex = 0;
  const build = () => {
    const originals = [...track.children].filter(child => child.classList.contains('partner-logo'));
    if (!originals.length) return;
    const group = document.createElement('div'); group.className = 'partner-ribbon-group';
    const repeats = Math.max(1, Math.ceil(1800 / (originals.length * 220)));
    for (let n = 0; n < repeats; n++) for (const original of originals) {
      const item = n ? original.cloneNode(true) : original;
      if (n) { item.setAttribute('aria-hidden', 'true'); item.inert = true; }
      group.append(item);
    }
    const clone = group.cloneNode(true); clone.inert = true; clone.setAttribute('aria-hidden', 'true');
    const belt = document.createElement('div'); belt.className = 'partner-ribbon-belt';
    belt.style.setProperty('--partner-duration', `${Math.max(30, originals.length * repeats * 7)}s`);
    belt.append(group, clone); track.replaceChildren(belt);
  };
  new MutationObserver(build).observe(track, { childList: true });
  build();
})();
