/* PM Hub front-end – plain JavaScript, no build step. Edit freely. */
'use strict';
(() => {
const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TYPES = {
  task: { label: 'Task', statuses: ['Not started', 'In progress', 'Blocked', 'Done'], closed: ['Done'] },
  milestone: { label: 'Milestone', statuses: ['Planned', 'At risk', 'Achieved', 'Missed'], closed: ['Achieved', 'Missed'] },
  risk: { label: 'Risk', statuses: ['Open', 'Mitigating', 'Closed'], closed: ['Closed'] },
  issue: { label: 'Issue', statuses: ['Open', 'In progress', 'Resolved'], closed: ['Resolved'] },
  action: { label: 'Action', statuses: ['Open', 'In progress', 'Done'], closed: ['Done'] },
  decision: { label: 'Decision', statuses: ['Proposed', 'Agreed', 'Rejected'], closed: ['Agreed', 'Rejected'] },
  dependency: { label: 'Dependency', statuses: ['Open', 'At risk', 'Met'], closed: ['Met'] }
};
const RAID = ['risk', 'issue', 'action', 'decision', 'dependency'];
const LEVELS = ['', 'Low', 'Medium', 'High'];
const S = { boot: null, me: null, progs: [], cur: null, users: [], raidType: 'all', planView: 'timeline', filters: {}, live: false, portfolio: [], mywork: [], openItem: null, reportSel: null };
const BUDGET_CATS = ['Labour', 'Vendor / agency', 'Technology', 'Licences', 'Travel', 'Training', 'Contingency', 'Other'];

// ---------- API ----------
async function api(method, url, body, raw) {
  const opt = { method, headers: { 'X-Requested-With': 'pmhub' }, credentials: 'same-origin' };
  if (body !== undefined) { if (raw) { opt.body = body; opt.headers['Content-Type'] = 'text/csv'; } else { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; } }
  const r = await fetch(url, opt);
  const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text();
  if (r.status === 401 && S.me) { S.me = null; render(); }
  if (!r.ok) { const e = new Error((data && data.error) || 'Request failed'); e.status = r.status; throw e; }
  return data;
}
function toast(msg, bad) { const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg; $('#toasts').append(t); setTimeout(() => t.remove(), 4200); }
const fail = e => toast(e.message || String(e), true);
// Editing is allowed when the account isn't a Viewer AND (outside a programme, or) the user has editor access to the open programme.
const canEdit = () => S.me && S.me.role !== 'viewer' && (!S.cur || S.cur.access !== 'viewer');
const canManageTeam = () => S.cur && S.cur.access && S.cur.access !== 'viewer';
const isAdmin = () => S.me && S.me.role === 'admin';
const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = d => d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtWhen = s => { if (!s) return ''; const d = new Date(s.replace(' ', 'T') + 'Z'); return d.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); };
const isClosed = i => TYPES[i.type].closed.includes(i.status);
const isOverdue = i => i.due_date && i.due_date < today() && !isClosed(i);
const ragPill = r => r ? `<span class="pill ${esc(r)}">${esc(r)}</span>` : '<span class="muted">—</span>';
const typePill = t => `<span class="pill t-${t}">${TYPES[t].label}</span>`;
const wsName = id => (S.cur?.workstreams.find(w => w.id === id) || {}).name || '';

// ---------- routing ----------
function route() { const h = location.hash.replace(/^#\/?/, '').split('/'); return { section: h[0] || 'home', id: h[1], tab: h[2] || 'overview' }; }
window.addEventListener('hashchange', () => { $('.side')?.classList.remove('open'); load(); });

async function start() {
  try { S.boot = await api('GET', '/api/bootstrap'); } catch (e) { $('#app').innerHTML = `<div class="boot">Cannot reach the server: ${esc(e.message)}</div>`; return; }
  S.me = S.boot.user; applyBrand(); if (S.me) { connectLive(); } load();
}
function applyBrand() { document.documentElement.style.setProperty('--accent', S.boot.accent || '#C8102E'); document.title = S.boot.appName || 'PM Hub'; }

async function load() {
  if (!S.me) return render();
  try {
    S.progs = await api('GET', '/api/programmes');
    const r = route();
    if (r.section === 'p' && r.id) S.cur = await api('GET', `/api/programmes/${r.id}`); else S.cur = null;
    if (r.section === 'admin') S.users = await api('GET', '/api/users');
    if (r.section === 'p' && r.tab === 'team' && S.cur) S.team = await api('GET', `/api/programmes/${r.id}/members`);
    if (r.section === 'home') S.portfolio = await api('GET', '/api/portfolio');
    if (r.section === 'my') S.mywork = await api('GET', '/api/my-work');
  } catch (e) { if (e.status === 404) { location.hash = '#/'; return; } fail(e); }
  render();
  if (S.openItem && S.cur) { const i = S.cur.items.find(x => x.id === S.openItem); S.openItem = null; if (i) { if (!S.users.length) S.users = await api('GET', '/api/users').catch(() => []); itemForm(i); } }
}

// ---------- live collaboration (Server-Sent Events) ----------
let es, reloadTimer;
function connectLive() {
  if (es) es.close();
  es = new EventSource('/api/events');
  es.onopen = () => { S.live = true; setLive(); };
  es.onerror = () => { S.live = false; setLive(); };
  es.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.kind === 'settings') { api('GET', '/api/bootstrap').then(b => { S.boot = b; applyBrand(); render(); }); return; }
    const relevant = m.kind === 'programmes' || m.kind === 'access' || (S.cur && m.programmeId === S.cur.programme.id);
    if (m.by && m.by !== S.me.name && relevant) toast(`Updated by ${m.by}`);
    clearTimeout(reloadTimer); reloadTimer = setTimeout(async () => {
      if (document.querySelector('.overlay')) { pendingReload = true; return; }
      await load();
    }, 300);
  };
}
let pendingReload = false;
function setLive() { const el = $('#live'); if (el) { el.className = 'live' + (S.live ? '' : ' off'); el.lastChild.textContent = S.live ? ' Live' : ' Reconnecting…'; } }

// ---------- render ----------
function render() {
  const app = $('#app');
  if (!S.boot) return;
  if (S.boot.needsSetup && !S.me) return renderSetup(app);
  if (!S.me) return renderLogin(app);
  const r = route();
  let main = '';
  if (r.section === 'p' && S.cur) main = renderProgramme(r.tab);
  else if (r.section === 'admin') main = r.id === 'settings' ? renderSettings() : renderUsers();
  else if (r.section === 'account') main = renderAccount();
  else if (r.section === 'my') main = renderMyWork();
  else main = renderHome();
  app.innerHTML = `<div class="shell">${renderSide(r)}<main class="main">${main}</main></div>`;
  if (S.me.mustChangePassword && r.section !== 'account') { location.hash = '#/account'; toast('Please set a new password.'); }
  afterRender(r);
}
function renderSide(r) {
  const active = S.progs.filter(p => !p.archived), archived = S.progs.filter(p => p.archived);
  const link = p => `<a href="#/p/${p.id}" class="${r.section === 'p' && String(p.id) === r.id ? 'on' : ''}"><span class="rag ${esc(p.rag)}"></span>${esc(p.name)}${p.access === 'viewer' ? ' <span title="View only" style="font-size:11px;opacity:.6">👁</span>' : ''}</a>`;
  return `<nav class="side">
    <div class="brand"><span class="dot"></span>${esc(S.boot.appName)}</div>
    <a href="#/" class="${r.section === 'home' ? 'on' : ''}">📊 Portfolio</a>
    <a href="#/my" class="${r.section === 'my' ? 'on' : ''}">✅ My work</a>
    <h6>Programmes</h6>${active.map(link).join('') || '<div class="muted" style="padding:4px 18px;color:#888">None yet</div>'}
    ${canEdit() ? '<a href="#" data-act="new-prog">＋ New programme</a>' : ''}
    ${archived.length ? `<h6>Archived</h6>${archived.map(link).join('')}` : ''}
    ${isAdmin() ? `<h6>Admin</h6><a href="#/admin/users" class="${r.section === 'admin' && r.id !== 'settings' ? 'on' : ''}">👥 Users</a><a href="#/admin/settings" class="${r.id === 'settings' ? 'on' : ''}">⚙️ Settings</a>` : ''}
    <div class="grow"></div>
    <div class="me"><b>${esc(S.me.name)}</b>${esc(S.me.role)} · <a href="#/account" style="display:inline;padding:0;border:0;color:#bbb">Account</a> · <a href="#" data-act="logout" style="display:inline;padding:0;border:0;color:#bbb">Sign out</a>
    <div style="margin-top:8px"><span id="live" class="live ${S.live ? '' : 'off'}"><i></i> ${S.live ? 'Live' : 'Connecting…'}</span> <span class="muted" style="font-size:11px">v${esc(S.boot.version)}</span></div></div>
  </nav>`;
}
const topbar = (title, sub, actions = '') => `<div class="top"><button class="btn menu-btn" data-act="menu">☰</button><div><h1>${title}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div><div class="actions">${actions}</div></div>`;

function renderHome() {
  const rows = S.progs.map(p => `<tr data-go="#/p/${p.id}"><td><span class="rag ${esc(p.rag)}"></span></td><td><b>${esc(p.name)}</b>${p.archived ? ' <span class="pill">Archived</span>' : ''}<div class="muted">${esc(p.description).slice(0, 140)}</div></td><td>${esc(p.manager) || '—'}</td><td>${fmtDate(p.start_date)} → ${fmtDate(p.end_date)}</td><td class="right">${p.ws_count}</td><td class="right">${p.item_count}</td></tr>`).join('');
  return topbar('Portfolio', 'Every programme in this workspace, at a glance', canEdit() ? '<button class="btn primary" data-act="new-prog">＋ New programme</button>' : '') +
    (S.portfolio.length ? window.PMInsights.portfolio(S.portfolio) + '<h3 style="margin:22px 0 10px">All programmes</h3>' : '') +
    (S.progs.length ? `<div class="tblwrap"><table class="tbl"><thead><tr><th></th><th>Programme</th><th>Manager</th><th>Timeline</th><th class="right">Workstreams</th><th class="right">Items</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : !canEdit() ? `<div class="card empty"><h3>No programmes shared with you yet</h3><p>Ask an admin or a programme editor to add you to a programme's team.</p></div>`
      : `<div class="card empty"><h3>Welcome to ${esc(S.boot.appName)}</h3><p>Create your first programme, then add workstreams, plans and RAID items – or import them from the upload template.</p>${canEdit() ? '<button class="btn primary" data-act="new-prog">＋ Create a programme</button>' : ''}</div>`);
}

function renderProgramme(tab) {
  const { programme: p } = S.cur;
  const tabs = [['overview', 'Overview'], ['insights', 'Insights'], ['workstreams', 'Workstreams'], ['plan', 'Plan & timeline'], ['board', 'Task board'], ['raid', 'RAID log'], ['financials', 'Financials'], ['reports', 'Status reports'], ['team', 'Team & access'], ['activity', 'Activity'], ['data', 'Import / export']];
  const actions = `<button class="btn" data-act="print">🖨 Status report</button>${canEdit() ? `<button class="btn" data-act="edit-prog">Edit programme</button><button class="btn primary" data-act="new-item">＋ Add item</button>` : ''}`;
  const sub = `<span class="pill ${esc(p.rag)}">${esc(p.rag)}</span> ${S.cur.access === 'viewer' ? '<span class="pill" title="You can read and comment">👁 View only</span> ' : ''}&nbsp;${esc(p.manager ? 'Manager: ' + p.manager : '')}${p.sponsor ? ' · Sponsor: ' + esc(p.sponsor) : ''} · ${fmtDate(p.start_date)} → ${fmtDate(p.end_date)}`;
  const body = { overview: viewOverview, insights: () => window.PMInsights.render(S.cur), workstreams: viewWorkstreams, plan: viewPlan, board: viewBoard, raid: viewRaid, financials: viewFinancials, reports: viewReports, team: viewTeam, activity: viewActivity, data: viewData }[tab] || viewOverview;
  return topbar(esc(p.name), sub, actions) + `<nav class="tabs">${tabs.map(([k, l]) => `<a href="#/p/${p.id}/${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</nav>` + body();
}

function wsStats(wsId) {
  const items = S.cur.items.filter(i => wsId === undefined || i.workstream_id === wsId);
  const tasks = items.filter(i => i.type === 'task');
  const prog = tasks.length ? Math.round(tasks.reduce((a, t) => a + (t.status === 'Done' ? 100 : (t.progress || 0)), 0) / tasks.length) : 0;
  return { items, tasks, prog, openRaid: items.filter(i => RAID.includes(i.type) && !isClosed(i)).length, overdue: items.filter(isOverdue).length };
}
function viewOverview() {
  const { items, workstreams, programme: p } = S.cur; const st = wsStats();
  const in30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const ms = items.filter(i => i.type === 'milestone' && !isClosed(i)).slice(0, 8);
  const risks = items.filter(i => (i.type === 'risk' || i.type === 'issue') && !isClosed(i)).sort((a, b) => sev(b) - sev(a)).slice(0, 6);
  const overdue = items.filter(isOverdue).slice(0, 8);
  const rc = c => workstreams.filter(w => w.rag === c).length;
  return `<div class="kpis">
    <div class="card kpi"><div class="v"><span class="rag ${esc(p.rag)}" style="width:18px;height:18px"></span> ${esc(p.rag)}</div><div class="l">Overall status</div></div>
    <div class="card kpi"><div class="v">${workstreams.length}</div><div class="l">Workstreams · <span style="color:var(--green)">${rc('Green')}G</span> <span style="color:var(--amber)">${rc('Amber')}A</span> <span style="color:var(--red)">${rc('Red')}R</span></div></div>
    <div class="card kpi"><div class="v">${st.prog}%</div><div class="l">Plan complete (${st.tasks.length} tasks)</div></div>
    <div class="card kpi"><div class="v">${items.filter(i => i.type === 'milestone' && !isClosed(i) && i.due_date && i.due_date <= in30).length}</div><div class="l">Milestones due in 30 days</div></div>
    <div class="card kpi"><div class="v" style="color:${st.overdue ? 'var(--red)' : 'inherit'}">${st.overdue}</div><div class="l">Overdue items</div></div>
    <div class="card kpi"><div class="v">${st.openRaid}</div><div class="l">Open RAID items</div></div>
  </div>
  ${window.PMInsights.strip(S.cur)}
  ${p.description ? `<div class="card mb"><h3>Programme summary</h3><div style="white-space:pre-wrap">${esc(p.description)}</div></div>` : ''}
  <div class="card mb"><h3>Workstream status</h3>${workstreams.length ? `<div class="wsgrid">${workstreams.map(wsCard).join('')}</div>` : emptyMsg('No workstreams yet.', 'new-ws', '＋ Add workstream')}</div>
  <div class="cols">
    <div class="card"><h3>Upcoming milestones</h3>${listItems(ms, 'No open milestones.')}</div>
    <div class="card"><h3>Top risks & issues</h3>${listItems(risks, 'No open risks or issues.')}</div>
  </div>
  <div class="cols">
    <div class="card"><h3>Overdue</h3>${listItems(overdue, 'Nothing overdue. 🎉')}</div>
    <div class="card"><h3>Recent activity</h3>${activityList(S.cur.activity.slice(0, 8))}</div>
  </div>`;
}
const slipDays = i => i.baseline_due && i.due_date ? Math.round((new Date(i.due_date) - new Date(i.baseline_due)) / 864e5) : null;
const slipTxt = i => { const d = slipDays(i); return d === null ? '<span class="muted">—</span>' : d === 0 ? '<span class="muted">On baseline</span>' : `<span class="slip ${d > 0 ? 'late' : 'early'}">${d > 0 ? '+' : ''}${d} days</span>`; };
const sev = i => ({ High: 3, Medium: 2, Low: 1 }[i.impact] || 0) * 3 + ({ High: 3, Medium: 2, Low: 1 }[i.likelihood] || 0) + ({ Red: 3, Amber: 2 }[i.rag] || 0);
const emptyMsg = (msg, act, label) => `<div class="empty">${msg}${canEdit() && act ? `<div style="margin-top:10px"><button class="btn" data-act="${act}">${label}</button></div>` : ''}</div>`;
function listItems(list, empty) {
  if (!list.length) return `<div class="muted">${empty}</div>`;
  return `<ul class="list">${list.map(i => `<li data-item="${i.id}" style="cursor:pointer">${i.rag ? `<span class="rag ${esc(i.rag)}"></span>` : ''}${typePill(i.type)}<span>${esc(i.title)}<div class="muted" style="font-size:12px">${esc(wsName(i.workstream_id))}${i.owner ? ' · ' + esc(i.owner) : ''}</div></span><span class="when ${isOverdue(i) ? 'overdue' : ''}">${fmtDate(i.due_date)}</span></li>`).join('')}</ul>`;
}
function activityList(list) {
  if (!list.length) return '<div class="muted">No activity yet.</div>';
  return `<ul class="list">${list.map(a => `<li><span>${esc(a.summary)}</span><span class="when">${fmtWhen(a.created_at)}</span></li>`).join('')}</ul>`;
}
function wsCard(w) {
  const s = wsStats(w.id);
  return `<div class="card ws ${esc(w.rag)}"><div style="display:flex;gap:8px;align-items:center"><h3 style="margin:0">${esc(w.name)}</h3><span style="margin-left:auto">${ragPill(w.rag)}</span></div>
    <div class="meta">${w.lead ? 'Lead: ' + esc(w.lead) : 'No lead set'}</div>
    ${w.description ? `<div class="muted" style="font-size:13px;margin-bottom:10px">${esc(w.description)}</div>` : ''}
    <div class="bar"><i style="width:${s.prog}%"></i></div>
    <div class="muted" style="font-size:12px;margin-top:6px">${s.prog}% of ${s.tasks.length} tasks · ${s.openRaid} open RAID · <span class="${s.overdue ? 'overdue' : ''}">${s.overdue} overdue</span></div>
    ${canEdit() ? `<div style="margin-top:12px;display:flex;gap:6px" class="no-print"><button class="btn sm" data-act="edit-ws" data-id="${w.id}">Edit</button><button class="btn sm" data-act="new-item" data-ws="${w.id}">＋ Item</button></div>` : ''}</div>`;
}
function viewWorkstreams() {
  const ws = S.cur.workstreams;
  return `<div class="top" style="margin-bottom:12px"><div class="muted">Each workstream carries its own RAG status, lead and items.</div><div class="actions">${canEdit() ? '<button class="btn primary" data-act="new-ws">＋ Add workstream</button>' : ''}</div></div>` +
    (ws.length ? `<div class="wsgrid">${ws.map(wsCard).join('')}</div>` : `<div class="card">${emptyMsg('No workstreams yet.', 'new-ws', '＋ Add workstream')}</div>`);
}

// ---------- filters ----------
function filterBar(types) {
  const f = S.filters; const owners = [...new Set(S.cur.items.map(i => i.owner).filter(Boolean))].sort();
  const statuses = [...new Set(types.flatMap(t => TYPES[t].statuses))];
  return `<div class="filters no-print">
    <input type="search" placeholder="Search…" data-filter="q" value="${esc(f.q || '')}">
    <select data-filter="ws"><option value="">All workstreams</option>${S.cur.workstreams.map(w => `<option value="${w.id}" ${String(f.ws) === String(w.id) ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}<option value="none" ${f.ws === 'none' ? 'selected' : ''}>Unassigned</option></select>
    <select data-filter="owner"><option value="">All owners</option>${owners.map(o => `<option ${f.owner === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>
    <select data-filter="status"><option value="">Any status</option><option value="open" ${f.status === 'open' ? 'selected' : ''}>Open only</option><option value="overdue" ${f.status === 'overdue' ? 'selected' : ''}>Overdue</option>${statuses.map(s => `<option ${f.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
    ${Object.values(f).some(Boolean) ? '<button class="btn ghost" data-act="clear-filters">Clear</button>' : ''}
  </div>`;
}
function applyFilters(list) {
  const f = S.filters; const q = (f.q || '').toLowerCase();
  return list.filter(i => (!q || (i.title + ' ' + i.description + ' ' + i.owner + ' ' + i.notes).toLowerCase().includes(q))
    && (!f.ws || (f.ws === 'none' ? !i.workstream_id : String(i.workstream_id) === String(f.ws)))
    && (!f.owner || i.owner === f.owner)
    && (!f.status || (f.status === 'open' ? !isClosed(i) : f.status === 'overdue' ? isOverdue(i) : i.status === f.status)));
}
function itemTable(list, cols) {
  if (!list.length) return `<div class="card">${emptyMsg('Nothing matches.', 'new-item', '＋ Add item')}</div>`;
  const C = {
    type: ['Type', i => typePill(i.type)], title: ['Title', i => `<b>${esc(i.title)}</b>${i.comment_count ? ` <span class="muted">💬 ${i.comment_count}</span>` : ''}${i.description ? `<div class="muted" style="font-size:12px">${esc(i.description).slice(0, 120)}</div>` : ''}`],
    ws: ['Workstream', i => esc(wsName(i.workstream_id)) || '<span class="muted">—</span>'], owner: ['Owner', i => esc(i.owner) || '—'],
    status: ['Status', i => `<span class="pill">${esc(i.status)}</span>`], rag: ['RAG', i => ragPill(i.rag)], prio: ['Priority', i => esc(i.priority)],
    start: ['Start', i => fmtDate(i.start_date)], due: ['Due', i => `<span class="${isOverdue(i) ? 'overdue' : ''}">${fmtDate(i.due_date)}</span>`],
    progress: ['Progress', i => i.type === 'task' ? `<div class="bar" style="width:80px"><i style="width:${i.status === 'Done' ? 100 : i.progress}%"></i></div>` : ''],
    base: ['Baseline due', i => fmtDate(i.baseline_due)], var: ['Variance', i => slipTxt(i)],
    il: ['Impact / Likelihood', i => [i.impact, i.likelihood].filter(Boolean).map(esc).join(' / ') || '—'], notes: ['Mitigation / notes', i => `<span class="muted">${esc(i.notes).slice(0, 120)}</span>`]
  };
  return `<div class="tblwrap"><table class="tbl"><thead><tr>${cols.map(c => `<th>${C[c][0]}</th>`).join('')}</tr></thead><tbody>${list.map(i => `<tr data-item="${i.id}">${cols.map(c => `<td>${C[c][1](i)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

// ---------- plan / timeline ----------
function viewPlan() {
  const list = applyFilters(S.cur.items.filter(i => i.type === 'task' || i.type === 'milestone'));
  const p = S.cur.programme;
  const base = `<span class="muted small" style="margin-left:auto">${p.baseline_at ? 'Baseline set ' + fmtWhen(p.baseline_at) : 'No baseline yet'}</span>${canEdit() ? `<button class="btn sm" data-act="baseline" data-v="set">${p.baseline_at ? 'Re-baseline' : 'Set baseline'}</button>${p.baseline_at ? '<button class="btn sm" data-act="baseline" data-v="missing">Baseline new items</button><button class="btn sm ghost" data-act="baseline" data-v="clear">Clear</button>' : ''}` : ''}`;
  const toggle = `<div class="chips no-print" style="align-items:center"><span class="chip ${S.planView === 'timeline' ? 'on' : ''}" data-act="plan-view" data-v="timeline">Timeline</span><span class="chip ${S.planView === 'table' ? 'on' : ''}" data-act="plan-view" data-v="table">Table</span>${base}</div>`;
  return toggle + filterBar(['task', 'milestone']) + (S.planView === 'table' ? itemTable(list, ['type', 'title', 'ws', 'owner', 'status', 'rag', 'start', 'due', ...(p.baseline_at ? ['base', 'var'] : []), 'progress']) : gantt(list));
}
function gantt(list) {
  const dated = list.filter(i => i.start_date || i.due_date);
  if (!dated.length) return `<div class="card">${emptyMsg('Add start / due dates to tasks and milestones to see the timeline.', 'new-item', '＋ Add item')}</div>`;
  const ds = dated.flatMap(i => [i.start_date, i.due_date, i.baseline_start, i.baseline_due]).filter(Boolean).sort();
  const min = new Date(ds[0] + 'T00:00:00'), max = new Date(ds[ds.length - 1] + 'T00:00:00');
  const start = new Date(min.getFullYear(), min.getMonth(), 1), end = new Date(max.getFullYear(), max.getMonth() + 1, 1);
  const span = end - start; const pct = d => ((new Date(d + 'T00:00:00') - start) / span) * 100;
  const months = []; for (let d = new Date(start); d < end; d.setMonth(d.getMonth() + 1)) months.push(new Date(d));
  const head = `<div class="g-row head"><div class="g-label">Item</div><div class="g-track"><div class="g-months">${months.map(m => `<div style="width:${(new Date(m.getFullYear(), m.getMonth() + 1, 1) - m) / span * 100}%">${m.toLocaleDateString(undefined, { month: 'short', year: '2-digit' })}</div>`).join('')}</div></div></div>`;
  const t = today(); const todayLine = t >= ds[0] && new Date(t) < end ? `<div class="g-today" style="left:${pct(t)}%"></div>` : '';
  const groups = [...S.cur.workstreams.map(w => [w.id, w.name]), [null, 'Unassigned']];
  let rows = '';
  for (const [id, name] of groups) {
    const g = dated.filter(i => (i.workstream_id || null) === id); if (!g.length) continue;
    rows += `<div class="g-row group"><div class="g-label">${esc(name)}</div><div class="g-track">${todayLine}</div></div>`;
    for (const i of g) {
      let mark;
      if (i.type === 'milestone' || !i.start_date || !i.due_date) mark = `<div class="g-ms ${isClosed(i) ? 'done' : ''}" style="left:${pct(i.due_date || i.start_date)}%" data-item="${i.id}" title="${esc(i.title)} – ${fmtDate(i.due_date || i.start_date)}"></div>`;
      else { const l = pct(i.start_date), w = Math.max(0.6, pct(i.due_date) - l + 100 / (span / 864e5)); mark = `<div class="g-bar" style="left:${l}%;width:${w}%" data-item="${i.id}" title="${esc(i.title)} – ${fmtDate(i.start_date)} to ${fmtDate(i.due_date)} (${i.status})"><i style="width:${i.status === 'Done' ? 100 : i.progress}%"></i></div>`; }
      let ghost = '';
      if (i.baseline_due && (i.type === 'milestone' || !i.baseline_start)) ghost = `<div class="g-base-ms" style="left:${pct(i.baseline_due)}%" title="Baseline ${fmtDate(i.baseline_due)}"></div>`;
      else if (i.baseline_start && i.baseline_due) ghost = `<div class="g-base" style="left:${pct(i.baseline_start)}%;width:${Math.max(0.6, pct(i.baseline_due) - pct(i.baseline_start))}%" title="Baseline ${fmtDate(i.baseline_start)} – ${fmtDate(i.baseline_due)}"></div>`;
      const sd = slipDays(i);
      rows += `<div class="g-row"><div class="g-label" data-item="${i.id}">${i.type === 'milestone' ? '◆ ' : ''}${esc(i.title)} <span class="muted" style="font-size:12px">${esc(i.owner)}</span>${sd ? ` <span class="slip ${sd > 0 ? 'late' : 'early'}" style="font-size:12px">${sd > 0 ? '+' : ''}${sd}d</span>` : ''}</div><div class="g-track">${todayLine}${ghost}${mark}</div></div>`;
    }
  }
  return `<div class="gantt">${head}${rows}</div><div class="muted" style="margin-top:8px;font-size:12px">Bars = tasks (fill = progress) · ◆ = milestones · blue line = today · thin dark line / outline ◆ = baseline · +Nd = days slipped against baseline. Click any item to edit.</div>`;
}

// ---------- board ----------
function viewBoard() {
  const list = applyFilters(S.cur.items.filter(i => i.type === 'task'));
  return filterBar(['task']) + `<div class="board">${TYPES.task.statuses.map(s => `<div class="col" data-status="${esc(s)}"><h4>${esc(s)} · ${list.filter(i => i.status === s).length}</h4>
    ${list.filter(i => i.status === s).map(i => `<div class="tcard" draggable="${canEdit()}" data-item="${i.id}"><div class="t">${esc(i.title)}</div><div class="m">${i.rag ? `<span class="rag ${esc(i.rag)}"></span>` : ''}${esc(wsName(i.workstream_id))}${i.owner ? ' · ' + esc(i.owner) : ''}<span class="${isOverdue(i) ? 'overdue' : ''}" style="margin-left:auto">${i.due_date ? fmtDate(i.due_date) : ''}</span></div>${i.progress && s !== 'Done' ? `<div class="bar" style="margin-top:8px;height:5px"><i style="width:${i.progress}%"></i></div>` : ''}</div>`).join('')}
  </div>`).join('')}</div>${canEdit() ? '<div class="muted" style="margin-top:8px;font-size:12px">Drag cards between columns to change status.</div>' : ''}`;
}

// ---------- RAID ----------
function viewRaid() {
  const t = S.raidType; const types = t === 'all' ? RAID : [t];
  const list = applyFilters(S.cur.items.filter(i => types.includes(i.type))).sort((a, b) => sev(b) - sev(a));
  const count = k => S.cur.items.filter(i => i.type === k && !isClosed(i)).length;
  return `<div class="chips no-print"><span class="chip ${t === 'all' ? 'on' : ''}" data-act="raid" data-v="all">All</span>${RAID.map(k => `<span class="chip ${t === k ? 'on' : ''}" data-act="raid" data-v="${k}">${TYPES[k].label}s · ${count(k)} open</span>`).join('')}</div>` +
    filterBar(types) + itemTable(list, ['type', 'title', 'ws', 'owner', 'status', 'rag', 'il', 'due', 'notes']);
}
function viewActivity() { return `<div class="card">${activityList(S.cur.activity)}</div>`; }
function viewData() {
  return `<div class="cols">
   <div class="card"><h3>1 · Download the upload template</h3><p class="muted">A spreadsheet-friendly CSV with every column and worked examples. Fill it in with Excel, Google Sheets or any editor, then save as <b>CSV UTF-8</b>.</p><a class="btn" href="/api/template.csv">⬇ Download template</a></div>
   <div class="card"><h3>2 · Upload your file</h3>${canEdit() ? `<p class="muted">Rows are <b>added</b> to this programme. Workstreams named in the file are created automatically. Rows starting with # are ignored.</p>
     <input type="file" id="importFile" accept=".csv,text/csv" class="mb"><button class="btn primary" data-act="import">⬆ Import into this programme</button><div id="importResult" style="margin-top:12px"></div>` : '<p class="muted">Your role is read-only.</p>'}</div>
   <div class="card"><h3>3 · Export</h3><p class="muted">Download everything in this programme in the same format as the template – handy for backups, reporting or moving data between servers.</p><a class="btn" href="/api/programmes/${S.cur.programme.id}/export.csv">⬇ Export CSV</a></div>
  </div>`;
}

// ---------- financials ----------
const money = v => window.PMInsights.fmtMoney(Number(v) || 0, S.cur?.programme.currency);
function finTotals(lines) { return lines.reduce((a, b) => ({ budget: a.budget + b.budget, forecast: a.forecast + b.forecast, actual: a.actual + b.actual }), { budget: 0, forecast: 0, actual: 0 }); }
function viewFinancials() {
  const { budget: lines, programme: p } = S.cur; const t = finTotals(lines);
  const add = canEdit() ? '<button class="btn primary" data-act="new-budget">＋ Add budget line</button>' : '';
  const head = `<div class="top" style="margin-bottom:12px"><div class="muted">Budget, forecast at completion and actual spend, by workstream and category. Currency: <b>${esc(p.currency || 'GBP')}</b> (change it in Edit programme).</div><div class="actions"><a class="btn" href="/api/programmes/${p.id}/budget.csv">⬇ Export CSV</a>${add}</div></div>`;
  if (!lines.length) return head + `<div class="card">${emptyMsg('No budget lines yet. Add one line per cost item (for example "Agency fees – Q1" under Vendor / agency).', 'new-budget', '＋ Add budget line')}</div>`;
  const variance = t.budget - t.forecast; const spent = t.budget ? Math.round(t.actual / t.budget * 100) : 0;
  const s0 = p.start_date ? new Date(p.start_date) : null, e0 = p.end_date ? new Date(p.end_date) : null;
  const elapsed = s0 && e0 && e0 > s0 ? Math.max(0, Math.min(100, Math.round((Date.now() - s0) / (e0 - s0) * 100))) : null;
  const k = (v, l, s, c) => `<div class="ikpi" style="--k:var(--${c})"><div class="ikpi__n" style="font-size:clamp(22px,2.2vw,32px)">${v}</div><div class="ikpi__l">${l}</div><div class="ikpi__s">${s}</div></div>`;
  const kp = `<div class="ikpis mb">${k(money(t.budget), 'Budget', `${lines.length} lines`, 'X')}${k(money(t.forecast), 'Forecast at completion', t.budget ? `${Math.round(t.forecast / t.budget * 100)}% of budget` : '', t.forecast > t.budget ? 'R' : 'G')}
    ${k(money(t.actual), 'Actual to date', `${spent}% of budget spent`, 'B')}${k((variance >= 0 ? '' : '−') + money(Math.abs(variance)), variance >= 0 ? 'Under budget (forecast)' : 'Over budget (forecast)', 'budget minus forecast', variance >= 0 ? 'G' : 'R')}
    ${elapsed !== null ? k(`${spent}% / ${elapsed}%`, 'Spent vs time elapsed', spent > elapsed + 10 ? 'spending ahead of time' : spent < elapsed - 25 ? 'spending well behind time' : 'spend in line with time', spent > elapsed + 10 ? 'A' : 'G') : ''}</div>`;
  const groups = [...S.cur.workstreams.map(w => [w.id, w.name]), [null, 'Programme-level / unassigned']].map(([id, name]) => ({ name, ...finTotals(lines.filter(l => (l.workstream_id || null) === id)), n: lines.filter(l => (l.workstream_id || null) === id).length })).filter(g => g.n);
  const max = Math.max(1, ...groups.map(g => Math.max(g.budget, g.forecast, g.actual)));
  const bars = `<div class="fin-bars">${groups.map(g => `<div class="fin-r"><div><b>${esc(g.name)}</b></div><div class="fin-t" title="Budget ${money(g.budget)} · Forecast ${money(g.forecast)} · Actual ${money(g.actual)}"><div class="fin-b" style="width:${g.budget / max * 100}%"></div><div class="fin-a" style="width:${g.actual / max * 100}%"></div><div class="fin-f ${g.forecast > g.budget ? 'over' : ''}" style="left:calc(${g.forecast / max * 100}% - 1px)"></div></div><div class="small right">${money(g.actual)} / ${money(g.budget)}<div class="${g.forecast > g.budget ? 'overdue' : 'muted'}">fcst ${money(g.forecast)}</div></div></div>`).join('')}</div>
    <div class="stacklegend"><span><i class="pdot" style="background:#D9D9DC"></i>Budget</span><span><i class="pdot pdot--B"></i>Actual</span><span><i class="pdot pdot--G"></i>Forecast (red if over budget)</span></div>`;
  const cats = BUDGET_CATS.concat([...new Set(lines.map(l => l.category))].filter(c => !BUDGET_CATS.includes(c))).map(c => ({ c, v: lines.filter(l => l.category === c).reduce((a, b) => a + b.forecast, 0) })).filter(x => x.v > 0);
  const tot = cats.reduce((a, b) => a + b.v, 0) || 1, R = 50, C = 2 * Math.PI * R; let off = 0;
  const pal = ['#11329B', '#F40000', '#FF7400', '#00A74A', '#7B1FA2', '#00897B', '#6B6B6E', '#B9B9BD'];
  const donut = `<div class="donut"><svg width="150" height="150" viewBox="0 0 130 130" role="img" aria-label="Forecast by category"><circle r="${R}" cx="65" cy="65" stroke="#EEE"/>${cats.map((x, i) => { const L = x.v / tot * C; const el = `<circle r="${R}" cx="65" cy="65" stroke="${pal[i % pal.length]}" stroke-dasharray="${L} ${C - L}" stroke-dashoffset="${-off}" transform="rotate(-90 65 65)"><title>${esc(x.c)}: ${money(x.v)}</title></circle>`; off += L; return el; }).join('')}<text x="65" y="70" text-anchor="middle" style="font-size:13px;font-weight:700">${money(tot)}</text></svg>
    <div>${cats.map((x, i) => `<div class="small" style="margin:4px 0"><i class="pdot" style="background:${pal[i % pal.length]}"></i>${esc(x.c)} · <b>${money(x.v)}</b> (${Math.round(x.v / tot * 100)}%)</div>`).join('')}</div></div>`;
  const rows = lines.map(l => { const v = l.budget - l.forecast; return `<tr data-act="edit-budget" data-id="${l.id}"><td>${esc(wsName(l.workstream_id)) || '<span class="muted">Programme</span>'}</td><td>${esc(l.category)}</td><td><b>${esc(l.description)}</b>${l.notes ? `<div class="muted small">${esc(l.notes).slice(0, 100)}</div>` : ''}</td><td>${esc(l.owner) || '—'}</td><td class="right">${money(l.budget)}</td><td class="right">${money(l.forecast)}</td><td class="right">${money(l.actual)}</td><td class="right ${v < 0 ? 'overdue' : ''}">${v < 0 ? '−' : ''}${money(Math.abs(v))}</td></tr>`; }).join('');
  return head + kp + `<div class="cols"><div class="card"><h3>By workstream</h3>${bars}</div><div class="card"><h3>Forecast by category</h3>${donut}</div></div>
    <div class="tblwrap"><table class="tbl"><thead><tr><th>Workstream</th><th>Category</th><th>Description</th><th>Owner</th><th class="right">Budget</th><th class="right">Forecast</th><th class="right">Actual</th><th class="right">Variance</th></tr></thead><tbody>${rows}
    <tr style="font-weight:700;background:#FAFAF8"><td colspan="4">Total</td><td class="right">${money(t.budget)}</td><td class="right">${money(t.forecast)}</td><td class="right">${money(t.actual)}</td><td class="right ${variance < 0 ? 'overdue' : ''}">${variance < 0 ? '−' : ''}${money(Math.abs(variance))}</td></tr></tbody></table></div>`;
}
function budgetForm(b = {}) {
  modal(b.id ? 'Edit budget line' : 'Add budget line', `<form data-form="budget" id="mform"><input type="hidden" name="id" value="${b.id || ''}"><input type="hidden" name="version" value="${b.version || ''}">
    <div class="grid2"><div class="field"><label>Workstream</label><select name="workstream_id" ${ro()}><option value="">— Programme-level —</option>${S.cur.workstreams.map(w => `<option value="${w.id}" ${w.id === b.workstream_id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Category</label><select name="category" ${ro()}>${opt(BUDGET_CATS.includes(b.category) || !b.category ? BUDGET_CATS : [b.category, ...BUDGET_CATS], b.category || 'Other')}</select></div></div>
    <div class="grid2"><div class="field"><label>Description *</label><input name="description" value="${esc(b.description)}" required ${ro()}></div><div class="field"><label>Owner</label><input name="owner" value="${esc(b.owner)}" ${ro()}></div></div>
    <div class="grid3"><div class="field"><label>Budget (${esc(S.cur.programme.currency || 'GBP')})</label><input name="budget" type="number" step="0.01" value="${b.budget ?? ''}" ${ro()}></div><div class="field"><label>Forecast at completion</label><input name="forecast" type="number" step="0.01" value="${b.forecast ?? ''}" ${ro()}></div><div class="field"><label>Actual to date</label><input name="actual" type="number" step="0.01" value="${b.actual ?? ''}" ${ro()}></div></div>
    <div class="field"><label>Notes</label><textarea name="notes" ${ro()}>${esc(b.notes)}</textarea></div></form>`,
    `${b.id && canEdit() ? `<button class="btn danger left" data-act="del-budget" data-id="${b.id}">Delete</button>` : ''}<button class="btn" data-act="close">${canEdit() ? 'Cancel' : 'Close'}</button>${canEdit() ? '<button class="btn primary" form="mform">Save</button>' : ''}`);
}

// ---------- status reports ----------
function snapshot() {
  const cur = S.cur; const M = window.PMInsights.model(cur); const F = window.PMInsights.forecast(cur, M); const t = finTotals(cur.budget);
  return { complete: M.plan.length ? Math.round(M.done / M.plan.length * 100) : 0, overdue: M.plan.filter(i => !i._closed && i._dd !== null && i._dd < 0).length,
    openRaid: cur.items.filter(i => RAID.includes(i.type) && !isClosed(i)).length, health: M.prog.idx, planRag: { G: 'Green', A: 'Amber', R: 'Red', X: '' }[M.prog.rag],
    forecastFinish: F && F.fdate ? F.fdate.toISOString().slice(0, 10) : null, slipped: cur.items.filter(i => slipDays(i) > 0).length,
    budget: t.budget, forecastSpend: t.forecast, actual: t.actual };
}
function draftReport() {
  const cur = S.cur; const t = today(); const ago = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10); const ahead = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  const wsn = i => wsName(i.workstream_id) ? ` (${wsName(i.workstream_id)})` : '';
  const done = cur.items.filter(i => isClosed(i) && i.closed_at && i.closed_at.slice(0, 10) >= ago && i.type !== 'decision');
  const decided = cur.items.filter(i => i.type === 'decision' && isClosed(i) && i.closed_at && i.closed_at.slice(0, 10) >= ago);
  const next = cur.items.filter(i => !isClosed(i) && i.due_date && i.due_date >= t && i.due_date <= ahead && (i.type === 'task' || i.type === 'milestone' || i.type === 'action'));
  const esc2 = cur.items.filter(i => !isClosed(i) && ((i.type === 'risk' || i.type === 'issue') && (i.rag === 'Red' || i.impact === 'High') || i.status === 'Blocked' || (i.type === 'milestone' && isOverdue(i))));
  const m = snapshot();
  return { period_end: t, rag: cur.programme.rag || 'Green',
    summary: `${m.complete}% of plan items complete; ${m.overdue} past due; ${m.openRaid} open RAID items.${m.forecastFinish ? ` Forecast finish ${fmtDate(m.forecastFinish)}${cur.programme.end_date ? ` against an end date of ${fmtDate(cur.programme.end_date)}` : ''}.` : ''}${m.budget ? ` Forecast spend ${money(m.forecastSpend)} against a budget of ${money(m.budget)}.` : ''}`,
    achievements: done.map(i => `• ${i.title}${wsn(i)}`).concat(decided.map(i => `• Decision: ${i.title} – ${i.status}`)).join('\n'),
    next_steps: next.map(i => `• ${i.title}${wsn(i)} – due ${fmtDate(i.due_date)}${i.owner ? ', ' + i.owner : ''}`).join('\n'),
    escalations: esc2.map(i => `• ${TYPES[i.type].label}: ${i.title}${i.owner ? ' – ' + i.owner : ''}${i.notes ? ' – ' + i.notes : ''}`).join('\n'), metrics: m };
}
const metricsOf = r => { try { return JSON.parse(r.metrics || '{}'); } catch { return {}; } };
function viewReports() {
  const reps = S.cur.reports; const add = canEdit() ? '<button class="btn primary" data-act="new-report">＋ New status report</button>' : '';
  const head = `<div class="top" style="margin-bottom:12px"><div class="muted">A dated record of status, achievements, next steps and escalations. New reports start from a draft built from the plan, RAID log and financials – edit before publishing.</div><div class="actions">${add}</div></div>`;
  if (!reps.length) return head + `<div class="card">${emptyMsg('No status reports yet.', 'new-report', '＋ Create the first report')}</div>`;
  if (!reps.some(r => r.id === S.reportSel)) S.reportSel = reps[0].id;
  const chron = reps.slice().reverse(); const col = r => ({ Green: 'var(--G)', Amber: 'var(--A)', Red: 'var(--R)', Complete: 'var(--B)' }[r] || 'var(--X)');
  const trend = `<div class="card mb"><h3>Status trend</h3><div class="rtrend">${chron.map(r => { const m = metricsOf(r); const h = 16 + (m.health ?? 50) * 0.7; return `<div class="rt ${r.id === S.reportSel ? 'on' : ''}" data-act="view-report" data-id="${r.id}" title="${esc(r.period_end)} · ${esc(r.rag)} · health ${m.health ?? '–'} · ${m.complete ?? '–'}% complete"><span>${m.complete ?? '–'}%</span><b style="height:${h}px;background:${col(r.rag)}"></b>${fmtDate(r.period_end).replace(/ \d{4}$/, '')}</div>`; }).join('')}</div>
    <p class="src">Bar colour = reported RAG · height = health score at the time · label = % of plan complete. Click a bar to open that report.</p></div>`;
  const r = reps.find(x => x.id === S.reportSel); const i = reps.indexOf(r); const prev = reps[i + 1]; const m = metricsOf(r), pm = prev ? metricsOf(prev) : {};
  const delta = (k, good) => { if (pm[k] == null || m[k] == null) return ''; const d = Math.round((m[k] - pm[k]) * 10) / 10; if (!d) return '<em class="muted">no change</em>'; const better = good === 'up' ? d > 0 : d < 0; return `<em style="color:${better ? 'var(--G)' : 'var(--R)'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}</em>`; };
  const met = [['complete', '% complete', 'up', v => v + '%'], ['overdue', 'Past due', 'down'], ['openRaid', 'Open RAID', 'down'], ['health', 'Health score', 'up'], ['slipped', 'Slipped vs baseline', 'down']]
    .filter(([k]) => m[k] != null).map(([k, l, g, f]) => `<div><b>${f ? f(m[k]) : m[k]}</b><span>${l}</span> ${delta(k, g)}</div>`).join('') + (m.budget ? `<div><b>${money(m.forecastSpend)}</b><span>Forecast vs ${money(m.budget)} budget</span></div>` : '');
  const sec = (t, v) => v ? `<h4>${t}</h4><div class="txt">${esc(v)}</div>` : '';
  const doc = `<div class="rdoc" id="rdoc"><div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap"><div><div class="eyebrow">Status report · ${esc(S.cur.programme.name)}</div><h2>Week ending ${fmtDate(r.period_end)}</h2><div class="muted small">Published by ${esc(r.created_by_name || 'former user')} · ${fmtWhen(r.created_at)}${m.planRag && m.planRag !== r.rag ? ` · plan-derived status was ${esc(m.planRag)}` : ''}</div></div>
    <div style="margin-left:auto;display:flex;gap:6px" class="no-print"><button class="btn sm" data-act="print-report">🖨 Print</button>${canEdit() ? `<button class="btn sm" data-act="edit-report" data-id="${r.id}">Edit</button><button class="btn sm danger" data-act="del-report" data-id="${r.id}">Delete</button>` : ''}</div></div>
    <div style="margin-top:12px">${ragPill(r.rag)}</div><div class="rmet">${met}</div>
    ${sec('Summary', r.summary)}${sec('Achievements this period', r.achievements)}${sec('Next steps', r.next_steps)}${sec('Escalations & decisions needed', r.escalations)}</div>`;
  const list = `<div class="card"><h3>All reports</h3><ul class="list">${reps.map(x => `<li data-act="view-report" data-id="${x.id}" style="cursor:pointer;${x.id === S.reportSel ? 'font-weight:700' : ''}"><span class="rag ${esc(x.rag)}"></span><span>${fmtDate(x.period_end)}</span><span class="when">${esc(x.created_by_name || '')}</span></li>`).join('')}</ul></div>`;
  return head + trend + `<div style="display:grid;grid-template-columns:minmax(0,1fr) 260px;gap:16px" class="rgrid">${doc}${list}</div>`;
}
function reportForm(r) {
  const isNew = !r.id;
  modal(isNew ? 'New status report' : 'Edit status report', `<form data-form="report" id="mform"><input type="hidden" name="id" value="${r.id || ''}"><input type="hidden" name="version" value="${r.version || ''}">
    <textarea name="metrics" class="hide">${esc(typeof r.metrics === 'string' ? r.metrics : JSON.stringify(r.metrics || {}))}</textarea>
    ${isNew ? '<div class="card mb" style="background:#E8F0FE;border-color:#cdd9f5;padding:10px 12px;font-size:13px">Drafted from the plan: items closed in the last 14 days, items due in the next 14 days, and severe risks, issues, blocked tasks and late milestones. Edit anything before publishing.</div>' : ''}
    <div class="grid3"><div class="field"><label>Reporting date</label><input type="date" name="period_end" value="${esc(r.period_end)}" required></div><div class="field"><label>Overall RAG</label><select name="rag">${opt(['Green', 'Amber', 'Red', 'Complete'], r.rag || 'Green')}</select></div></div>
    <div class="field"><label>Summary</label><textarea name="summary" style="min-height:70px">${esc(r.summary)}</textarea></div>
    <div class="field"><label>Achievements this period</label><textarea name="achievements" style="min-height:110px">${esc(r.achievements)}</textarea></div>
    <div class="field"><label>Next steps</label><textarea name="next_steps" style="min-height:110px">${esc(r.next_steps)}</textarea></div>
    <div class="field"><label>Escalations & decisions needed</label><textarea name="escalations" style="min-height:90px">${esc(r.escalations)}</textarea></div></form>`,
    `<button class="btn" data-act="close">Cancel</button><button class="btn primary" form="mform">${isNew ? 'Publish report' : 'Save'}</button>`, true);
}

// ---------- my work ----------
function renderMyWork() {
  const list = S.mywork; const t = today(); const wk = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10); const mo = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const open = list.filter(i => !isClosed(i));
  const groups = [['Past due', open.filter(i => i.due_date && i.due_date < t), 'R'], ['Due in the next 7 days', open.filter(i => i.due_date && i.due_date >= t && i.due_date <= wk), 'A'],
    ['Due in 8–30 days', open.filter(i => i.due_date && i.due_date > wk && i.due_date <= mo), 'G'], ['Later', open.filter(i => i.due_date && i.due_date > mo), 'B'], ['No due date', open.filter(i => !i.due_date), 'X'],
    ['Completed in the last 14 days', list.filter(isClosed), 'X']];
  const k = (v, l, c) => `<div class="ikpi" style="--k:var(--${c})"><div class="ikpi__n">${v}</div><div class="ikpi__l">${l}</div></div>`;
  const row = i => `<li data-act="open-mw" data-p="${i.programme_id}" data-id="${i.id}" style="cursor:pointer">${i.rag ? `<span class="rag ${esc(i.rag)}"></span>` : ''}${typePill(i.type)}<span>${esc(i.title)}<div class="muted small">${esc(i.programme_name)}${i.workstream_name ? ' · ' + esc(i.workstream_name) : ''} · ${esc(i.status)}</div></span><span class="when ${isOverdue(i) ? 'overdue' : ''}">${fmtDate(i.due_date)}</span></li>`;
  return topbar('My work', `Everything owned by <b>${esc(S.me.name)}</b> across all active programmes`) +
    `<div class="ikpis mb">${k(open.length, 'Open items', 'X')}${k(groups[0][1].length, 'Past due', groups[0][1].length ? 'R' : 'G')}${k(groups[1][1].length, 'Due this week', 'A')}${k(open.filter(i => RAID.includes(i.type)).length, 'RAID items I own', 'B')}${k(groups[5][1].length, 'Done in 14 days', 'G')}</div>` +
    (list.length ? `<div class="cols mw">${groups.filter(g => g[1].length).map(([l, g, c]) => `<div class="card"><h3><i class="pdot pdot--${c}"></i>${l}<span class="count">${g.length}</span></h3><ul class="list">${g.map(row).join('')}</ul></div>`).join('')}</div>`
      : `<div class="card empty"><h3>Nothing assigned to you</h3><p>Items appear here when their <b>Owner</b> matches your name (${esc(S.me.name)}) or email exactly.</p></div>`);
}

// ---------- team & access ----------
function viewTeam() {
  const T = S.team || { members: [], candidates: [], admins: [] }; const manage = canManageTeam();
  const accSel = m => manage && m.user_id !== S.me.id ? `<select data-act="member-role" data-uid="${m.user_id}" style="width:auto">${opt(['editor', 'viewer'], m.role)}</select>` : `<span class="pill">${esc(m.role)}</span>`;
  const eff = m => m.global_role === 'viewer' && m.role === 'editor' ? '<div class="muted small">Viewer account – can only view</div>' : '';
  const rows = T.members.map(m => `<tr><td><b>${esc(m.name)}</b>${m.user_id === S.me.id ? ' <span class="muted">(you)</span>' : ''}${m.active ? '' : ' <span class="pill">Disabled</span>'}</td><td>${esc(m.email || '')}</td><td>${esc(m.global_role)}</td><td>${accSel(m)}${eff(m)}</td><td class="right">${manage && m.user_id !== S.me.id ? `<button class="btn sm ghost danger" data-act="member-remove" data-uid="${m.user_id}" data-name="${esc(m.name)}">Remove</button>` : ''}</td></tr>`).join('');
  const add = manage ? (T.candidates.length ? `<div class="card mb"><h3>Add people to this programme</h3><form data-form="member" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
      <div style="flex:1;min-width:220px"><label>Person</label><select name="user_id" required><option value="">Choose…</option>${T.candidates.map(c => `<option value="${c.id}">${esc(c.name)} · ${esc(c.email)}${c.role === 'viewer' ? ' (Viewer account)' : ''}</option>`).join('')}</select></div>
      <div><label>Access</label><select name="role" style="width:auto"><option value="editor">Editor – can change everything in this programme</option><option value="viewer">Viewer – can read and comment</option></select></div>
      <button class="btn primary">＋ Add</button></form><p class="muted small" style="margin:8px 0 0">Only people who already have an account appear here. ${isAdmin() ? 'Create accounts under Admin → Users.' : 'Ask an admin to create accounts for new people.'}</p></div>`
    : `<div class="card mb muted">Everyone with an account already has access to this programme.${isAdmin() ? ' Create more accounts under Admin → Users.' : ''}</div>`) : '';
  return `<div class="card mb" style="background:#F4F6FB;border-color:#dfe4f2"><b>Who can see this programme?</b> Only the people listed here, plus admins. <b>Editors</b> can change everything in the programme, including this list. <b>Viewers</b> can read and comment. People who aren't on the list can't see the programme anywhere: not in Portfolio, My work, search or live updates.</div>
    ${add}<div class="tblwrap mb"><table class="tbl"><thead><tr><th>Name</th><th>Email</th><th>Account role</th><th>Access to this programme</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="muted">No team members yet – only admins can see this programme.</td></tr>'}</tbody></table></div>
    <div class="card"><h3>Admins (always have full access)</h3><div class="muted">${T.admins.map(a => esc(a.name)).join(' · ') || '—'}</div></div>`;
}

// ---------- admin ----------
function renderUsers() {
  return topbar('Users', 'Invite colleagues and set what they can do', '<button class="btn primary" data-act="new-user">＋ Add user</button>') +
  `<div class="card mb muted"><b>Admin</b> – everything incl. users & settings · <b>Editor</b> – create and edit programmes, plans and RAID · <b>Viewer</b> – read and comment only</div>
  <div class="tblwrap"><table class="tbl"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last sign-in</th></tr></thead><tbody>${S.users.map(u => `<tr data-act="edit-user" data-id="${u.id}"><td><b>${esc(u.name)}</b></td><td>${esc(u.email)}</td><td>${esc(u.role)}</td><td>${u.active ? '<span class="pill Green">Active</span>' : '<span class="pill">Disabled</span>'}</td><td>${u.last_login_at ? fmtWhen(u.last_login_at) : '<span class="muted">Never</span>'}</td></tr>`).join('')}</tbody></table></div>`;
}
function renderSettings() {
  return topbar('Settings', 'Branding for this installation') + `<div class="card" style="max-width:520px"><form data-form="settings">
    <div class="field"><label>App name</label><input name="appName" value="${esc(S.boot.appName)}" maxlength="60"></div>
    <div class="field"><label>Accent colour</label><input name="accent" type="color" value="${esc(S.boot.accent)}" style="height:42px;padding:4px"></div>
    <button class="btn primary">Save settings</button></form></div>`;
}
function renderAccount() {
  return topbar('My account', `${esc(S.me.name)} · ${esc(S.me.email)} · ${esc(S.me.role)}`) + `<div class="card" style="max-width:520px"><h3>Change password</h3>${S.me.mustChangePassword ? '<div class="err">An admin set a temporary password for you – please choose your own.</div>' : ''}<form data-form="password">
    <div class="field"><label>Current password</label><input name="current" type="password" required autocomplete="current-password"></div>
    <div class="field"><label>New password (min 10 characters)</label><input name="password" type="password" minlength="10" required autocomplete="new-password"></div>
    <button class="btn primary">Update password</button></form></div>`;
}

// ---------- auth screens ----------
function renderLogin(app) {
  app.innerHTML = `<div class="auth"><div class="card"><h1>${esc(S.boot.appName)}</h1><p>Sign in to continue</p><div id="authErr"></div><form data-form="login">
    <div class="field"><label>Email</label><input name="email" type="email" required autocomplete="username" autofocus></div>
    <div class="field"><label>Password</label><input name="password" type="password" required autocomplete="current-password"></div>
    <button class="btn primary" style="width:100%;justify-content:center">Sign in</button></form><p class="muted" style="margin:16px 0 0;font-size:12px">Forgotten your password? Ask an admin to reset it.</p></div></div>`;
}
function renderSetup(app) {
  app.innerHTML = `<div class="auth"><div class="card"><h1>Welcome 👋</h1><p>First-time setup – create the administrator account for this installation.</p><div id="authErr"></div><form data-form="setup">
    <div class="field"><label>Workspace / app name</label><input name="appName" value="PM Hub" maxlength="60"></div>
    <div class="field"><label>Your name</label><input name="name" required></div>
    <div class="field"><label>Email</label><input name="email" type="email" required autocomplete="username"></div>
    <div class="field"><label>Password (min 10 characters)</label><input name="password" type="password" minlength="10" required autocomplete="new-password"></div>
    <button class="btn primary" style="width:100%;justify-content:center">Create admin & start</button></form></div></div>`;
}

// ---------- modals ----------
function modal(title, inner, footer, wide) {
  $('#modal-root').innerHTML = `<div class="overlay"><div class="modal" ${wide ? 'style="width:min(860px,100%)"' : ''}><header><h2>${title}</h2><button class="btn ghost x" data-act="close">✕</button></header><div class="body"><div id="modalErr"></div>${inner}</div>${footer ? `<footer>${footer}</footer>` : ''}</div></div>`;
  const f = $('#modal-root input:not([type=hidden]), #modal-root textarea'); if (f) f.focus();
}
function closeModal() { $('#modal-root').innerHTML = ''; if (pendingReload) { pendingReload = false; load(); } }
const opt = (vals, cur) => vals.map(v => `<option value="${esc(v)}" ${String(v) === String(cur ?? '') ? 'selected' : ''}>${esc(v || '—')}</option>`).join('');
const ro = () => canEdit() ? '' : 'disabled';

function progForm(p = {}) {
  modal(p.id ? 'Edit programme' : 'New programme', `<form data-form="prog" id="mform">
    <input type="hidden" name="id" value="${p.id || ''}"><input type="hidden" name="version" value="${p.version || ''}">
    <div class="field"><label>Name *</label><input name="name" value="${esc(p.name)}" required maxlength="200"></div>
    <div class="field"><label>Summary / objectives</label><textarea name="description">${esc(p.description)}</textarea></div>
    <div class="grid2"><div class="field"><label>Programme manager</label><input name="manager" value="${esc(p.manager)}"></div><div class="field"><label>Sponsor</label><input name="sponsor" value="${esc(p.sponsor)}"></div></div>
    <div class="grid3"><div class="field"><label>Start</label><input type="date" name="start_date" value="${esc(p.start_date)}"></div><div class="field"><label>End</label><input type="date" name="end_date" value="${esc(p.end_date)}"></div><div class="field"><label>Overall RAG</label><select name="rag">${opt(['Green', 'Amber', 'Red', 'Complete'], p.rag || 'Green')}</select></div></div>
    <div class="grid3"><div class="field"><label>Budget currency</label><input name="currency" value="${esc(p.currency || 'GBP')}" maxlength="3" placeholder="GBP" style="text-transform:uppercase"></div></div>
    ${p.id ? `<label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" name="archived" style="width:auto" ${p.archived ? 'checked' : ''}> Archived</label>` : ''}
  </form>`, `${p.id && isAdmin() ? '<button class="btn danger left" data-act="del-prog">Delete programme</button>' : ''}<button class="btn" data-act="close">Cancel</button><button class="btn primary" form="mform">Save</button>`);
}
function wsForm(w = {}) {
  modal(w.id ? 'Edit workstream' : 'New workstream', `<form data-form="ws" id="mform"><input type="hidden" name="id" value="${w.id || ''}"><input type="hidden" name="version" value="${w.version || ''}">
    <div class="field"><label>Name *</label><input name="name" value="${esc(w.name)}" required></div>
    <div class="grid2"><div class="field"><label>Lead</label><input name="lead" value="${esc(w.lead)}"></div><div class="field"><label>RAG</label><select name="rag">${opt(['Green', 'Amber', 'Red', 'Complete'], w.rag || 'Green')}</select></div></div>
    <div class="field"><label>Scope / status commentary</label><textarea name="description">${esc(w.description)}</textarea></div></form>`,
    `${w.id ? '<button class="btn danger left" data-act="del-ws" data-id="' + w.id + '">Delete</button>' : ''}<button class="btn" data-act="close">Cancel</button><button class="btn primary" form="mform">Save</button>`);
}
function itemForm(i = {}) {
  const type = i.type || 'task'; const T = TYPES[type]; const isNew = !i.id;
  const owners = [...new Set(S.cur.items.map(x => x.owner).concat(S.cur.workstreams.map(w => w.lead)).concat(S.users.map(u => u.name)).filter(Boolean))].sort();
  modal(isNew ? 'Add item' : `${T.label}: ${esc(i.title)}`, `<form data-form="item" id="mform"><input type="hidden" name="id" value="${i.id || ''}"><input type="hidden" name="version" value="${i.version || ''}">
    <div class="grid3"><div class="field"><label>Type</label><select name="type" data-act="type-change" ${ro()}>${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${k === type ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>
    <div class="field" style="grid-column:span 2"><label>Workstream</label><select name="workstream_id" ${ro()}><option value="">— Unassigned —</option>${S.cur.workstreams.map(w => `<option value="${w.id}" ${w.id === i.workstream_id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></div></div>
    <div class="field"><label>Title *</label><input name="title" value="${esc(i.title)}" required maxlength="300" ${ro()}></div>
    <div class="field"><label>Description</label><textarea name="description" ${ro()}>${esc(i.description)}</textarea></div>
    <div class="grid3"><div class="field"><label>Owner</label><input name="owner" value="${esc(i.owner)}" list="owners" ${ro()}><datalist id="owners">${owners.map(o => `<option value="${esc(o)}">`).join('')}</datalist></div>
      <div class="field"><label>Status</label><select name="status" ${ro()}>${opt(T.statuses, i.status || T.statuses[0])}</select></div>
      <div class="field"><label>RAG</label><select name="rag" ${ro()}>${opt(['', 'Green', 'Amber', 'Red'], i.rag)}</select></div></div>
    <div class="grid3"><div class="field ${type === 'milestone' ? 'hide' : ''}"><label>Start date</label><input type="date" name="start_date" value="${esc(i.start_date)}" ${ro()}></div>
      <div class="field"><label>${type === 'milestone' ? 'Target date' : 'Due date'}</label><input type="date" name="due_date" value="${esc(i.due_date)}" ${ro()}></div>
      <div class="field"><label>Priority</label><select name="priority" ${ro()}>${opt(['Low', 'Medium', 'High', 'Critical'], i.priority || 'Medium')}</select></div></div>
    ${type === 'task' ? `<div class="field"><label>Progress: <span id="pv">${i.progress || 0}</span>%</label><input type="range" name="progress" min="0" max="100" step="5" value="${i.progress || 0}" data-act="progress" ${ro()}></div>` : ''}
    ${RAID.includes(type) ? `<div class="grid2"><div class="field"><label>Impact</label><select name="impact" ${ro()}>${opt(LEVELS, i.impact)}</select></div><div class="field"><label>Likelihood</label><select name="likelihood" ${ro()}>${opt(LEVELS, i.likelihood)}</select></div></div>` : ''}
    ${type === 'dependency' ? `<div class="field"><label>Depends on workstream (who delivers it)</label><select name="depends_on_ws_id" ${ro()}><option value="">— None / external —</option>${S.cur.workstreams.map(w => `<option value="${w.id}" ${w.id === i.depends_on_ws_id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></div>` : ''}
    <div class="field"><label>${type === 'risk' || type === 'issue' ? 'Mitigation / resolution plan' : 'Notes'}</label><textarea name="notes" ${ro()}>${esc(i.notes)}</textarea></div>
  </form>
  ${!isNew && i.baseline_due ? `<div class="muted" style="font-size:12px;margin-bottom:6px">Baseline: ${i.baseline_start ? fmtDate(i.baseline_start) + ' → ' : ''}${fmtDate(i.baseline_due)} · variance ${slipTxt(i)}</div>` : ''}
  ${isNew ? '' : `<div class="muted" style="font-size:12px">Last updated ${fmtWhen(i.updated_at)}${i.updated_by_name ? ' by ' + esc(i.updated_by_name) : ''}</div>
  <div class="comments"><h3 style="margin:0 0 10px;font-size:14px">Comments</h3><div id="clist" class="muted">Loading…</div>
   <form data-form="comment" data-id="${i.id}" style="display:flex;gap:8px;margin-top:8px"><input name="body" placeholder="Add a comment… (everyone sees it live)" required><button class="btn">Post</button></form></div>`}`,
  `${!isNew && canEdit() ? `<button class="btn danger left" data-act="del-item" data-id="${i.id}">Delete</button>` : ''}<button class="btn" data-act="close">${canEdit() ? 'Cancel' : 'Close'}</button>${canEdit() ? '<button class="btn primary" form="mform">Save</button>' : ''}`, true);
  if (!isNew) loadComments(i.id);
}
async function loadComments(id) {
  try {
    const list = await api('GET', `/api/items/${id}/comments`); const el = $('#clist'); if (!el) return;
    el.className = ''; el.innerHTML = list.length ? list.map(c => `<div class="comment"><small><b>${esc(c.user_name || 'Former user')}</b> · ${fmtWhen(c.created_at)}</small><div style="white-space:pre-wrap">${esc(c.body)}</div></div>`).join('') : '<div class="muted">No comments yet.</div>';
  } catch (e) { fail(e); }
}
async function userForm(u = {}) {
  let acc = [];
  try { acc = u.id ? await api('GET', `/api/users/${u.id}/access`) : (await api('GET', '/api/programmes')).map(p => ({ id: p.id, name: p.name, archived: p.archived, role: null })); } catch (e) { fail(e); }
  const accHtml = `<div class="field" id="accbox" ${u.role === 'admin' ? 'style="display:none"' : ''}><label>Programme access</label>${acc.length ? `<div class="tblwrap"><table class="tbl"><tbody>${acc.map(p => `<tr><td>${esc(p.name)}${p.archived ? ' <span class="pill">Archived</span>' : ''}</td><td style="width:160px"><select name="acc_${p.id}">${['', 'viewer', 'editor'].map(r => `<option value="${r}" ${(p.role || '') === r ? 'selected' : ''}>${r ? r[0].toUpperCase() + r.slice(1) : 'No access'}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">No programmes yet.</div>'}
    <div class="muted small" style="margin-top:6px">A Viewer account is view-only everywhere, even where it's listed as Editor. Admins always see every programme.</div></div>`;
  modal(u.id ? `Edit ${esc(u.name)}` : 'Add user', `<form data-form="user" id="mform"><input type="hidden" name="id" value="${u.id || ''}">
    <div class="grid2"><div class="field"><label>Name *</label><input name="name" value="${esc(u.name)}" required></div><div class="field"><label>Email *</label><input name="email" type="email" value="${esc(u.email)}" ${u.id ? 'disabled' : 'required'}></div></div>
    <div class="grid2"><div class="field"><label>Account role</label><select name="role" data-act="role-change">${opt(['editor', 'viewer', 'admin'], u.role || 'editor')}</select></div>
    ${u.id ? `<div class="field"><label>Status</label><select name="active"><option value="1" ${u.active ? 'selected' : ''}>Active</option><option value="0" ${!u.active ? 'selected' : ''}>Disabled</option></select></div>` : ''}</div>
    <div class="field"><label>${u.id ? 'Reset password (leave blank to keep)' : 'Temporary password *'} – min 10 characters; they will be asked to change it</label><input name="password" type="text" minlength="10" ${u.id ? '' : 'required'} autocomplete="off"></div>${accHtml}</form>`,
    `<button class="btn" data-act="close">Cancel</button><button class="btn primary" form="mform">Save</button>`);
}

// ---------- events ----------
document.addEventListener('click', async e => {
  const go = e.target.closest('[data-go]'); if (go) { location.hash = go.dataset.go; return; }
  const a = e.target.closest('[data-act]');
  const it = e.target.closest('[data-item]');
  if (!a && it && !e.target.closest('.overlay')) { const i = S.cur.items.find(x => x.id === Number(it.dataset.item)); if (i) { if (!S.users.length) S.users = await api('GET', '/api/users').catch(() => []); itemForm(i); } return; }
  if (!a) { if (e.target.classList.contains('overlay')) closeModal(); return; }
  const act = a.dataset.act; if (a.tagName === 'A') e.preventDefault();
  try {
    switch (act) {
      case 'menu': $('.side').classList.toggle('open'); break;
      case 'close': closeModal(); break;
      case 'logout': await api('POST', '/api/auth/logout'); S.me = null; es && es.close(); location.hash = '#/'; render(); break;
      case 'new-prog': progForm(); break;
      case 'edit-prog': progForm(S.cur.programme); break;
      case 'del-prog': if (confirm(`Delete "${S.cur.programme.name}" and everything in it? This cannot be undone. Tip: export a CSV first.`)) { await api('DELETE', `/api/programmes/${S.cur.programme.id}`); closeModal(); location.hash = '#/'; toast('Programme deleted'); } break;
      case 'new-ws': wsForm(); break;
      case 'edit-ws': wsForm(S.cur.workstreams.find(w => w.id === Number(a.dataset.id))); break;
      case 'del-ws': if (confirm('Delete this workstream? Its items are kept but become unassigned.')) { await api('DELETE', `/api/workstreams/${a.dataset.id}`); closeModal(); await load(); } break;
      case 'new-item': { if (!S.users.length) S.users = await api('GET', '/api/users').catch(() => []); const r = route(); const typ = r.tab === 'raid' ? (S.raidType === 'all' ? 'risk' : S.raidType) : 'task'; itemForm({ type: typ, workstream_id: a.dataset.ws ? Number(a.dataset.ws) : null }); break; }
      case 'del-item': if (confirm('Delete this item and its comments?')) { await api('DELETE', `/api/items/${a.dataset.id}`); closeModal(); await load(); } break;
      case 'raid': S.raidType = a.dataset.v; S.filters.status = ''; render(); break;
      case 'plan-view': S.planView = a.dataset.v; render(); break;
      case 'clear-filters': S.filters = {}; render(); break;
      case 'print': location.hash = `#/p/${S.cur.programme.id}/overview`; setTimeout(() => window.print(), 300); break;
      case 'baseline': {
        const m = a.dataset.v; const msg = { set: 'Freeze the current start and due dates of every task and milestone as the baseline? Any earlier baseline is replaced.', missing: 'Add items that have no baseline yet (keeps existing baseline dates)?', clear: 'Remove the baseline from every item?' }[m];
        if (!confirm(msg)) break; const r = await api('POST', `/api/programmes/${S.cur.programme.id}/baseline`, { mode: m }); await load(); toast(m === 'clear' ? 'Baseline cleared' : `Baseline saved for ${r.items} items`); break;
      }
      case 'new-budget': budgetForm(); break;
      case 'edit-budget': budgetForm(S.cur.budget.find(b => b.id === Number(a.dataset.id))); break;
      case 'del-budget': if (confirm('Delete this budget line?')) { await api('DELETE', `/api/budget/${a.dataset.id}`); closeModal(); await load(); } break;
      case 'new-report': reportForm(draftReport()); break;
      case 'edit-report': reportForm(S.cur.reports.find(r => r.id === Number(a.dataset.id))); break;
      case 'del-report': if (confirm('Delete this status report?')) { await api('DELETE', `/api/reports/${a.dataset.id}`); S.reportSel = null; await load(); } break;
      case 'view-report': S.reportSel = Number(a.dataset.id); render(); break;
      case 'print-report': document.body.classList.add('print-report'); setTimeout(() => { window.print(); document.body.classList.remove('print-report'); }, 100); break;
      case 'open-mw': S.openItem = Number(a.dataset.id); location.hash = `#/p/${a.dataset.p}/plan`; break;
      case 'member-remove': if (confirm(`Remove ${a.dataset.name}'s access to this programme?`)) { await api('DELETE', `/api/programmes/${S.cur.programme.id}/members/${a.dataset.uid}`); await load(); toast('Access removed'); } break;
      case 'new-user': userForm(); break;
      case 'edit-user': userForm(S.users.find(u => u.id === Number(a.dataset.id))); break;
      case 'import': {
        const f = $('#importFile').files[0]; if (!f) return toast('Choose a CSV file first.', true);
        const res = await api('POST', `/api/programmes/${S.cur.programme.id}/import`, await f.text(), true);
        const parts = Object.entries(res.imported).map(([k, v]) => `${v} ${k}${v > 1 ? 's' : ''}`).join(', ') || 'nothing';
        await load();
        $('#importResult').innerHTML = `<div class="card" style="background:#E6F4EA;border-color:#cde8d4">Imported ${esc(parts)}.</div>${res.errors.length ? `<div class="err" style="margin-top:8px"><b>${res.errors.length} row(s) skipped:</b><br>${res.errors.slice(0, 30).map(esc).join('<br>')}</div>` : ''}`;
        break;
      }
    }
  } catch (err) { showErr(err); }
});
document.addEventListener('change', e => {
  const f = e.target.dataset.filter; if (f) { S.filters[f] = e.target.value; render(); return; }
  if (e.target.dataset.act === 'member-role') { api('PUT', `/api/programmes/${S.cur.programme.id}/members/${e.target.dataset.uid}`, { role: e.target.value }).then(r => { toast(r.note || 'Access updated'); load(); }).catch(err => { fail(err); load(); }); return; }
  if (e.target.dataset.act === 'role-change') { const b = $('#accbox'); if (b) b.style.display = e.target.value === 'admin' ? 'none' : ''; return; }
  if (e.target.dataset.act === 'type-change') { const form = $('#mform'); const data = Object.fromEntries(new FormData(form)); const cur = data.id ? S.cur.items.find(x => x.id === Number(data.id)) : {}; itemForm({ ...cur, ...data, workstream_id: data.workstream_id ? Number(data.workstream_id) : null, depends_on_ws_id: data.depends_on_ws_id ? Number(data.depends_on_ws_id) : (cur.depends_on_ws_id || null), id: cur.id, version: cur.version, status: '' }); }
});
let searchTimer;
document.addEventListener('input', e => {
  if (e.target.dataset.act === 'progress') $('#pv').textContent = e.target.value;
  if (e.target.dataset.filter === 'q') { clearTimeout(searchTimer); searchTimer = setTimeout(() => { S.filters.q = e.target.value; render(); const s = $('[data-filter=q]'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }, 250); }
});
function showErr(err) { const box = $('#modalErr') || $('#authErr'); if (box) box.innerHTML = `<div class="err">${esc(err.message)}</div>`; else fail(err); }

document.addEventListener('submit', async e => {
  const form = e.target; const kind = form.dataset.form; if (!kind) return; e.preventDefault();
  const d = Object.fromEntries(new FormData(form)); const btn = form.querySelector('button.primary') || document.querySelector(`button[form="${form.id}"]`); if (btn) btn.disabled = true;
  try {
    switch (kind) {
      case 'login': { const r = await api('POST', '/api/auth/login', d); S.me = r.user; S.boot = await api('GET', '/api/bootstrap'); connectLive(); await load(); break; }
      case 'setup': await api('POST', '/api/setup', d); S.boot = await api('GET', '/api/bootstrap'); S.me = S.boot.user; applyBrand(); connectLive(); await load(); break;
      case 'prog': {
        const body = { ...d, archived: !!d.archived }; delete body.id; if (!d.version) delete body.version;
        if (d.id) { await api('PATCH', `/api/programmes/${d.id}`, body); closeModal(); await load(); toast('Programme saved'); }
        else { const r = await api('POST', '/api/programmes', body); closeModal(); location.hash = `#/p/${r.id}`; toast('Programme created'); }
        break;
      }
      case 'ws': { const body = { ...d }; delete body.id; if (!d.version) delete body.version; if (d.id) await api('PATCH', `/api/workstreams/${d.id}`, body); else await api('POST', `/api/programmes/${S.cur.programme.id}/workstreams`, body); closeModal(); await load(); toast('Workstream saved'); break; }
      case 'item': { const body = { ...d }; delete body.id; if (!d.version) delete body.version; if (d.id) await api('PATCH', `/api/items/${d.id}`, body); else await api('POST', `/api/programmes/${S.cur.programme.id}/items`, body); closeModal(); await load(); toast('Saved'); break; }
      case 'comment': await api('POST', `/api/items/${form.dataset.id}/comments`, d); form.reset(); await loadComments(form.dataset.id); break;
      case 'user': {
        const access = {}; for (const k of Object.keys(d)) if (k.startsWith('acc_')) { access[k.slice(4)] = d[k]; delete d[k]; }
        const body = { ...d, active: d.active === undefined ? undefined : d.active === '1' }; if (!body.password) delete body.password;
        let id = d.id; if (d.id) await api('PATCH', `/api/users/${d.id}`, body); else id = (await api('POST', '/api/users', body)).id;
        if (d.role !== 'admin' && id && Object.keys(access).length) await api('PUT', `/api/users/${id}/access`, { access });
        closeModal(); await load(); toast('User saved'); break;
      }
      case 'member': { if (!d.user_id) throw new Error('Choose a person.'); const r = await api('PUT', `/api/programmes/${S.cur.programme.id}/members/${d.user_id}`, { role: d.role }); await load(); toast(r.note || 'Added to the team'); break; }
      case 'budget': { const body = { ...d }; delete body.id; if (!d.version) delete body.version; if (d.id) await api('PATCH', `/api/budget/${d.id}`, body); else await api('POST', `/api/programmes/${S.cur.programme.id}/budget`, body); closeModal(); await load(); toast('Budget line saved'); break; }
      case 'report': { const body = { ...d }; delete body.id; if (!d.version) delete body.version; if (d.id) { await api('PATCH', `/api/reports/${d.id}`, body); S.reportSel = Number(d.id); } else { const r = await api('POST', `/api/programmes/${S.cur.programme.id}/reports`, body); S.reportSel = r.id; } closeModal(); await load(); toast('Status report saved'); break; }
      case 'settings': await api('PATCH', '/api/settings', d); S.boot = await api('GET', '/api/bootstrap'); applyBrand(); render(); toast('Settings saved'); break;
      case 'password': await api('POST', '/api/me/password', d); S.me.mustChangePassword = false; form.reset(); toast('Password updated'); location.hash = '#/'; break;
    }
  } catch (err) { showErr(err); if (err.status === 409) toast('Conflict: reload to see the latest version.', true); }
  finally { if (btn) btn.disabled = false; }
});

// drag & drop on the board
document.addEventListener('dragstart', e => { const c = e.target.closest('.tcard'); if (c) e.dataTransfer.setData('text/plain', c.dataset.item); });
document.addEventListener('dragover', e => { const col = e.target.closest('.col'); if (col && canEdit()) { e.preventDefault(); col.classList.add('drop'); } });
document.addEventListener('dragleave', e => { const col = e.target.closest('.col'); if (col) col.classList.remove('drop'); });
document.addEventListener('drop', async e => {
  const col = e.target.closest('.col'); if (!col) return; e.preventDefault(); col.classList.remove('drop');
  const i = S.cur.items.find(x => x.id === Number(e.dataTransfer.getData('text/plain'))); if (!i || i.status === col.dataset.status) return;
  try { await api('PATCH', `/api/items/${i.id}`, { status: col.dataset.status, version: i.version, ...(col.dataset.status === 'Done' ? { progress: 100 } : {}) }); await load(); } catch (err) { fail(err); load(); }
});
function afterRender(r) { if ((r.section === 'p' && r.tab === 'insights' && S.cur) || r.section === 'home') window.PMInsights.bind($('#app'), S.cur, render); }

start();
})();
