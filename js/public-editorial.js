import { icon } from './icons.js';
import { articleContent } from './article-content.js';

const $ = selector => document.querySelector(selector);
const node = (tag, text, cls) => { const el = document.createElement(tag); if (text) el.textContent = text; if (cls) el.className = cls; return el; };
const isProfile = new URLSearchParams(location.search).has('id');
const editorialSections = '.editorial-ribbon, .editorial-about, .editorial-journal, .editorial-community, .editorial-contact';

async function get(path) {
  const response = await fetch('/api/public/editorial/' + path);
  if (!response.ok) throw Error('Ce contenu est indisponible pour le moment.');
  return response.json();
}

const iconPaths = {
  whatsapp: '<path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2zm5.78 14.07c-.24.68-1.39 1.3-1.92 1.38-.5.08-1.14.11-3.66-.93-2.68-1.11-4.38-3.83-4.51-4.01-.13-.18-1.08-1.44-1.08-2.75 0-1.31.69-1.95.93-2.22.25-.26.54-.33.72-.33.18 0 .36 0 .52.01.17.01.4.06.62.53.24.52.81 1.97.88 2.12.07.15.12.33.02.53-.1.2-.15.32-.3.49-.15.18-.32.4-.45.54-.15.15-.31.31-.13.62.18.31.8 1.32 1.72 2.14 1.18 1.05 2.18 1.38 2.49 1.53.31.15.49.13.67-.08.18-.21.78-.91.99-1.22.21-.31.42-.26.7-.16.28.1 1.79.84 2.1 1 .31.15.52.23.6.36.07.13.07.76-.17 1.44z"/>',
  facebook: '<path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>',
  instagram: '<path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>',
  tiktok: '<path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64c.29 0 .57.04.84.12V9.41a6.33 6.33 0 0 0-.84-.06A6.34 6.34 0 0 0 3.1 15.68a6.34 6.34 0 0 0 10.82 4.48 6.27 6.27 0 0 0 1.87-4.49V8.58a8.28 8.28 0 0 0 4.8 1.54V6.69z"/>',
  x: '<path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>',
  linkedin: '<path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.46 10.9h2.77v8.37H6.46v-8.37M7.84 6.2c-.89 0-1.61.72-1.61 1.61s.72 1.61 1.61 1.61 1.61-.72 1.61-1.61c0-.89-.72-1.61-1.61-1.61z"/>',
  globe: '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z"/>',
};

function detectIcon(url) {
  if (!url) return 'globe';
  const u = url.toLowerCase();
  if (u.includes('tiktok.com')) return 'tiktok';
  if (u.includes('x.com') || u.includes('twitter.com')) return 'x';
  if (u.includes('linkedin.com')) return 'linkedin';
  if (u.includes('instagram.com')) return 'instagram';
  if (u.includes('facebook.com') || u.includes('fb.me')) return 'facebook';
  if (u.includes('wa.me') || u.includes('whatsapp.com')) return 'whatsapp';
  return 'globe';
}

function socials(settings) {
  const wa = (settings.whatsapp || '').replace(/\D/g, '');
  const otherIcon = detectIcon(settings.otherUrl);
  const entries = [
    ['WhatsApp', wa ? 'https://wa.me/' + wa : '', 'whatsapp'],
    ['Facebook', settings.facebook, 'facebook'],
    ['Instagram', settings.instagram, 'instagram'],
    ['TikTok', settings.tiktok, 'tiktok'],
    [settings.otherLabel || 'Réseau social', settings.otherUrl, otherIcon],
  ];
  $('#footer-socials').replaceChildren(...entries.filter(([, url]) => url).map(([label, url, icon]) => {
    const a = node('a', '', `social-btn social-${icon}`);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.setAttribute('aria-label', label);
    a.title = label;
    a.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">${iconPaths[icon] || iconPaths.globe}</svg>`;
    return a;
  }));
}

