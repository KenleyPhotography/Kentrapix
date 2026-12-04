const pending = new Map();
export function loadPublic(path, { fresh = false } = {}) {
  if (fresh) pending.delete(path);
  if (!pending.has(path)) {
    const request = fetch(path, { signal: AbortSignal.timeout(15000), headers: { Accept: 'application/json' } })
      .then(async response => {
        if (!response.ok) throw Error(response.status === 404 ? 'Ce contenu n’est plus disponible.' : 'Le contenu ne peut pas être chargé pour le moment.');
        return response.json();
      }).catch(error => { pending.delete(path); throw error; });
    pending.set(path, request);
  }
  return pending.get(path);
}
export const normalized = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('fr');
export function filterPhotographers(people, { search = '', specialty = '', location = '', availability = '', profession = '' } = {}) {
  const term = normalized(search);
  return people.filter(person => (!term || normalized([person.name, person.fullName, person.location].join(' ')).includes(term))
    && (!profession || (person.profession || 'photographer') === profession)
    && (!specialty || person.specialties?.includes(specialty))
    && (!location || normalized(person.location) === normalized(location))
    && (!availability || (availability === 'available' ? person.available === true : person.available !== true)));
}
export function loadingCards(container, count = 3) {
  container.replaceChildren();
  container.setAttribute('aria-busy', 'true');
  for (let i = 0; i < count; i++) {
    const card = document.createElement('div'); card.className = 'public-skeleton'; card.setAttribute('aria-hidden', 'true');
    card.innerHTML = '<div></div><span></span><span></span>'; container.append(card);
  }
}
export function retryMessage(status, message, retry) {
  status.replaceChildren(document.createTextNode(message + ' '));
  const button = document.createElement('button'); button.type = 'button'; button.className = 'outline public-retry'; button.textContent = 'Réessayer';
  button.onclick = retry; status.append(button);
}
