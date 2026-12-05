export function setPlaybackIcon(button, paused, subject = 'le défilement') {
  button.innerHTML = paused
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 11 7-11 7Z"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>';
  const label = `${paused ? 'Reprendre' : 'Mettre en pause'} ${subject}`;
  button.setAttribute('aria-label', label); button.title = label;
  button.setAttribute('aria-pressed', String(paused));
  button.classList.add('playback-icon');
}