function applySettings(s) {
  const journalSection = document.getElementById('journal');
  const journalRibbon = document.querySelector('.editorial-ribbon');
  const journalNavLinks = document.querySelectorAll('a[href*="#journal"]');
  const isBlogShown = s.showBlog !== false && s.showBlog !== 0 && s.showBlog !== '0';
  if (journalSection) journalSection.hidden = !isBlogShown;
  if (journalRibbon) journalRibbon.hidden = !isBlogShown;
  journalNavLinks.forEach(a => { a.hidden = !isBlogShown; });

  const isProfilesShown = s.showProfiles !== false && s.showProfiles !== 0 && s.showProfiles !== '0';
  const directorySection = document.getElementById('photographes');
  if (directorySection) directorySection.hidden = !isProfilesShown;
  document.querySelectorAll('#nav-photographes, #footer-photographes, a[href="#photographes"]').forEach(a => {
    a.hidden = !isProfilesShown;
  });

  const isPartnersShown = s.showPartners !== false && s.showPartners !== 0 && s.showPartners !== '0';
  const partnersSection = document.getElementById('partenaires');
  if (partnersSection && !isPartnersShown) {
    partnersSection.hidden = true;
    partnersSection.style.display = 'none';
  }
  document.querySelectorAll('a[href="#partenaires"]').forEach(a => { a.hidden = !isPartnersShown; });

  const isBrandLogoShown = s.showBrandLogo !== false && s.showBrandLogo !== 0 && s.showBrandLogo !== '0';
  document.querySelectorAll('.public-nav-logo img, .public-footer-logo img').forEach(img => {
    img.hidden = !isBrandLogoShown;
    img.style.display = isBrandLogoShown ? '' : 'none';
  });

  if (s.aboutTitle) $('#about-title').textContent = s.aboutTitle;
  if (s.aboutText) $('#about-text').textContent = s.aboutText;
  if (s.communityText) $('#community-text').textContent = s.communityText;
  const wa = (s.whatsapp || '').replace(/\D/g, '');
  const whatsapp = $('#contact-whatsapp');
  if (whatsapp) {
    whatsapp.hidden = !wa;
    if (wa) {
      whatsapp.href = 'https://wa.me/' + wa + '?text=' + encodeURIComponent('Bonjour KentraPix, je souhaite avoir des informations sur vos services.');
    }
  }
  const email = $('#contact-email');
  if (email) {
    email.hidden = !s.email;
    email.href = 'mailto:' + (s.email || '');
    const small = email.querySelector('small');
    if (small) small.textContent = s.email || '';
  }
  const communityLink = s.communityUrl || 'https://chat.whatsapp.com/CbVOx78brFwCzzuZl2AyRS?s=cl&p=a&iam=2';
  const community = $('#community-join');
  if (community) {
    community.hidden = !communityLink;
    community.href = communityLink;
  }
  const navCommunity = $('#nav-communaute');
  if (navCommunity) {
    navCommunity.href = communityLink;
  }
  const footerCommunity = $('#footer-communaute');
  if (footerCommunity) {
    footerCommunity.href = communityLink;
  }
  const floating = $('.public-mobile-whatsapp');
  if (floating) {
    floating.hidden = !wa;
    if (wa) floating.href = 'https://wa.me/' + wa;
  }
  socials(s);
}

