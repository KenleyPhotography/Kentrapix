(() => {
  const toggle = document.querySelector('.nav-toggle');
  const nav = document.getElementById('site-nav');
  if (toggle && nav) {
    document.querySelector('.top').classList.add('nav-ready');
    const closeNav = () => toggle.setAttribute('aria-expanded', 'false');
    toggle.onclick = () => toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
    nav.addEventListener('click', closeNav);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
        closeNav();
        toggle.focus();
      }
    });
  }
  const applicationDialog = document.getElementById('application-dialog');
  const applicationContent = document.getElementById('application-content');
  let applicationReady = false;
  let applicationLoading = false;
  document.querySelectorAll('[data-open-application]').forEach(trigger => {
    trigger.addEventListener('click', async event => {
      event.preventDefault();
      applicationDialog.showModal();
      if (applicationReady || applicationLoading) return;
      applicationLoading = true;
      applicationContent.textContent = 'Chargement du formulaire…';
      try {
        const [response, module] = await Promise.all([fetch('/reservation'), import('./reservation.js')]);
        if (!response.ok) throw new Error();
        const source = new DOMParser().parseFromString(await response.text(), 'text/html');
        const form = source.querySelector('#photographer-application');
        if (!form) throw new Error();
        applicationContent.replaceChildren(form);
        module.initPhotographerApplication(form);
        applicationReady = true;
      } catch {
        applicationContent.textContent = 'Impossible de charger le formulaire. Fermez cette fenêtre puis réessayez.';
      } finally { applicationLoading = false; }
    });
  });
  const id = new URLSearchParams(location.search).get('id');
  const list = document.getElementById('profiles');
  const status = document.getElementById('status');
  const search = document.getElementById('search');
  const specialty = document.getElementById('specialty-filter');
  const profession = document.getElementById('profession-filter');
  const area = document.getElementById('location-filter');
  const availability = document.getElementById('availability-filter');
  const reset = document.getElementById('directory-reset');
  const tools = import('./public-data.js');
  function openLinkedSection() {
    const target = document.getElementById(location.hash.slice(1));
    if (target?.tagName === 'DETAILS') target.open = true;
  }
  document.querySelectorAll('a[href*="#pour-photographes"], a[href*="#a-propos"]').forEach(link => link.addEventListener('click', () => { const target = document.getElementById(new URL(link.href).hash.slice(1)); if (target?.tagName === 'DETAILS') target.open = true; }));
  window.addEventListener('hashchange', openLinkedSection); openLinkedSection();

  function element(tag, text, className) {
    const item = document.createElement(tag);
    item.textContent = text;
    if (className) item.className = className;
    return item;
  }

  function link(text, href, className) {
    const item = element('a', text, className);
    item.href = href;
    return item;
  }

  function image(photo) {
    const img = element('img', '');
    img.src = photo.src;
    img.alt = photo.alt || photo.category || '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('load', () => img.classList.add('is-loaded'), { once: true });
    return img;
  }

  function bookingLink(person) {
    return link(person.profession === 'graphic_designer' ? 'Parler de mon projet' : 'Réserver une date', '/photographes?id=' + encodeURIComponent(person.id) + (person.profession === 'graphic_designer' ? '#contact-createur' : '#reserver'), 'primary');
  }

  function initials(name) {
    return String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase() || 'KP';
  }

  async function mountReservation(section, person) {
    section.replaceChildren(element('p', 'Chargement du formulaire…'));
    section.setAttribute('aria-busy', 'true');
    try {
      const [response, { initReservation }] = await Promise.all([fetch('/reservation', { signal: AbortSignal.timeout(15000) }), import('./reservation.js')]);
      if (!response.ok) throw new Error();
      const source = new DOMParser().parseFromString(await response.text(), 'text/html');
      const form = source.querySelector('#form');
      form.querySelector('h2')?.remove();
      section.replaceChildren(form);
      initReservation(section, person);
    } catch {
      const retry = element('button', 'Réessayer', 'outline public-retry'); retry.type = 'button';
      retry.onclick = () => mountReservation(section, person);
      section.replaceChildren(element('p', 'Le formulaire ne peut pas être chargé. Vérifiez votre connexion.'), retry);
    } finally { section.setAttribute('aria-busy', 'false'); }
  }

  function card(person) {
    const article = element('article', '', 'card');
    const cover = element('div', '', 'card-visual');
    const placeholder = element('div', initials(person.name), 'cover');
    const photo = person.cardPhoto || person.logo;
    if (photo) {
      const portrait = image({ src: photo, alt: `Photo de ${person.name}` });
      portrait.addEventListener('error', () => portrait.replaceWith(placeholder), { once: true });
      cover.append(portrait);
    } else cover.append(placeholder);
    const details = element('div', '', 'details');
    details.append(element('h3', person.name));
    details.append(element('p', person.profession === 'graphic_designer' ? 'Graphiste' : 'Photographe', 'creator-profession'));
    if (person.fullName && person.fullName !== person.name) details.append(element('p', person.fullName, 'photographer-real-name'));
    if (person.location) details.append(element('p', person.location));
    details.append(element('span', person.available ? 'Disponible' : 'Réservations en pause', 'photographer-availability' + (person.available ? ' is-available' : '')));
    if (person.specialties?.length) {
      const tags = element('ul', '', 'specialty-tags');
      for (const name of person.specialties.slice(0, 3)) tags.append(element('li', name));
      details.append(tags);
    }
    if (Number(person.reviewCount) > 0 && Number.isFinite(Number(person.rating))) {
      details.append(element('p', `★ ${Number(person.rating).toFixed(1)} · ${person.reviewCount} avis`, 'photographer-rating'));
    }
    const actions = element('div', '', 'actions');
    actions.append(link('Voir le profil', '/photographes?id=' + encodeURIComponent(person.id), 'outline'));
    if (person.bookable || person.profession === 'graphic_designer') actions.append(bookingLink(person));
    details.append(actions);
    article.append(cover, details);
    return article;
  }

  function showProfile(person) {
    const heading = document.getElementById('directory-title');
    heading.textContent = person.name;
    document.title = person.name + ' — Kentra Pix';
    const profile = element('article', '', 'profile-page');
    const header = element('div', '', 'profile-header');
    const intro = element('div', '', 'profile-intro');
    if (person.logo) {
      const logo = element('img', '', 'photographer-logo');
      logo.src = person.logo;
      logo.alt = person.name;
      logo.width = 80;
      logo.height = 80;
      intro.append(logo);
    }
    const isGraphic = person.profession === 'graphic_designer';
    intro.append(element('p', isGraphic ? 'VOTRE GRAPHISTE' : 'VOTRE PHOTOGRAPHE', 'profile-eyebrow'));
    intro.append(heading);
    if (person.specialties?.length) { const tags = element('ul', '', 'specialty-tags profile-specialties'); person.specialties.forEach(name => tags.append(element('li', name))); intro.append(tags); }
    intro.append(element('span', person.available ? (isGraphic ? 'Disponible pour de nouveaux projets' : 'Disponible pour de nouvelles séances') : 'Nouvelles réservations en pause', 'photographer-availability' + (person.available ? ' is-available' : '')));
    if (person.fullName && person.fullName !== person.name) {
      intro.append(element('p', person.fullName, 'profile-full-name'));
    }
    if (person.location) intro.append(element('p', person.location, 'profile-location'));
    if (person.bio) {
      const about = element('section', '', 'photographer-about');
      about.append(element('h3', 'À propos'), element('p', person.bio, 'profile-bio'));
      intro.append(about);
    }
    const reserve = person.bookable && !isGraphic ? element('button', 'Réserver une date', 'primary') : null;
    if (reserve) { reserve.type = 'button'; intro.append(reserve); }
    header.append(intro);
    const portrait = element('div', '', 'profile-portrait');
    if (person.logo) portrait.append(image({ src: person.logo, alt: 'Photo de ' + person.name }));
    else portrait.append(element('span', person.name.split(/\s+/).map(word => word[0]).slice(0, 2).join(''), 'profile-monogram'));
    header.append(portrait);
    profile.append(header);

    const digits = (person.phone || '').replace(/\D/g, '');
    const whatsapp = digits.length >= 8 ? 'https://wa.me/' + (digits.length === 8 ? '509' + digits : digits) : '';
    const instagram = person.instagram ? 'https://www.instagram.com/' + encodeURIComponent(person.instagram) + '/' : '';
    const contacts = element('section', '', 'profile-contacts');
    contacts.id = 'contact-createur';
    const items = [
      ['WhatsApp', person.phone, whatsapp],
      ['Téléphone', person.phone, person.phone ? 'tel:' + person.phone.replace(/[^+0-9]/g, '') : ''],
      ['E-mail', person.email, person.email ? 'mailto:' + encodeURIComponent(person.email) : ''],
      ['Instagram', person.instagram ? '@' + person.instagram : '', instagram],
      ['Site web', person.website, /^https?:\/\//i.test(person.website || '') ? person.website : ''],
      ['Facebook', 'Facebook', /^https?:\/\//i.test(person.facebook || '') ? person.facebook : ''],
      ...(person.otherLinks || []).filter(item => item && typeof item.label === 'string' && /^https?:\/\//i.test(item.url || '')).slice(0, 3).map(item => [item.label, item.label, item.url]),
    ].filter(([, value, href]) => value && href);
    if (items.length) {
      contacts.append(element('h2', 'Contact'));
      const grid = element('div', '', 'contact-grid');
      for (const [label, value, href] of items) {
        const item = link('', href, 'contact-card');
        if (href.startsWith('https://')) { item.target = '_blank'; item.rel = 'noopener noreferrer'; }
        item.append(element('strong', label), element('span', value));
        grid.append(item);
      }
      contacts.append(grid);
      profile.append(contacts);
      if (isGraphic) intro.append(link('Parler de mon projet', '#contact-createur', 'primary'));
    }

    if (person.packages?.length) {
      const packages = element('section', '', 'profile-packages');
      packages.append(element('h2', 'Forfaits et tarifs'));
      const grid = element('div', '', 'cards');
      for (const item of person.packages) {
        const box = element('article', '', 'package-card');
        const price = new Intl.NumberFormat('fr-HT', { maximumFractionDigits: 0 }).format(item.price) + ' ' + item.currency;
        box.append(element('h3', item.name), element('strong', price, 'package-price'));
        if (item.description) box.append(element('p', item.description));
        const actions = element('div', '', 'actions');
        const useBooking = reserve ? message => reserve.dispatchEvent(new CustomEvent('quote-reserve', { detail: message })) : null;
        if (isGraphic && items.length) {
          actions.append(link('Discuter de ce projet', '#contact-createur', 'primary'));
        } else if (person.bookable && !isGraphic) {
          if (useBooking) {
            const choose = element('button', 'Réserver ce forfait', 'primary');
            choose.type = 'button';
            choose.onclick = () => useBooking('Forfait souhaité : ' + item.name + ' · tarif affiché : ' + price);
            actions.append(choose);
          }
          if (whatsapp || person.email || useBooking) {
            import('./quote-assistant.js').then(({ quoteButton }) => {
              const negotiate = quoteButton(person, useBooking, item.name + ' · ' + price);
              actions.append(negotiate);
            }).catch(() => {});
          }
        }
        if (actions.children.length) box.append(actions);
        grid.append(box);
      }
      packages.append(grid);
      profile.append(packages);
    }

    const portfolio = element('section', '', 'profile-portfolio');
    portfolio.id = 'portfolio';
    portfolio.append(element('h2', 'Portfolio'));
    if (/^https?:\/\//i.test(person.portfolioUrl || '')) {
      const external = link('Voir le portfolio externe', person.portfolioUrl, 'outline');
      external.target = '_blank';
      external.rel = 'noopener noreferrer';
      portfolio.append(external);
    }
    if (!person.photos.length) portfolio.append(element('p', isGraphic ? 'Aucune création disponible pour le moment.' : 'Aucune photo disponible pour le moment.'));
    const works = element('div', '', 'works');
    for (const photo of person.photos) {
      const figure = element('figure', '');
      const open = link('', photo.src);
      open.dataset.publicPhoto = '';
      open.dataset.photoGroup = 'profile-' + person.id;
      open.dataset.caption = photo.category || 'Portfolio';
      open.dataset.photographerName = person.name;
      open.dataset.photographerId = person.id;
      open.setAttribute('aria-label', 'Agrandir la photo · ' + photo.category);
      open.append(image(photo));
      figure.append(open, element('figcaption', photo.category));
      const like = element('button', '', 'portfolio-like');
      like.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/></svg>';
      like.type = 'button'; like.dataset.portfolioLike = photo.id; like.setAttribute('aria-pressed', 'false'); like.setAttribute('aria-label', 'Aimer cette photo'); like.title = 'Aimer cette photo';
      figure.append(like);
      works.append(figure);
    }
    portfolio.append(works);
    profile.append(portfolio);
    import('./portfolio-feedback.js').then(({ mountPortfolioFeedback }) => mountPortfolioFeedback(profile, person)).catch(() => {});
    const personalFooter = element('footer', '', 'photographer-footer');
    if (person.logo) {
      const logo = element('img', '', 'photographer-footer-logo');
      logo.src = person.logo;
      logo.alt = person.name;
      logo.width = 56;
      logo.height = 56;
      logo.loading = 'lazy';
      personalFooter.append(logo);
    }
    personalFooter.append(element('strong', person.name));
    if (person.location) personalFooter.append(element('span', person.location));
    if (items.length) {
      const nav = element('nav');
      nav.setAttribute('aria-label', 'Coordonnées du photographe');
      for (const [label, , href] of items) {
        const contact = link(label, href);
        if (href.startsWith('https://')) { contact.target = '_blank'; contact.rel = 'noopener noreferrer'; }
        nav.append(contact);
      }
      personalFooter.append(nav);
    }
    profile.append(personalFooter);
    list.before(profile);
    if (location.hash === '#portfolio') portfolio.scrollIntoView({ block: 'start' });
    if (location.hash === '#contact-createur' && items.length) contacts.scrollIntoView({ block: 'start' });
    if (!isGraphic && person.bookable && (person.phone || person.email || reserve)) {
      import('./quote-assistant.js').then(({ quoteButton }) => {
        intro.append(quoteButton(person, reserve ? message => {
          reserve.dispatchEvent(new CustomEvent('quote-reserve', { detail: message }));
        } : null));
      }).catch(() => {});
    }
    if (reserve) {
      const dialog = element('dialog', '', 'booking-screen reservation-page');
      dialog.setAttribute('aria-labelledby', 'booking-screen-title');
      const bar = element('header', '', 'booking-screen-bar');
      const close = element('button', 'Fermer ×', 'outline');
      close.type = 'button';
      const clearHash = () => { if (location.hash === '#reserver') { try { history.replaceState(null, '', location.pathname + location.search); } catch {} } }; close.onclick = () => { dialog.close(); clearHash(); }; dialog.addEventListener('close', clearHash);
      const title = element('strong', 'Réserver avec ' + person.name);
      title.id = 'booking-screen-title';
      const actions = element('div', '', 'actions');
      actions.append(element('span', 'Choisissez une date, puis contactez le photographe.', 'small'));
      actions.append(close);
      const identity = element('div', '', 'booking-screen-identity');
      if (person.logo) { const avatar = image({ src: person.logo, alt: person.name }); identity.append(avatar); }
      const copy = element('div', '', 'booking-screen-heading');
      copy.append(element('span', 'VOTRE DEMANDE DE SÉANCE', 'profile-eyebrow'), title, element('p', 'Choisissez une date. Votre photographe vous répondra pour confirmer.', 'booking-screen-description'));
      identity.append(copy);
      bar.append(identity, close);
      const section = element('section', '', 'booking-screen-content');
      section.append(element('p', 'Chargement du formulaire…'));
      dialog.append(bar, section);
      document.body.append(dialog);
      let loaded = false;
      let loading;
      reserve.onclick = () => {
        dialog.showModal();
        if (!loaded) {
          loaded = true;
          loading = mountReservation(section, person);
        }
      };
      reserve.addEventListener('quote-reserve', async event => {
        if (!dialog.open) reserve.click();
        await loading;
        const field = section.querySelector('textarea[name="message"]');
        if (field) field.value = [field.value.trim(), event.detail].filter(Boolean).join('\n\n').slice(0, field.maxLength);
      });
      if (location.hash === '#reserver') reserve.click();
    }
  }

  if (id) {
    document.querySelector('.site-footer').hidden = true;
    document.querySelector('.team-banner').hidden = true;
    const directoryEyebrow = document.querySelector('.directory > .public-eyebrow');
    if (directoryEyebrow) directoryEyebrow.hidden = true;
    document.querySelector('.directory > .public-section-lead').hidden = true;
    document.getElementById('application-dialog').remove();
    document.querySelector('.public-mobile-whatsapp')?.remove();
    document.getElementById('intro').hidden = true;
    document.getElementById('directory-filters').hidden = true;
    document.getElementById('how-it-works').hidden = true;
    list.before(link('Tous les créatifs', '/photographes', 'outline'));
  }

  async function renderPartners(people) {
    const section = document.getElementById('partenaires');
    const logos = document.getElementById('partner-logos');
    if (!logos) return;
    let partners = [];
    try {
      const response = await fetch('/api/public/partners');
      if (response.ok) {
        partners = (await response.json()).partners;
      }
    } catch { }
    if (!partners || !partners.length) {
      if (section) {
        section.hidden = true;
        section.style.display = 'none';
      }
      return;
    }
    if (section) {
      section.hidden = false;
      section.style.display = '';
    }
    logos.replaceChildren(...partners.map(partner => {
      const item = partner.href ? link('', partner.href, 'partner-logo') : element('div', '', 'partner-logo');
      item.setAttribute('aria-label', partner.name);
      if (partner.href && /^https?:\/\//i.test(partner.href)) {
        item.target = '_blank';
        item.rel = 'noopener noreferrer';
      }
      const img = document.createElement('img');
      img.src = partner.logo || ('/api/public/partners/' + encodeURIComponent(partner.id) + '/logo');
      img.alt = partner.name || 'Partenaire';
      img.loading = 'lazy';
      img.decoding = 'async';
      const name = element('span', partner.name || 'Partenaire', 'partner-name');
      img.addEventListener('error', () => { img.hidden = true; }, { once: true });
      item.append(img, name);
      return item;
    }));
    const status = document.getElementById('partner-status');
    if (status) status.textContent = '';
  }

  async function loadDirectory(fresh = false) {
    const { loadPublic, filterPhotographers, loadingCards, retryMessage } = await tools;
    status.textContent = id ? 'Chargement du profil…' : 'Chargement des créatifs…';
    status.setAttribute('aria-live', 'polite');
    loadingCards(list);
    try {
      const { photographers } = await loadPublic('/api/public/photographers' + (id ? '?id=' + encodeURIComponent(id) : ''), { fresh });
      if (!Array.isArray(photographers)) throw Error('Les profils sont indisponibles.');
      list.replaceChildren(); list.setAttribute('aria-busy', 'false');
      if (id) {
        if (!photographers.length) throw Error('Ce profil n’est plus disponible. Retrouvez les autres créatifs dans l’annuaire.');
        status.textContent = ''; document.getElementById('partenaires').hidden = true;
        return showProfile(photographers[0]);
      }
      renderPartners(photographers);
      const previousService = specialty.value, previousArea = area.value;
      specialty.replaceChildren(new Option('Tous les services', ''));
      area.replaceChildren(new Option('Toutes les zones', ''));
      for (const value of [...new Set(photographers.flatMap(p => p.specialties || []))].sort((a, b) => a.localeCompare(b, 'fr'))) specialty.add(new Option(value, value));
      for (const value of [...new Set(photographers.map(p => (p.location || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'))) area.add(new Option(value, value));
      specialty.value = previousService; area.value = previousArea;
      const draw = () => {
        const filters = { search: search.value, specialty: specialty.value, location: area.value, availability: availability.value, profession: profession.value };
        const matches = filterPhotographers(photographers, filters);
        list.replaceChildren(...matches.map(card));
        const filtered = Object.values(filters).some(Boolean); reset.hidden = !filtered;
        const label = profession.value === 'graphic_designer' ? 'graphiste' : profession.value === 'photographer' ? 'photographe' : 'créatif';
        status.textContent = matches.length ? matches.length + ' ' + label + (matches.length > 1 ? 's' : '') + (filtered ? ' correspond' + (matches.length > 1 ? 'ent' : '') + ' à votre recherche.' : ' à découvrir.') : filtered ? 'Aucun profil ne correspond à ces critères. Essayez une autre zone ou effacez les filtres.' : 'Les profils publiés apparaîtront ici. Revenez prochainement.';
      };
      search.oninput = specialty.onchange = area.onchange = availability.onchange = profession.onchange = draw;
      reset.onclick = () => { search.value = specialty.value = area.value = availability.value = profession.value = ''; draw(); search.focus(); };
      draw();
    } catch (error) {
      list.replaceChildren(); list.setAttribute('aria-busy', 'false');
      retryMessage(status, error.message || 'Impossible de charger les photographes. Vérifiez votre connexion.', () => loadDirectory(true));
      if (!id) renderPartners([]);
    }
  }
  loadDirectory().catch(() => {
    list.replaceChildren(); list.setAttribute('aria-busy', 'false');
    const retry = element('button', 'Réessayer', 'outline public-retry'); retry.type = 'button';
    retry.onclick = () => location.reload();
    status.replaceChildren(element('span', 'Les outils de recherche n’ont pas pu être chargés. '), retry);
  });
})();
