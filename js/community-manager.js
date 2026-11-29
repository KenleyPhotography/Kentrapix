import { api, escape } from './service.js';
import { auth } from './auth.js';
import { icon } from './icons.js';

export const communityPage = () => `<div class="greeting"><h1>Salon des photographes</h1><p class="small">Conseils, idées et collaborations dans votre espace privé.</p></div>
<section class="settings photographer-chat" id="photographer-chat">
  <header><span class="chat-room-symbol">${icon('chat')}</span><div><h2>La communauté KentraPix</h2><p class="small">Un espace réservé aux photographes.</p></div><button class="btn sm" type="button" data-chat-refresh>${icon('clock')} Actualiser</button></header>
  <form class="chat-search" data-chat-search><label for="chat-search">Rechercher dans les échanges</label><div class="row"><input type="search" id="chat-search" name="q" maxlength="120" placeholder="Un sujet, un nom, un conseil…"><button type="submit" class="btn">${icon('search')} Rechercher</button></div></form>
  <p role="status" data-chat-status>Chargement des échanges…</p>
  <button class="btn sm chat-older" type="button" data-chat-older hidden>Charger les messages précédents</button>
  <div class="chat-messages" data-chat-messages role="region" aria-label="Messages du salon" tabindex="0"></div>
  <form data-chat-form><label for="chat-message">Votre message</label><textarea id="chat-message" name="body" rows="3" maxlength="2000" required placeholder="Un conseil, une question, une idée de collaboration…"></textarea><div><span class="small">Visible par les photographes de KentraPix.</span><button class="btn primary" type="submit">${icon('send')} Envoyer</button></div></form>
</section>${auth.session()?.role === 'owner' ? '<details class="settings chat-moderation"><summary>Signalements à examiner</summary><div data-chat-reports></div></details>' : ''}`;