function init() {
  $('#footer-year').textContent = new Date().getFullYear();
  socials({ whatsapp: '50935022418', facebook: 'https://www.facebook.com/profile.php?id=61596986912457', instagram: 'https://www.instagram.com/kentrapix1?evlk=MWlidWpzMGhvMzNjaA==', tiktok: 'https://www.tiktok.com/@kentrapix1?_r=1&_t=ZS-9BmvXZdRJRp', otherUrl: '' });
  get('settings').then(({ settings }) => applySettings(settings)).catch(() => { });

  const btt = document.getElementById('back-to-top');
  if (btt) {
    btt.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  let posts = [], category = 'Tous', count = 3;
  const grid = $('#journal-posts'), status = $('#journal-status'), more = $('#journal-more');

  function render() {
    const search = $('#journal-search').value.trim().toLocaleLowerCase('fr');
    const filtered = posts.filter(p => (category === 'Tous' || p.category === category) && `${p.title} ${p.excerpt} ${p.category}`.toLocaleLowerCase('fr').includes(search));
    grid.replaceChildren(...filtered.slice(0, count).map((post, index) => {
      const featured = index === 0 && category === 'Tous' && !search;
      const card = node('article', '', 'journal-card' + (featured ? ' journal-featured' : ''));
      const button = node('a', '', 'journal-card-open');
      button.href = '/photographes?article=' + encodeURIComponent(post.id);
      const art = node('div', '', 'journal-cover');
      if (post.has_cover) {
        const img = node('img');
        img.src = '/api/public/editorial/posts/' + post.id + '/cover?v=' + encodeURIComponent(post.updated_at);
        img.alt = '';
        img.loading = 'lazy';
        img.addEventListener('error', () => img.remove());
        art.append(img);
      } else {
        art.append(node('span', 'KentraPix', 'journal-cover-word'), node('span', '✦', 'journal-cover-star'));
      }
      const copy = node('div', '', 'journal-card-copy');
      if (featured) copy.append(node('span', 'À LA UNE · LE JOURNAL KENTRAPIX', 'journal-feature-label'));
      const date = post.published_at ? new Date(post.published_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Port-au-Prince' }) : '';
      const readingMin = post.reading_minutes || 1;
      copy.append(
        node('p', post.category + (date ? ' · ' + date : '') + ` · ${readingMin} min de lecture`, 'journal-meta'),
        node('h3', post.title),
        node('p', post.excerpt),
        node('span', 'Lire l’histoire ', 'journal-read')
      );
      button.append(art, copy);
      button.onclick = event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openArticle(post.id, button, true);
      };
      card.append(button);
      return card;
    }));
    status.textContent = !posts.length ? 'Le journal se prépare. Nos prochains articles seront à découvrir ici.' : !filtered.length ? 'Aucun article ne correspond à votre recherche.' : `${filtered.length} article${filtered.length > 1 ? 's' : ''} à découvrir`;
    more.hidden = filtered.length <= count;
  }

  async function load() {
    status.textContent = 'Chargement du journal…';
    try {
      ({ posts } = await get('posts'));
      const categories = ['Tous', ...new Set(posts.map(p => p.category))];
      $('#journal-filters').replaceChildren(...categories.map(name => {
        const button = node('button', name);
        button.type = 'button';
        button.setAttribute('aria-pressed', String(name === category));
        button.onclick = () => {
          category = name;
          count = 3;
          $('#journal-filters').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
          render();
        };
        return button;
      }));
      render();
    } catch (error) {
      status.replaceChildren(node('span', error.message + ' '));
      const retry = node('button', 'Réessayer', 'editorial-text-link');
      retry.type = 'button';
      retry.onclick = load;
      status.append(retry);
    }
  }

  $('#journal-search').addEventListener('input', () => { count = 3; render(); });
  more.onclick = () => { count += 3; render(); };
  load();

  const articleId = new URLSearchParams(location.search).get('article');
  if (articleId) openArticle(articleId);

  window.addEventListener('popstate', () => {
    const id = new URLSearchParams(location.search).get('article');
    if (id) openArticle(id);
    else $('#article-dialog')?.close();
  });

  const progress = node('div', '', 'site-reading-progress');
  progress.setAttribute('aria-hidden', 'true');
  document.body.prepend(progress);
  const update = () => {
    const range = document.documentElement.scrollHeight - innerHeight;
    progress.style.transform = `scaleX(${range > 0 ? scrollY / range : 0})`;
  };
  window.addEventListener('scroll', update, { passive: true });
  update();

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if ('IntersectionObserver' in window && !reduced.matches) {
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    }), { threshold: .08 });
    document.querySelectorAll('.editorial-about, .editorial-section-head, .editorial-community, .editorial-contact').forEach(el => {
      el.classList.add('editorial-reveal');
      observer.observe(el);
    });
  }

  if ('IntersectionObserver' in window) {
    const navObserver = new IntersectionObserver(entries => {
      entries.filter(entry => entry.isIntersecting).forEach(entry => {
        document.querySelectorAll('#site-nav a').forEach(link => {
          if (link.hash === '#' + entry.target.id) link.setAttribute('aria-current', 'location');
          else link.removeAttribute('aria-current');
        });
      });
    }, { rootMargin: '-15% 0px -55% 0px' });
    document.querySelectorAll('#annuaire, #journal, #a-propos, #communaute, #contact').forEach(section => navObserver.observe(section));
  }
}

async function openArticle(id, trigger, push = false) {
  $('#article-dialog')?.close();
  const dialog = node('dialog', '', 'article-dialog');
  dialog.id = 'article-dialog';
  dialog.setAttribute('aria-labelledby', 'article-heading');

  const bar = node('div', '', 'article-dialog-bar');
  const brand = node('span', 'Le journal KentraPix', 'article-brand');
  const close = node('button', 'Fermer ×', 'article-close-btn');
  close.type = 'button';
  close.onclick = () => dialog.close();
  bar.append(brand, close);

  const content = node('article', '', 'article-reading');
  const loading = node('h2', 'Chargement…');
  loading.id = 'article-heading';
  content.append(loading);
  dialog.append(bar, content);

  document.body.append(dialog);
  document.documentElement.classList.add('article-open');
  dialog.showModal();

  if (push) {
    const url = new URL(location.href);
    url.searchParams.set('article', id);
    history.pushState(null, '', url);
  }

  dialog.addEventListener('close', () => {
    document.documentElement.classList.remove('article-open');
    dialog.remove();
    const url = new URL(location.href);
    if (url.searchParams.get('article') === id) {
      url.searchParams.delete('article');
      history.replaceState(null, '', url);
    }
    trigger?.focus();
  });

  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });

  try {
    const { post } = await get('posts/' + encodeURIComponent(id));
    if (!dialog.isConnected) return;
    const title = node('h2', post.title);
    title.id = 'article-heading';
    const words = (post.body || '').split(/\s+/).filter(Boolean).length;
    const minutes = Math.max(1, Math.ceil(words / 200));
    const dateFormatted = post.published_at ? new Date(post.published_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Port-au-Prince' }) : '';

    const eyebrow = node('p', `${post.category} · ${minutes} min de lecture${dateFormatted ? ' · ' + dateFormatted : ''}`, 'public-eyebrow');
    const intro = node('p', post.excerpt, 'article-intro');
    content.replaceChildren(eyebrow, title, intro);

    if (post.has_cover) {
      const img = node('img');
      img.src = '/api/public/editorial/posts/' + post.id + '/cover?v=' + encodeURIComponent(post.updated_at);
      img.alt = post.title || 'Couverture';
      img.onerror = () => img.remove();
      content.append(img);
    }

    const body = node('div', '', 'article-body');
    articleContent(post.body, body);
    let visitor;
    try { visitor = localStorage.getItem('kp-blog-visitor') || crypto.randomUUID(); localStorage.setItem('kp-blog-visitor', visitor); } catch {}
    const record = async value => {
      if (!visitor) return;
      const response = await fetch('/api/public/editorial/posts/' + post.id + '/engagement', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visitor, ...(value === undefined ? {} : { liked: value }) })
      });
      if (!response.ok) throw Error('Enregistrement impossible');
    };
    record().catch(() => {});
    content.append(body);

    const actions = node('div', '', 'article-actions-bar');

    const likeKey = 'kp_like_' + id;
    let isLiked = false;
    try { isLiked = localStorage.getItem(likeKey) === '1'; } catch { }
    const likeBtn = node('button', '', 'article-like-btn' + (isLiked ? ' is-liked' : ''));
    likeBtn.type = 'button';
    likeBtn.setAttribute('aria-label', isLiked ? 'Vous aimez cet article' : 'Aimer cet article');
    likeBtn.setAttribute('aria-pressed', String(isLiked));
    likeBtn.innerHTML = icon('heart');
    likeBtn.onclick = async () => {
      likeBtn.disabled = true;
      try { await record(!isLiked); } catch { likeBtn.disabled = false; return; }
      likeBtn.disabled = false;
      isLiked = !isLiked;
      try {
        localStorage.setItem(likeKey, isLiked ? '1' : '0');
      } catch { }
      likeBtn.classList.toggle('is-liked', isLiked);
      likeBtn.setAttribute('aria-label', isLiked ? 'Vous aimez cet article' : 'Aimer cet article');
      likeBtn.setAttribute('aria-pressed', String(isLiked));
      likeBtn.innerHTML = icon('heart');
      likeBtn.classList.add('like-pop');
      setTimeout(() => likeBtn.classList.remove('like-pop'), 450);
    };

    const share = node('button', 'Partager cet article ', 'article-share');
    share.innerHTML = `${icon('share')} <span>Partager l’article</span>`;
    share.type = 'button';
    const result = node('p', '', 'article-share-status');
    result.setAttribute('role', 'status');
    share.onclick = async () => {
      const url = new URL('/photographes', location.origin);
      url.searchParams.set('article', id);
      try {
        if (navigator.share) {
          await navigator.share({ title: post.title, text: post.excerpt, url: url.href });
        } else {
          await navigator.clipboard.writeText(url.href);
          result.textContent = '✓ Lien copié !';
          setTimeout(() => { if (result.textContent === '✓ Lien copié !') result.textContent = ''; }, 3000);
        }
      } catch (error) {
        if (error.name !== 'AbortError') {
          const a = node('a', 'Ouvrir le lien de cet article');
          a.href = url.href;
          result.replaceChildren(a);
        }
      }
    };

    actions.append(likeBtn, share);
    content.append(actions, result);
    const commentsSection = node('section', '', 'blog-comments');
    const commentsHeading = node('h2', 'Commentaires');
    const commentsList = node('div', '', 'blog-comment-list');
    const commentsStatus = node('p', 'Chargement...');
    commentsStatus.setAttribute('role', 'status');
    const form = document.createElement('form');
    form.className = 'blog-comment-form';
    form.innerHTML = '<label>Votre nom<input name="name" required maxlength="80" autocomplete="name"></label><fieldset class="blog-rating"><legend>Votre note</legend>' + [1,2,3,4,5].map(n => `<label><input type="radio" name="rating" value="${n}" required aria-label="${n} sur 5"><span aria-hidden="true">&#9733;</span></label>`).join('') + '</fieldset><label>Votre commentaire<textarea name="message" required maxlength="2000" rows="4"></textarea></label><button class="primary" type="submit">Publier le commentaire</button>';
    commentsSection.append(commentsHeading, commentsList, commentsStatus, form);
    content.append(commentsSection);
    const renderComment = comment => {
      const card = node('article', '', 'blog-comment');
      const date = new Date(comment.created_at);
      card.append(node('strong', comment.name), node('span', '\u2605'.repeat(comment.rating || 5), 'blog-comment-stars'), node('small', date.toLocaleDateString('fr-FR')), node('p', comment.message));
      return card;
    };
    const loadComments = async () => {
      try {
        const response = await fetch('/api/public/editorial/posts/' + id + '/comments');
        if (!response.ok) throw Error();
        const { comments } = await response.json();
        commentsList.replaceChildren(...comments.map(renderComment));
        commentsStatus.textContent = comments.length ? '' : 'Soyez le premier a commenter.';
      } catch {
        commentsStatus.replaceChildren(node('span', 'Commentaires indisponibles. '));
        const retry = node('button', 'Reessayer', 'outline'); retry.type = 'button'; retry.onclick = loadComments; commentsStatus.append(retry);
      }
    };
    loadComments();
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector('button'); button.disabled = true;
      commentsStatus.textContent = 'Publication...';
      try {
        const response = await fetch('/api/public/editorial/posts/' + id + '/comments', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form)))
        });
        if (!response.ok) throw Error();
        const { comment } = await response.json();
        commentsList.prepend(renderComment(comment));
        form.elements.message.value = '';
        commentsStatus.textContent = 'Commentaire publie.';
      } catch { commentsStatus.textContent = 'Publication impossible. Reessayez.'; }
      finally { button.disabled = false; }
    };

  } catch (error) {
    const heading = node('h2', 'Article indisponible');
    heading.id = 'article-heading';
    content.replaceChildren(heading, node('p', error.message));
  }
}

if (isProfile) document.querySelectorAll(editorialSections).forEach(el => { el.hidden = true; });
else init();