export async function bindCommunity(toast) {
  const root = document.getElementById('photographer-chat'); if (!root) return;
  const user = auth.session(), list = root.querySelector('[data-chat-messages]'), status = root.querySelector('[data-chat-status]');
  const older = root.querySelector('[data-chat-older]');
  let loading = false, items = [], term = '', archive = false;
  const formatTime = value => new Date(value).toLocaleString('fr-FR', { timeZone: 'America/Port-au-Prince', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  async function load({ history = false, scroll = false } = {}) {
    if (loading || !root.isConnected) return;
    loading = true; older.disabled = true;
    const oldHeight = list.scrollHeight, oldTop = list.scrollTop;
    try {
      const params = new URLSearchParams({ q: term });
      if (history && items[0]) params.set('before', items[0].id);
      const result = await api('/api/admin/community/messages?' + params);
      if (!root.isConnected) return;
      const shouldScroll = scroll || !history && list.scrollHeight - list.scrollTop - list.clientHeight < 100;
      items = history ? [...new Map([...result.messages, ...items].map(item => [item.id, item])).values()] : result.messages;
      if (history) archive = true;
      const html = items.map(message => `<article class="chat-message ${message.authorId === user.id ? 'is-mine' : ''}"><span class="chat-avatar">${escape(message.name.trim().slice(0, 1).toUpperCase())}</span><div><header><strong>${escape(message.name)}</strong><time datetime="${escape(message.createdAt)}">${escape(formatTime(message.createdAt))}</time>${message.authorId === user.id || user.role === 'owner' ? `<button class="icon" type="button" data-delete-message="${escape(message.id)}" aria-label="Supprimer le message de ${escape(message.name)}">${icon('trash')}</button>` : ''}${message.authorId !== user.id ? `<button class="text-link chat-report" type="button" data-report-message="${escape(message.id)}">Signaler</button>` : ''}</header><p>${escape(message.body)}</p></div></article>`).join('') || '<div class="chat-empty">Aucun message pour cette recherche. Partagez votre première idée avec les photographes.</div>';
      if (list.innerHTML !== html) list.innerHTML = html;
      if (history) list.scrollTop = oldTop + list.scrollHeight - oldHeight;
      else if (shouldScroll) list.scrollTop = list.scrollHeight;
      older.hidden = !result.hasMore;
      status.textContent = term ? `${items.length} résultat(s) chargé(s)` : archive ? 'Historique affiché · actualisez pour revenir aux derniers échanges' : 'Échanges actualisés · mise à jour toutes les 12 secondes';
    } catch (error) { status.textContent = error.message; }
    finally { loading = false; older.disabled = false; }
  }
  const searchForm = root.querySelector('[data-chat-search]');
  searchForm.onsubmit = async event => { event.preventDefault(); if (loading) return; term = searchForm.elements.q.value.trim(); archive = false; items = []; await load({ scroll: true }); };
  root.querySelector('[data-chat-refresh]').onclick = () => { if (loading) return; archive = false; load({ scroll: true }); };
  older.onclick = () => load({ history: true });
  list.onclick = async event => {
    const report = event.target.closest('[data-report-message]');
    if (report) {
      const dialog = document.createElement('dialog'); dialog.className = 'chat-report-dialog';
      dialog.setAttribute('aria-labelledby', 'report-title');
      dialog.innerHTML = '<form><h2 id="report-title">Signaler un message</h2><label>Motif<textarea name="reason" minlength="5" maxlength="500" rows="4" required placeholder="Expliquez le problème au propriétaire…"></textarea></label><div class="row"><button class="btn" type="button" data-cancel>Annuler</button><button class="btn primary" type="submit">Envoyer le signalement</button></div></form>';
      document.body.append(dialog); dialog.onclose = () => dialog.remove(); dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
      dialog.querySelector('form').onsubmit = async event => {
        event.preventDefault(); const button = event.currentTarget.querySelector('[type=submit]'); button.disabled = true;
        try { await api('/api/admin/community/messages/' + report.dataset.reportMessage + '/report', { method: 'POST', body: Object.fromEntries(new FormData(event.currentTarget)) }); toast('Signalement transmis au propriétaire.'); dialog.close(); await reports(); }
        catch (error) { toast(error.message); button.disabled = false; }
      };
      dialog.showModal(); return;
    }
    const button = event.target.closest('[data-delete-message]');
    if (!button || !confirm('Supprimer ce message du salon ?')) return;
    button.disabled = true;
    try { await api('/api/admin/community/messages/' + button.dataset.deleteMessage, { method: 'DELETE' }); archive = false; await load(); await reports(); }
    catch (error) { toast(error.message); button.disabled = false; }
  };
  root.querySelector('[data-chat-form]').onsubmit = async event => {
    event.preventDefault(); const form = event.currentTarget, button = form.querySelector('button');
    const body = form.elements.body.value.trim(); if (!body) return form.elements.body.focus();
    button.disabled = true;
    try {
      await api('/api/admin/community/messages', { method: 'POST', body: { body } });
      form.reset(); searchForm.reset(); term = ''; archive = false;
      if (loading) { status.textContent = 'Message envoyé. Actualisez pour le retrouver.'; }
      else await load({ scroll: true });
      form.elements.body.focus();
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  };
  async function reports() {
    const target = document.querySelector('[data-chat-reports]'); if (!target) return;
    try {
      const { reports } = await api('/api/admin/community/reports');
      if (!target.isConnected) return;
      target.innerHTML = reports.map(report => `<article class="chat-moderation-row"><strong>${escape(report.author)}</strong><p>${escape(report.body)}</p><p class="small">${escape(report.reporter)} : ${escape(report.reason)}</p><div class="row"><button class="btn sm" data-review="${escape(report.id)}">Marquer examiné</button><button class="btn sm danger" data-remove="${escape(report.messageId)}">Supprimer le message</button></div></article>`).join('') || '<p class="small">Aucun signalement en attente.</p>';
      target.onclick = async event => {
        const button = event.target.closest('[data-review], [data-remove]'); if (!button) return;
        if (button.dataset.remove && !confirm('Supprimer le message signalé ?')) return;
        button.disabled = true;
        try {
          await api(button.dataset.review ? '/api/admin/community/reports/' + button.dataset.review + '/review' : '/api/admin/community/messages/' + button.dataset.remove, { method: button.dataset.review ? 'PATCH' : 'DELETE', body: button.dataset.review ? {} : undefined });
          await reportsReload();
        } catch (error) { toast(error.message); button.disabled = false; }
      };
    } catch (error) { target.textContent = error.message; }
  }
  async function reportsReload() { await reports(); archive = false; await load(); }
  await Promise.all([load({ scroll: true }), reports()]);
  const poll = async () => { if (!root.isConnected) return; if (!archive && !term && document.visibilityState !== 'hidden') await load(); if (root.isConnected) setTimeout(poll, 12_000); };
  if (root.isConnected) setTimeout(poll, 12_000);
}
