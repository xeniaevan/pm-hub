/* PM Hub – visual insights (pure SVG/CSS, no libraries).
 * Inspired by the "Leadership Pulse" layout: countdown, fused status bar, RAG rings,
 * health matrix, pace-vs-pressure bubbles, radar profile, completion path, workload heatmap,
 * dependency web and risk heat-map. Everything is derived from the programme's own items.
 * Exposes window.PMInsights. Edit freely. */
'use strict';
(() => {
const DAY = 864e5;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CLOSED = { task: ['Done'], milestone: ['Achieved', 'Missed'], risk: ['Closed'], issue: ['Resolved'], action: ['Done'], decision: ['Agreed', 'Rejected'], dependency: ['Met'] };
const SIGLAB = { G: 'On track', A: 'Due within 7 days', R: 'Past due or blocked', X: 'No planned date' };
const RAGW = { G: 'Green', A: 'Amber', R: 'Red', X: 'No data' };
const HI = p => p === 'High' || p === 'Critical';
const pd = s => s ? new Date(s + 'T00:00:00') : null;
const fd = d => d ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const fds = d => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const pct = (a, b) => b ? Math.round(a / b * 100) : null;
const sigCol = v => v === null ? 'X' : v >= 80 ? 'G' : v >= 60 ? 'A' : 'R';
const ragKey = r => ({ Green: 'G', Amber: 'A', Red: 'R', Complete: 'G' }[r] || 'X');
let sel = null; // selected workstream id in the health view

// ---------------- model ----------------
function model(cur) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const T = +today;
  const plan = cur.items.filter(i => i.type !== 'decision').map(i => {
    const due = pd(i.due_date), start = pd(i.start_date), closed = (CLOSED[i.type] || []).includes(i.status);
    let sig;
    if (closed) sig = 'G';
    else if (i.status === 'Blocked' || (due && +due < T)) sig = 'R';
    else if (!due) sig = 'X';
    else if (+due - T <= 7 * DAY) sig = 'A';
    else sig = 'G';
    const upd = i.updated_at ? new Date(i.updated_at.replace(' ', 'T') + 'Z') : null;
    return { ...i, _due: due, _start: start, _closed: closed, _sig: sig, _dd: due ? Math.round((+due - T) / DAY) : null, _upd: upd };
  });
  const tot = { G: 0, A: 0, R: 0, X: 0 }; plan.forEach(i => tot[i._sig]++);
  const p = cur.programme;
  const end = pd(p.end_date) || plan.filter(i => i._due).reduce((m, i) => (!m || i._due > m ? i._due : m), null);
  const W = cur.workstreams.map(w => wsModel(w, plan.filter(i => i.workstream_id === w.id), T));
  const un = plan.filter(i => !i.workstream_id);
  if (un.length) W.push(wsModel({ id: 0, name: 'Unassigned', lead: '', rag: '' }, un, T));
  const prog = wsModel({ id: -1, name: 'Programme' }, plan, T);
  return { today, T, plan, tot, end, W, prog, done: plan.filter(i => i._closed).length };
}
function wsModel(w, items, T) {
  const c = { G: 0, A: 0, R: 0, X: 0 }; items.forEach(i => c[i._sig]++);
  const dated = items.filter(i => i._due);
  const redDated = dated.filter(i => i._sig === 'R').length;
  let rag = 'G';
  if (!items.length) rag = 'X';
  else if (items.some(i => HI(i.priority) && i._sig === 'R') || (dated.length && redDated / dated.length >= 0.25)) rag = 'R';
  else if (c.R || c.A) rag = 'A';
  const hi = dated.filter(i => HI(i.priority));
  const gates = items.filter(i => i.type === 'milestone' && !i._closed && i._due && (+i._due - T) <= 120 * DAY);
  const open = items.filter(i => !i._closed);
  const sc = {
    sched: pct(dated.filter(i => i._sig !== 'R').length, dated.length),
    hi: pct(hi.filter(i => i._sig !== 'R').length, hi.length),
    dated: pct(dated.length, items.length),
    gates: pct(gates.filter(i => i._sig !== 'R' && i.status !== 'At risk').length, gates.length),
    fresh: pct(open.filter(i => i._upd && T - +i._upd <= 14 * DAY).length, open.length)
  };
  const vals = Object.values(sc).filter(v => v !== null);
  const tasks = items.filter(i => i.type === 'task');
  const nextMs = items.filter(i => i.type === 'milestone' && !i._closed && i._due).sort((a, b) => a._due - b._due)[0];
  return { w, items, c, rag, own: ragKey(w.rag), sc, idx: vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null,
    due30: open.filter(i => i._due && (+i._due - T) <= 30 * DAY).length, od: items.filter(i => !i._closed && i._dd !== null && i._dd < 0).length,
    hiLate: items.filter(i => HI(i.priority) && i._sig === 'R').length, gatesN: gates.length, nextMs,
    prog: tasks.length ? Math.round(tasks.reduce((a, t) => a + (t.status === 'Done' ? 100 : (t.progress || 0)), 0) / tasks.length) : null };
}

// ---------------- small building blocks ----------------
function ring(c, n, size = 96) {
  const r = 40, C = 2 * Math.PI * r; let off = 0, out = '';
  if (n) ['R', 'A', 'G', 'X'].forEach(k => { const len = c[k] / n * C; if (!len) return; const L = Math.max(len - 2, 0.6); out += `<circle class="seg" r="${r}" cx="48" cy="48" stroke="var(--${k})" stroke-dasharray="${L.toFixed(2)} ${(C - L).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 48 48)"/>`; off += len; });
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 96 96" role="img" aria-label="${c.R} red, ${c.A} amber, ${c.G} green, ${c.X} undated"><circle r="40" cx="48" cy="48" stroke="var(--g200)"/>${out}<text x="48" y="56" text-anchor="middle">${n}</text></svg>`;
}
const dot = k => `<i class="pdot pdot--${k}"></i>`;
const tipAttr = s => `data-tip="${esc(s)}"`;
function stackBar(tot, n) {
  const order = ['G', 'A', 'R', 'X'];
  return `<div class="stackbar" role="img" aria-label="${order.map(k => SIGLAB[k] + ' ' + tot[k]).join(', ')}">${order.map(k => tot[k] ? `<i style="flex:${tot[k]};background:var(--${k})" ${tipAttr(SIGLAB[k] + ': ' + tot[k])}></i>` : '').join('')}</div>
    <div class="stacklegend">${order.map(k => `<span>${dot(k)}${SIGLAB[k]} · <b>${tot[k]}</b> (${n ? Math.round(tot[k] / n * 100) : 0}%)</span>`).join('')}</div>`;
}

// ---------------- sections ----------------
function countdown(M, p) {
  if (!M.end) return '';
  const days = Math.round((+M.end - M.T) / DAY);
  const before = M.plan.filter(i => !i._closed && i._due && i._due <= M.end);
  const ms = before.filter(i => i.type === 'milestone').length;
  const od = M.plan.filter(i => !i._closed && i._dd !== null && i._dd < 0).length;
  const pill = (n, l) => `<div class="gpill"><b>${n}</b><span>${l}</span></div>`;
  return `<section class="cdband">
    <div class="cd-n" data-count="${Math.abs(days)}">${Math.abs(days)}</div>
    <div class="cd-l">${days >= 0 ? `days to <b>${p.end_date ? 'programme end' : 'last planned date'}, ${fd(M.end)}</b>` : `days since <b>programme end, ${fd(M.end)}</b>`}</div>
    <div class="cd-row">${pill(ms, 'milestones still to land')}${pill(before.length, 'open items due before the end')}${pill(od, 'items already past due')}${pill(M.plan.length ? Math.round(M.done / M.plan.length * 100) + '%' : '—', 'of plan items complete')}</div>
  </section>`;
}
function kpis(M) {
  const n = M.plan.length; const T = M.T;
  const risks = M.plan.filter(i => (i.type === 'risk' || i.type === 'issue') && !i._closed).length;
  const ms30 = M.plan.filter(i => i.type === 'milestone' && !i._closed && i._due && (+i._due - T) <= 30 * DAY && +i._due >= T).length;
  const k = [
    [RAGW[M.prog.rag], 'Plan-derived status', 'from item dates & priorities', M.prog.rag],
    [M.prog.idx === null ? '—' : M.prog.idx, 'Health score', 'average of five signals', sigCol(M.prog.idx)],
    [M.tot.R, 'Past due or blocked', `${n ? Math.round(M.tot.R / n * 100) : 0}% of ${n} items`, M.tot.R ? 'R' : 'G'],
    [M.tot.A, 'Due in next 7 days', 'open items', M.tot.A ? 'A' : 'G'],
    [ms30, 'Milestones in 30 days', 'still open', 'blue'],
    [risks, 'Open risks & issues', 'see RAID log', risks ? 'A' : 'G']
  ];
  return `<div class="ikpis">${k.map(x => `<div class="ikpi" style="--k:var(--${x[3]})"><div class="ikpi__n" ${typeof x[0] === 'number' ? `data-count="${x[0]}"` : ''}>${x[0]}</div><div class="ikpi__l">${x[1]}</div><div class="ikpi__s">${x[2]}</div></div>`).join('')}</div>`;
}
function wsCards(M) {
  return `<div class="iwgrid">${M.W.map(x => {
    const mismatch = x.own !== 'X' && x.rag !== 'X' && x.own !== x.rag;
    return `<div class="iwcard" data-sel="${x.w.id}">
      ${ring(x.c, x.items.length, 84)}
      <div class="iwcard__b"><div class="iwcard__h">${dot(x.rag)}<b>${esc(x.w.name)}</b></div>
      <div class="muted small">${x.w.lead ? 'Lead: ' + esc(x.w.lead) : '&nbsp;'}</div>
      <div class="small">${x.c.R} red · ${x.c.A} amber · ${x.c.G} green · ${x.c.X} undated</div>
      ${x.nextMs ? `<div class="small">Next ◆ <b>${esc(x.nextMs.title)}</b> · ${fds(x.nextMs._due)}</div>` : ''}
      ${mismatch ? `<div class="flag">Owner says ${RAGW[x.own]}, plan says ${RAGW[x.rag]}</div>` : ''}</div></div>`;
  }).join('')}</div>`;
}
const DIMS = [{ k: 'sched', l: 'On schedule', s: 'Schedule' }, { k: 'hi', l: 'High priority on time', s: 'Priority' }, { k: 'dated', l: 'Dates set', s: 'Dated' }, { k: 'gates', l: 'Gates clear (120d)', s: 'Gates' }, { k: 'fresh', l: 'Updated in 14 days', s: 'Fresh' }];
function health(M) {
  const H = M.W.filter(x => x.items.length);
  if (!H.length) return '';
  if (!H.some(x => x.w.id === sel)) sel = H.slice().sort((a, b) => (a.idx ?? 999) - (b.idx ?? 999))[0].w.id;
  const cell = v => `<td class="hc hc--${sigCol(v)}">${v === null ? '–' : v}</td>`;
  const matrix = `<table class="hmx"><thead><tr><th class="l">Workstream</th><th>Status</th>${DIMS.map(d => `<th>${d.l}</th>`).join('')}<th>Score</th><th>Due 30d</th></tr></thead><tbody>
    ${H.map(x => `<tr data-sel="${x.w.id}" class="${x.w.id === sel ? 'on' : ''}"><td class="l">${esc(x.w.name)}</td><td>${dot(x.rag)}</td>${DIMS.map(d => cell(x.sc[d.k])).join('')}<td class="hc hc--${sigCol(x.idx)}"><b>${x.idx ?? '–'}</b></td><td>${x.due30}</td></tr>`).join('')}
    <tr class="tot"><td class="l">Programme</td><td>${dot(M.prog.rag)}</td>${DIMS.map(d => `<td>${M.prog.sc[d.k] ?? '–'}</td>`).join('')}<td><b>${M.prog.idx ?? '–'}</b></td><td>${M.prog.due30}</td></tr></tbody></table>`;
  // quadrant
  const maxLoad = Math.max(6, ...H.map(h => h.due30)); const placed = [];
  const quad = `<div class="quad"><div class="q-lab q-tl">Busy and behind</div><div class="q-lab q-tr">Busy, on pace</div><div class="q-lab q-bl">Behind, little due</div><div class="q-lab q-br">Steady</div>
    ${H.map((h, i) => { const sx = h.sc.sched ?? 50, sz = 24 + Math.sqrt(h.items.length) * 8; let lx = 8 + sx * 0.84; const by = 8 + h.due30 / maxLoad * 78;
      placed.forEach(o => { if (Math.abs(o[0] - lx) < 4 && Math.abs(o[1] - by) < 9) lx -= 6; }); placed.push([lx, by]);
      return `<button class="bub bub--${h.rag}${h.w.id === sel ? ' on' : ''}" data-sel="${h.w.id}" style="left:${lx}%;bottom:${by}%;width:${sz}px;height:${sz}px;animation-delay:${i * 0.08}s" ${tipAttr(`${h.w.name}\nOn schedule ${h.sc.sched ?? '–'}%\nDue in 30 days: ${h.due30}\nItems: ${h.items.length}`)}><span>${esc(h.w.name.split(/\s+/).map(s => s[0]).join('').slice(0, 3))}</span></button>`; }).join('')}
    <div class="q-ax q-x">On schedule →</div><div class="q-ax q-y">Due in 30 days →</div></div>`;
  return `<section class="iband iband--ink"><p class="eyebrow">Workstream health · five signals from the plan</p>
    <h2 class="ih2">${H.filter(x => x.rag === 'R').length} of ${H.length} workstreams need attention.</h2>
    <div class="hgrid"><div class="hcard">${matrix}<p class="src">Signal colours: 80%+ green, 60–79% amber, under 60% red; a dash means nothing to measure. Click a row or bubble to see its profile.</p></div>
      <div class="hcard"><h3>Health profile</h3><div id="radar">${radar(M, H)}</div></div></div>
    <div class="hcard" style="margin-top:16px"><h3>Pace against pressure</h3><p class="src" style="margin:0 0 8px">Across: share of dated work on schedule. Up: open items due in the next 30 days. Size: number of items. Colour: plan-derived status.</p>${quad}</div>
  </section>`;
}
function radar(M, H) {
  const h = H.find(x => x.w.id === sel) || H[0]; const cx = 200, cy = 175, r = 120, n = DIMS.length;
  const pt = (v, i) => { const a = -Math.PI / 2 + i * 2 * Math.PI / n; return [cx + Math.cos(a) * r * v / 100, cy + Math.sin(a) * r * v / 100]; };
  let s = `<svg viewBox="0 0 400 350" class="radar" role="img" aria-label="Health profile for ${esc(h.w.name)}">`;
  [25, 50, 75, 100].forEach(g => s += `<polygon class="rg" points="${DIMS.map((_, i) => pt(g, i).join(',')).join(' ')}"/>`);
  DIMS.forEach((d, i) => { const e = pt(100, i), l = pt(118, i); s += `<line class="rg" x1="${cx}" y1="${cy}" x2="${e[0]}" y2="${e[1]}"/><text class="rl" x="${l[0]}" y="${l[1] + 4}" text-anchor="${Math.abs(l[0] - cx) < 10 ? 'middle' : l[0] < cx ? 'end' : 'start'}">${d.s}</text>`; });
  s += `<polygon class="ravg" points="${DIMS.map((d, i) => pt(M.prog.sc[d.k] ?? 0, i).join(',')).join(' ')}"/>`;
  s += `<polygon class="rws rws--${h.rag}" points="${DIMS.map((d, i) => pt(h.sc[d.k] ?? 0, i).join(',')).join(' ')}"/>`;
  DIMS.forEach((d, i) => { if (h.sc[d.k] === null) return; const q = pt(h.sc[d.k], i); s += `<circle class="rdot rdot--${h.rag}" cx="${q[0]}" cy="${q[1]}" r="4.5"/><text class="rv" x="${q[0]}" y="${q[1] - 9}" text-anchor="middle">${h.sc[d.k]}</text>`; });
  s += '</svg>';
  return `<div class="rhead">${dot(h.rag)}<b>${esc(h.w.name)}</b><span class="rscore">${h.idx ?? '–'}<small>score · programme ${M.prog.idx ?? '–'}</small></span></div>${s}
   <ul class="hfacts"><li><b>${h.od}</b> past due</li><li><b>${h.hiLate}</b> high priority late</li><li><b>${h.due30}</b> due in 30 days</li><li><b>${h.gatesN}</b> gates in 120 days</li></ul>
   <div class="src">Grey shape = programme average.</div>`;
}
function timeline(M) {
  const dated = M.plan.filter(i => i._due); if (dated.length < 2) return '';
  const n = M.plan.length;
  let a0 = new Date(Math.min(...dated.map(i => +(i._start || i._due)))), a1 = new Date(Math.max(...dated.map(i => +i._due), M.end ? +M.end : 0));
  a0 = new Date(a0.getFullYear(), a0.getMonth(), 1); a1 = new Date(a1.getFullYear(), a1.getMonth() + 1, 1);
  const L = 60, R = 1180, top = 20, bot = 260, X = d => L + (d - a0) / (a1 - a0) * (R - L), Y = v => bot - v * (bot - top);
  let s = `<svg viewBox="0 0 1200 300" class="tlsvg" role="img" aria-label="Planned completion path against actual completion"><defs><pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3.5" height="7" fill="rgba(244,0,0,.35)"/></pattern><linearGradient id="cg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="rgba(0,0,0,.14)"/><stop offset="1" stop-color="rgba(0,0,0,.01)"/></linearGradient></defs>`;
  for (let m = new Date(a0); m <= a1; m.setMonth(m.getMonth() + 1)) { const x = X(m); s += `<line x1="${x}" x2="${x}" y1="${top}" y2="${bot}" class="tlgrid"/>`; if (m < a1) s += `<text x="${x + 6}" y="${bot + 20}" class="tlm">${m.toLocaleDateString(undefined, { month: 'short' }) + " '" + String(m.getFullYear()).slice(2)}</text>`; }
  [0, .25, .5, .75, 1].forEach(v => s += `<text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" class="tlm">${v * 100}%</text>`);
  const pts = []; for (let t = +a0; t <= +a1 + DAY; t += 7 * DAY) { const tt = Math.min(t, +a1); pts.push([X(tt), Y(dated.filter(i => +i._due <= tt).length / n)]); }
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  s += `<path d="${line} L${R} ${bot} L${L} ${bot} Z" fill="url(#cg)"/>`;
  const xt = X(M.today), planned = dated.filter(i => +i._due <= M.T).length / n, done = M.done / n;
  if (M.today > a0 && M.today < a1) {
    if (planned > done) s += `<rect x="${xt - 6}" y="${Y(planned)}" width="12" height="${Y(done) - Y(planned)}" fill="url(#hatch)" ${tipAttr(`Gap: ${Math.round((planned - done) * 100)} points behind plan`)}/>`;
    s += `<line x1="${xt}" x2="${xt}" y1="${top}" y2="${bot}" class="tltoday"/><text x="${xt}" y="${top - 6}" text-anchor="middle" class="tlm" style="fill:var(--blue)">Today</text>`;
    s += `<line x1="${L}" x2="${xt}" y1="${Y(done)}" y2="${Y(done)}" class="tldone"/>`;
    s += `<circle cx="${xt}" cy="${Y(planned)}" r="5" fill="#000"/><text x="${xt - 9}" y="${Y(planned) - 8}" text-anchor="end" class="tlc">${Math.round(planned * 100)}% planned</text>`;
    s += `<circle cx="${xt}" cy="${Y(done)}" r="5" fill="var(--G)"/><text x="${xt + 9}" y="${Y(done) + 16}" class="tlc" style="fill:var(--G)">${Math.round(done * 100)}% done</text>`;
  }
  s += `<path d="${line}" class="tlcurve" pathLength="1"/>`;
  if (M.end && M.end > a0 && M.end <= a1) { const xe = X(M.end); s += `<line x1="${xe}" x2="${xe}" y1="${top}" y2="${bot}" class="tlend"/><text x="${xe - 4}" y="${top + 12}" text-anchor="end" class="tlm" style="fill:var(--R)">End ${fds(M.end)}</text>`; }
  dated.filter(i => i.type === 'milestone').forEach(i => { const x = X(i._due); s += `<rect x="${x - 6}" y="${bot - 6}" width="12" height="12" transform="rotate(45 ${x} ${bot})" class="tlms tlms--${i._sig}" ${tipAttr(`◆ ${i.title}\n${fd(i._due)} · ${i.status}`)}/>`; });
  s += '</svg>';
  const gap = Math.round((planned - done) * 100);
  return `<section class="iband iband--paper"><p class="eyebrow">Integrated timeline · the whole plan on one page</p>
    <h2 class="ih2">${gap > 0 ? `${gap} points behind the planned completion path.` : 'On or ahead of the planned completion path.'}</h2>
    <div class="icard">${s}<p class="src">Curve: share of all plan items whose due date has passed (where the plan says we should be). Green line: items actually complete. Hatched: the gap. ◆ milestones on the axis, coloured by status.</p></div>
    ${heatmap(M)}</section>`;
}
function heatmap(M) {
  const mon = d => { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); x.setHours(0, 0, 0, 0); return x; };
  const w0 = mon(M.today); const weeks = Array.from({ length: 8 }, (_, i) => new Date(+w0 + i * 7 * DAY));
  const cols = [{ k: 'od', l: 'Past due' }, ...weeks.map((w, i) => ({ k: 'w' + i, l: fds(w) })), { k: 'later', l: 'Later' }, { k: 'nd', l: 'No date' }];
  const bucket = i => { if (i._closed) return null; if (!i._due) return 'nd'; if (i._dd < 0) return 'od'; const k = Math.floor((+i._due - +w0) / (7 * DAY)); return k < 8 ? 'w' + k : 'later'; };
  const rows = M.W.filter(x => x.items.length).map(x => { const c = {}; x.items.forEach(i => { const b = bucket(i); if (b) c[b] = (c[b] || 0) + 1; }); return { x, c }; });
  const max = Math.max(1, ...rows.flatMap(r => cols.filter(c => c.k !== 'nd' && c.k !== 'later').map(c => r.c[c.k] || 0)));
  const cell = (r, c) => { const v = r.c[c.k] || 0; if (!v) return '<td class="hm0"></td>'; const a = c.k === 'od' ? 'R' : c.k === 'nd' ? 'X' : c.k === 'later' ? 'L' : 'B'; const o = c.k === 'nd' || c.k === 'later' ? .35 : .18 + .82 * v / max; return `<td class="hm hm--${a}" style="--o:${o.toFixed(2)}" ${tipAttr(`${r.x.w.name} · ${c.l}: ${v} open item${v > 1 ? 's' : ''}`)}>${v}</td>`; };
  return `<div class="icard" style="margin-top:16px"><h3>Workload heatmap · open items by week due</h3><div class="tblwrap"><table class="hmap"><thead><tr><th class="l">Workstream</th>${cols.map(c => `<th>${c.l}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr><td class="l">${esc(r.x.w.name)}</td>${cols.map(c => cell(r, c)).join('')}</tr>`).join('')}</tbody></table></div><p class="src">Weeks start on Monday. Darker = more items due. Red = already past due.</p></div>`;
}
function deps(M, cur) {
  const D = cur.items.filter(i => i.type === 'dependency' && i.depends_on_ws_id && i.workstream_id && i.depends_on_ws_id !== i.workstream_id);
  const W = M.W.filter(x => x.w.id > 0); if (W.length < 2) return '';
  const cx = 230, cy = 215, r = 150; const pos = {};
  W.forEach((x, i) => { const a = -Math.PI / 2 + i * 2 * Math.PI / W.length; pos[x.w.id] = [cx + Math.cos(a) * r, cy + Math.sin(a) * r, a]; });
  const linked = new Set(D.flatMap(d => [d.workstream_id, d.depends_on_ws_id]));
  const sig = Object.fromEntries(M.plan.map(i => [i.id, i._sig]));
  let s = `<svg viewBox="0 0 460 440" class="dweb" role="img" aria-label="Which workstreams depend on which"><defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker></defs>`;
  D.forEach(d => { const a = pos[d.depends_on_ws_id], b = pos[d.workstream_id]; if (!a || !b) return; const k = sig[d.id] || 'X';
    // bend each link to its own side so two-way handoffs don't overlap
    const ux = b[0] - a[0], uy = b[1] - a[1], ul = Math.hypot(ux, uy) || 1;
    const mx = (a[0] + b[0]) / 2 + (cx - (a[0] + b[0]) / 2) * 0.35 - uy / ul * 34, my = (a[1] + b[1]) / 2 + (cy - (a[1] + b[1]) / 2) * 0.35 + ux / ul * 34;
    const dx = b[0] - mx, dy = b[1] - my, dl = Math.hypot(dx, dy), ex = b[0] - dx / dl * 22, ey = b[1] - dy / dl * 22;
    s += `<path d="M${a[0]} ${a[1]} Q${mx} ${my} ${ex} ${ey}" class="dlink" stroke="var(--${k})" marker-end="url(#arr)" ${tipAttr(`${d.title}\n${(W.find(x => x.w.id === d.depends_on_ws_id) || {}).w?.name} → ${(W.find(x => x.w.id === d.workstream_id) || {}).w?.name}\n${d.status}${d.due_date ? ' · due ' + fd(pd(d.due_date)) : ''}`)}/>`; });
  W.forEach(x => { const [px, py, a] = pos[x.w.id]; const lx = cx + Math.cos(a) * (r + 30), ly = cy + Math.sin(a) * (r + 30);
    s += `<g class="${linked.has(x.w.id) ? '' : 'faded'}"><circle cx="${px}" cy="${py}" r="18" fill="var(--${x.rag})"/><text x="${px}" y="${py + 4}" text-anchor="middle" class="dwn">${esc(x.w.name.split(/\s+/).map(t => t[0]).join('').slice(0, 3))}</text>
      <text x="${lx}" y="${ly + 4}" text-anchor="${Math.abs(lx - cx) < 20 ? 'middle' : lx < cx ? 'end' : 'start'}" class="dwl">${esc(x.w.name)}</text></g>`; });
  s += '</svg>';
  const list = D.length ? `<ul class="dlist">${D.map(d => `<li data-item="${d.id}">${dot(sig[d.id] || 'X')}<span><b>${esc(d.title)}</b><br><span class="muted small">${esc((W.find(x => x.w.id === d.depends_on_ws_id) || { w: {} }).w.name)} → ${esc((W.find(x => x.w.id === d.workstream_id) || { w: {} }).w.name)} · ${esc(d.status)}${d.due_date ? ' · due ' + fd(pd(d.due_date)) : ''}</span></span></li>`).join('')}</ul>`
    : '<p class="muted">No cross-workstream dependencies mapped yet. Add a Dependency item and set <b>Depends on workstream</b>.</p>';
  return `<section class="iband iband--ink"><p class="eyebrow">Handoffs · who depends on whom</p><h2 class="ih2">${D.length} cross-workstream ${D.length === 1 ? 'dependency' : 'dependencies'} mapped.</h2>
    <div class="hgrid"><div class="hcard">${s}<p class="src">Arrow points from the workstream that delivers to the one that waits. Colour = status of the dependency. Faded = no handoffs mapped.</p></div><div class="hcard"><h3>Dependencies</h3>${list}</div></div></section>`;
}
function riskMatrix(cur) {
  const L = ['Low', 'Medium', 'High'];
  const R = cur.items.filter(i => (i.type === 'risk' || i.type === 'issue') && !(CLOSED[i.type] || []).includes(i.status));
  const unscored = R.filter(i => !L.includes(i.impact) || !L.includes(i.likelihood));
  const cellCol = (im, li) => { const s = (im + 1) * (li + 1); return s >= 6 ? 'R' : s >= 3 ? 'A' : 'G'; };
  let g = '<div class="rmx"><div class="rmx-y">Impact →</div><div class="rmx-grid">';
  for (let im = 2; im >= 0; im--) { g += `<div class="rmx-lab">${L[im]}</div>`; for (let li = 0; li < 3; li++) { const here = R.filter(i => i.impact === L[im] && i.likelihood === L[li]);
    g += `<div class="rmx-c rmx-c--${cellCol(im, li)}">${here.map(i => `<button class="rchip" data-item="${i.id}" ${tipAttr(`${i.type === 'risk' ? 'Risk' : 'Issue'}: ${i.title}\nOwner: ${i.owner || '—'}\n${i.notes || ''}`)}>${i.type === 'issue' ? '!' : ''}${esc(i.title.length > 34 ? i.title.slice(0, 32) + '…' : i.title)}</button>`).join('')}</div>`; } }
  g += `<div></div>${L.map(l => `<div class="rmx-lab b">${l}</div>`).join('')}</div><div class="rmx-x">Likelihood →</div></div>`;
  return `<section class="iband"><p class="eyebrow">Risk & issue heat-map</p><h2 class="ih2">${R.length} open risks and issues${unscored.length ? `, ${unscored.length} not yet scored` : ''}.</h2>
    <div class="icard">${g}<p class="src">Plotted by impact and likelihood from the RAID log. Click any chip to open it.${unscored.length ? ' Unscored: ' + unscored.map(i => esc(i.title)).join(' · ') : ''}</p></div></section>`;
}


// ---------------- v1.2: burn-up & forecast ----------------
const pdt = s => s ? new Date(String(s).replace(' ', 'T') + (String(s).length > 10 ? 'Z' : 'T00:00:00')) : null;
const wkStart = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
function forecast(cur, M) {
  const items = M.plan.map(i => ({ c: pdt(i.created_at) || M.today, d: i._closed ? (pdt(i.closed_at) || pdt(i.updated_at) || M.today) : null }));
  const n = items.length; if (!n) return null;
  const done = items.filter(i => i.d).length, remaining = n - done;
  const last28 = items.filter(i => i.d && M.T - +i.d <= 28 * DAY).length;
  const vel = last28 / 4; // items per week
  const end = M.end;
  const weeksLeft = end ? Math.max(0, (+end - M.T) / (7 * DAY)) : null;
  const need = weeksLeft ? remaining / Math.max(weeksLeft, 0.5) : null;
  const fdate = remaining === 0 ? M.today : vel > 0 ? new Date(M.T + remaining / vel * 7 * DAY) : null;
  const slipDays = fdate && end ? Math.round((+fdate - +end) / DAY) : null;
  return { items, n, done, remaining, vel, last28, need, fdate, slipDays, end };
}
function burnup(cur, M) {
  const F = forecast(cur, M); if (!F) return '';
  const p = cur.programme;
  let a0 = pdt(p.start_date) || new Date(Math.min(...F.items.map(i => +i.c)));
  a0 = wkStart(a0);
  const lastCandidates = [M.T + 14 * DAY, F.end ? +F.end : 0, F.fdate ? Math.min(+F.fdate, M.T + 730 * DAY) : 0];
  const a1 = wkStart(new Date(Math.max(...lastCandidates) + 7 * DAY));
  const L = 60, R = 1180, top = 24, bot = 250, X = d => L + (d - a0) / (a1 - a0) * (R - L);
  const maxY = Math.max(F.n, 4) * 1.08, Y = v => bot - v / maxY * (bot - top);
  const weeks = []; for (let t = +a0; t <= +a1; t += 7 * DAY) weeks.push(t);
  const scopeAt = t => F.items.filter(i => +i.c <= t + 7 * DAY - 1).length;
  const doneAt = t => F.items.filter(i => i.d && +i.d <= t + 7 * DAY - 1).length;
  const past = weeks.filter(t => t <= M.T);
  const path = (arr, f) => arr.map((t, k) => (k ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(f(t)).toFixed(1)).join(' ');
  let s = `<svg viewBox="0 0 1200 290" class="tlsvg" role="img" aria-label="Burn-up: scope against completed items with forecast">`;
  for (let m = new Date(a0.getFullYear(), a0.getMonth() + 1, 1); +m < +a1; m.setMonth(m.getMonth() + 1)) { const x = X(+m); s += `<line x1="${x}" x2="${x}" y1="${top}" y2="${bot}" class="tlgrid"/><text x="${x + 5}" y="${bot + 20}" class="tlm">${m.toLocaleDateString(undefined, { month: 'short' })} '${String(m.getFullYear()).slice(2)}</text>`; }
  [0, .5, 1].forEach(v => { const val = Math.round(F.n * v); s += `<line x1="${L}" x2="${R}" y1="${Y(val)}" y2="${Y(val)}" class="tlgrid"/><text x="${L - 8}" y="${Y(val) + 4}" text-anchor="end" class="tlm">${val}</text>`; });
  s += `<path d="${path(past, doneAt)} L${X(past[past.length - 1] || +a0)} ${bot} L${L} ${bot} Z" class="buarea"/>`;
  s += `<path d="${path(weeks.filter(t => t <= M.T), scopeAt)} L${X(M.T)} ${Y(F.n)} L${R} ${Y(F.n)}" class="buscope"/>`;
  s += `<path d="${path(past, doneAt)}" class="budone" pathLength="1"/>`;
  const xt = X(M.T);
  s += `<line x1="${xt}" x2="${xt}" y1="${top}" y2="${bot}" class="tltoday"/><text x="${xt}" y="${top - 8}" text-anchor="middle" class="tlm" style="fill:var(--blue)">Today</text>`;
  if (F.end && +F.end > M.T && +F.end <= +a1) { const xe = X(+F.end); s += `<line x1="${X(M.T)}" y1="${Y(F.done)}" x2="${xe}" y2="${Y(F.n)}" class="buneed"/><line x1="${xe}" x2="${xe}" y1="${top}" y2="${bot}" class="tlend"/><text x="${xe - 4}" y="${top + 12}" text-anchor="end" class="tlm" style="fill:var(--R)">End ${fds(F.end)}</text>`; }
  if (F.fdate && F.remaining) { const fx = X(Math.min(+F.fdate, +a1)); const fy = +F.fdate <= +a1 ? Y(F.n) : Y(F.done + F.vel * ((+a1 - M.T) / (7 * DAY))); s += `<line x1="${xt}" y1="${Y(F.done)}" x2="${fx}" y2="${fy}" class="bufc"/>${+F.fdate <= +a1 ? `<circle cx="${fx}" cy="${fy}" r="6" class="bufdot"/><text x="${fx - 8}" y="${fy - 10}" text-anchor="end" class="tlc">Forecast ${fds(F.fdate)}</text>` : ''}`; }
  s += `<circle cx="${xt}" cy="${Y(F.done)}" r="5" fill="var(--G)"/><text x="${xt + 9}" y="${Y(F.done) + 16}" class="tlc" style="fill:var(--G)">${F.done} done</text>`;
  s += '</svg>';
  const verdict = !F.remaining ? 'Everything in scope is complete.'
    : !F.vel ? 'Nothing was completed in the last four weeks, so there is no pace to forecast from.'
    : F.slipDays === null ? `At the current pace the remaining work lands around ${fd(F.fdate)}.`
    : F.slipDays > 0 ? `At the current pace the plan finishes ${Math.round(F.slipDays / 7)} weeks after the end date.`
    : `At the current pace the plan finishes ${Math.round(-F.slipDays / 7)} weeks before the end date.`;
  const pill = (v, l, k) => `<div class="ikpi" style="--k:var(--${k})"><div class="ikpi__n">${v}</div><div class="ikpi__l">${l}</div></div>`;
  return `<section class="iband"><p class="eyebrow">Burn-up · scope, delivery and forecast finish</p><h2 class="ih2">${verdict}</h2>
    <div class="ikpis">${pill(F.remaining, 'Items still open', 'X')}${pill(F.vel.toFixed(1), 'Closed per week (last 4 weeks)', 'G')}${pill(F.need === null ? '—' : F.need.toFixed(1), 'Needed per week to finish on time', F.need !== null && F.need > F.vel ? 'R' : 'G')}${pill(F.fdate ? fds(F.fdate) : '—', 'Forecast finish', F.slipDays > 0 ? 'R' : 'G')}</div>
    <div class="icard" style="margin-top:16px">${s}<p class="src">Grey line: total scope (items added over time). Green: items closed. Dashed green: forecast at the last four weeks' pace. Dashed red: the pace needed to finish by the end date. Decisions are excluded.</p></div></section>`;
}

// ---------------- v1.2: schedule variance against baseline ----------------
function variance(cur, M) {
  const p = cur.programme;
  const B = M.plan.filter(i => (i.type === 'task' || i.type === 'milestone') && i.baseline_due && i.due_date)
    .map(i => ({ i, slip: Math.round((+pd(i.due_date) - +pd(i.baseline_due)) / DAY) }));
  if (!B.length) return `<section class="iband iband--paper"><p class="eyebrow">Schedule variance · plan against baseline</p><h2 class="ih2">No baseline set yet.</h2><p class="muted">Open <b>Plan &amp; timeline</b> and choose <b>Set baseline</b> to freeze today's dates. From then on this section shows every slip against that baseline.</p></section>`;
  const slipped = B.filter(b => b.slip > 0), pulled = B.filter(b => b.slip < 0);
  const msSlip = slipped.filter(b => b.i.type === 'milestone').length;
  const avg = slipped.length ? Math.round(slipped.reduce((a, b) => a + b.slip, 0) / slipped.length) : 0;
  const top = B.filter(b => b.slip !== 0).sort((a, b) => Math.abs(b.slip) - Math.abs(a.slip)).slice(0, 12);
  const max = Math.max(7, ...top.map(b => Math.abs(b.slip)));
  const rows = top.map(b => { const w = Math.abs(b.slip) / max * 50, k = b.slip > 14 ? 'R' : b.slip > 0 ? 'A' : 'G';
    return `<div class="vrow" data-item="${b.i.id}" ${tipAttr(`${b.i.title}\nBaseline ${fd(pd(b.i.baseline_due))} → now ${fd(pd(b.i.due_date))}`)}><div class="vlab">${b.i.type === 'milestone' ? '◆ ' : ''}${esc(b.i.title)}</div><div class="vtrack"><i class="vbar vbar--${k}" style="${b.slip > 0 ? `left:50%;width:${w}%` : `right:50%;width:${w}%`}"></i><span class="vnum" style="${b.slip > 0 ? `left:calc(50% + ${w}% + 6px)` : `right:calc(50% + ${w}% + 6px)`}">${b.slip > 0 ? '+' : ''}${b.slip}d</span></div></div>`; }).join('');
  const pill = (v, l, k) => `<div class="ikpi" style="--k:var(--${k})"><div class="ikpi__n">${v}</div><div class="ikpi__l">${l}</div></div>`;
  return `<section class="iband"><p class="eyebrow">Schedule variance · plan against baseline${p.baseline_at ? ' of ' + fd(pdt(p.baseline_at)) : ''}</p>
    <h2 class="ih2">${slipped.length} of ${B.length} baselined items have slipped${slipped.length ? `, by ${avg} days on average` : ''}.</h2>
    <div class="ikpis">${pill(slipped.length, 'Items slipped', slipped.length ? 'R' : 'G')}${pill(msSlip, 'Milestones slipped', msSlip ? 'R' : 'G')}${pill(avg + 'd', 'Average slip', avg > 14 ? 'R' : avg > 0 ? 'A' : 'G')}${pill(pulled.length, 'Pulled forward', 'G')}</div>
    <div class="icard" style="margin-top:16px"><h3>Biggest movements</h3>${top.length ? `<div class="vchart"><div class="vaxis"><span>Earlier</span><span>Baseline</span><span>Later</span></div>${rows}</div>` : '<p class="muted">Every baselined item is still on its baseline date.</p>'}
    <p class="src">Days between the baseline due date and today's due date. Red: more than 14 days late. Amber: 1–14 days. Green: earlier than baseline. Click a row to open the item.</p></div></section>`;
}

// ---------------- v1.2: RAID ageing and owner workload ----------------
function hygiene(cur, M) {
  const ageB = [['0–14 days', 0, 14], ['15–30', 15, 30], ['31–60', 31, 60], ['60+ days', 61, 1e9]];
  const RT = [['risk', 'Risks', 'R'], ['issue', 'Issues', 'A'], ['action', 'Actions', 'B'], ['dependency', 'Dependencies', 'X']];
  const open = M.plan.filter(i => !i._closed && RT.some(r => r[0] === i.type)).map(i => ({ ...i, _age: Math.max(0, Math.round((M.T - +(pdt(i.created_at) || M.today)) / DAY)) }));
  const cnt = ageB.map(([l, a, b]) => ({ l, by: RT.map(r => open.filter(i => i.type === r[0] && i._age >= a && i._age <= b).length) }));
  const maxA = Math.max(1, ...cnt.map(c => c.by.reduce((x, y) => x + y, 0)));
  const ageing = `<div class="hbars">${cnt.map(c => { const t = c.by.reduce((x, y) => x + y, 0); return `<div class="hb"><div class="hb-l">${c.l}</div><div class="hb-t">${c.by.map((v, k) => v ? `<i style="width:${v / maxA * 100}%;background:var(--${RT[k][2]})" ${tipAttr(`${RT[k][1]} open ${c.l}: ${v}`)}></i>` : '').join('')}</div><div class="hb-n">${t}</div></div>`; }).join('')}</div>
    <div class="stacklegend">${RT.map(r => `<span>${dot(r[2] === 'B' ? 'X' : r[2]).replace('pdot--X', r[2] === 'B' ? 'pdot--B' : 'pdot--X')}${r[1]}</span>`).join('')}</div>`;
  const oldest = open.sort((a, b) => b._age - a._age).slice(0, 5);
  const owners = {}; M.plan.filter(i => !i._closed && i.type !== 'decision').forEach(i => { const o = i.owner || 'Unassigned'; owners[o] = owners[o] || { od: 0, soon: 0, later: 0, nd: 0 };
    if (i._dd === null) owners[o].nd++; else if (i._dd < 0) owners[o].od++; else if (i._dd <= 14) owners[o].soon++; else owners[o].later++; });
  const ol = Object.entries(owners).map(([o, v]) => ({ o, ...v, t: v.od + v.soon + v.later + v.nd })).sort((a, b) => b.t - a.t).slice(0, 10);
  const maxO = Math.max(1, ...ol.map(x => x.t));
  const seg = (v, k, l, o) => v ? `<i style="width:${v / maxO * 100}%;background:var(--${k})" ${tipAttr(`${o}: ${v} ${l}`)}></i>` : '';
  const load = `<div class="hbars">${ol.map(x => `<div class="hb"><div class="hb-l">${esc(x.o)}</div><div class="hb-t">${seg(x.od, 'R', 'past due', x.o)}${seg(x.soon, 'A', 'due in 14 days', x.o)}${seg(x.later, 'B', 'due later', x.o)}${seg(x.nd, 'X', 'with no date', x.o)}</div><div class="hb-n">${x.t}</div></div>`).join('')}</div>
    <div class="stacklegend"><span>${dot('R')}Past due</span><span>${dot('A')}Due in 14 days</span><span><i class="pdot pdot--B"></i>Later</span><span>${dot('X')}No date</span></div>`;
  const busiest = ol[0];
  return `<section class="iband"><p class="eyebrow">People & RAID hygiene</p><h2 class="ih2">${open.filter(i => i._age > 30).length} RAID items have been open for more than 30 days${busiest ? `; ${esc(busiest.o)} holds the most open work (${busiest.t})` : ''}.</h2>
    <div class="cols" style="margin:0"><div class="icard"><h3>RAID ageing · open items by age</h3>${ageing}
      ${oldest.length ? `<h3 style="margin-top:16px">Oldest open</h3><ul class="list">${oldest.map(i => `<li data-item="${i.id}" style="cursor:pointer"><span class="pill t-${i.type}">${i.type}</span><span>${esc(i.title)}<div class="muted small">${esc(i.owner || 'No owner')}</div></span><span class="when">${i._age} days</span></li>`).join('')}</ul>` : ''}</div>
    <div class="icard"><h3>Workload by owner · open items</h3>${ol.length ? load : '<p class="muted">No open items.</p>'}<p class="src">Top 10 owners by open items (tasks, milestones and RAID). Use it to spot overloaded people before work slips.</p></div></div></section>`;
}

// ---------------- v1.2: portfolio ----------------
function fmtMoney(v, cur) { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur || 'GBP', ...(Math.abs(v) >= 1e6 ? { notation: 'compact', maximumFractionDigits: 2 } : { maximumFractionDigits: 0 }) }).format(v); } catch { return (cur || '') + ' ' + Math.round(v).toLocaleString(); } }
function portfolio(list) {
  if (!list.length) return '';
  const T0 = new Date(); T0.setHours(0, 0, 0, 0); const T = +T0;
  const P = list.map(e => { const M = model(e); const F = forecast(e, M); const b = e.budget || { budget: 0, forecast: 0, actual: 0 };
    const bv = b.budget ? Math.round((b.forecast - b.budget) / b.budget * 100) : null;
    const ms = M.plan.filter(i => i.type === 'milestone' && !i._closed && i._due).sort((a, b) => a._due - b._due);
    return { e, M, F, b, bv, ms, pct: M.plan.length ? Math.round(M.done / M.plan.length * 100) : 0, od: M.plan.filter(i => !i._closed && i._dd !== null && i._dd < 0).length,
      redRisks: M.plan.filter(i => (i.type === 'risk' || i.type === 'issue') && !i._closed && (i.rag === 'Red' || (i.impact === 'High' && i.likelihood !== 'Low'))).length }; });
  const cnt = k => P.filter(x => x.M.prog.rag === k).length;
  const pill = (v, l, s, k) => `<div class="ikpi" style="--k:var(--${k})"><div class="ikpi__n" data-count="${typeof v === 'number' ? v : ''}">${v}</div><div class="ikpi__l">${l}</div><div class="ikpi__s">${s}</div></div>`;
  const ms90 = P.reduce((a, x) => a + x.ms.filter(i => +i._due - T <= 90 * DAY).length, 0);
  const kp = `<div class="ikpis">${pill(P.length, 'Active programmes', `${cnt('R')} red · ${cnt('A')} amber · ${cnt('G')} green by plan`, cnt('R') ? 'R' : 'G')}
    ${pill(P.reduce((a, x) => a + x.od, 0), 'Items past due', 'across the portfolio', 'R')}${pill(ms90, 'Milestones in 90 days', 'still open', 'blue')}
    ${pill(P.reduce((a, x) => a + x.redRisks, 0), 'Severe risks & issues', 'red or high impact', 'A')}
    ${pill(P.filter(x => x.F && x.F.slipDays > 0).length, 'Forecast to finish late', 'at the last 4 weeks\u2019 pace', 'R')}
    ${pill(P.filter(x => x.bv !== null && x.bv > 0).length, 'Forecast over budget', 'forecast above budget', 'A')}</div>`;
  const cards = `<div class="pgrid">${P.map(x => { const p = x.e.programme; const own = ragKey(p.rag);
    const trend = (x.e.reports || []).slice().reverse().map(r => `<i class="pdot pdot--${ragKey(r.rag)}" ${tipAttr(`${r.period_end}: ${r.rag}${r.summary ? '\n' + r.summary.slice(0, 120) : ''}`)}></i>`).join('');
    return `<div class="pcard" data-go="#/p/${p.id}/insights"><div class="pcard__top">${ring(x.M.tot, x.M.plan.length, 70)}<div style="min-width:0"><div class="pcard__n">${esc(p.name)}</div><div class="muted small">${esc(p.manager || 'No manager set')}</div>
      <div class="small" style="margin-top:4px">${dot(x.M.prog.rag)}Plan says <b>${RAGW[x.M.prog.rag]}</b>${own !== 'X' && own !== x.M.prog.rag ? ` · owner says <b>${esc(p.rag)}</b>` : ''}</div></div></div>
      <div class="bar" style="margin:12px 0 6px"><i style="width:${x.pct}%"></i></div>
      <div class="pstats"><span><b>${x.pct}%</b> complete</span><span class="${x.od ? 'overdue' : ''}"><b>${x.od}</b> past due</span><span><b>${x.M.prog.idx ?? '–'}</b> health</span></div>
      <div class="small muted" style="margin-top:8px">${x.ms[0] ? `Next ◆ <b style="color:var(--ink)">${esc(x.ms[0].title)}</b> · ${fds(x.ms[0]._due)}` : 'No open milestones'}</div>
      <div class="small muted">${x.F && x.F.fdate && x.F.remaining ? `Forecast finish <b style="color:${x.F.slipDays > 0 ? 'var(--R)' : 'var(--ink)'}">${fds(x.F.fdate)}</b>${p.end_date ? ' vs end ' + fds(pd(p.end_date)) : ''}` : x.F && !x.F.remaining ? 'All items complete' : 'No recent completions to forecast from'}</div>
      ${x.b.budget ? `<div class="small muted">Budget ${fmtMoney(x.b.budget, p.currency)} · forecast <b style="color:${x.bv > 0 ? 'var(--R)' : 'var(--ink)'}">${fmtMoney(x.b.forecast, p.currency)}</b> (${x.bv > 0 ? '+' : ''}${x.bv}%)</div>` : ''}
      ${trend ? `<div class="small muted" style="margin-top:6px">Reported RAG trend ${trend}</div>` : ''}</div>`; }).join('')}</div>`;
  // bubble: schedule health vs budget variance
  const placed = [];
  const bub = `<div class="quad quad--light"><div class="q-lab q-tl">Behind & over budget</div><div class="q-lab q-tr">On pace, over budget</div><div class="q-lab q-bl">Behind, within budget</div><div class="q-lab q-br">Healthy</div>
    ${P.map((x, i) => { const sx = x.M.prog.sc.sched ?? 50; const v = x.bv === null ? 0 : Math.max(-30, Math.min(30, x.bv)); let lx = 8 + sx * 0.84; const by = 50 + v / 30 * 42; const sz = 30 + Math.sqrt(x.M.plan.length) * 6;
      placed.forEach(o => { if (Math.abs(o[0] - lx) < 5 && Math.abs(o[1] - by) < 9) lx -= 7; }); placed.push([lx, by]);
      return `<button class="bub bub--${x.M.prog.rag}" data-go="#/p/${x.e.programme.id}/insights" style="left:${lx}%;bottom:${by}%;width:${sz}px;height:${sz}px;animation-delay:${i * .08}s" ${tipAttr(`${x.e.programme.name}\nOn schedule ${x.M.prog.sc.sched ?? '–'}%\nBudget variance ${x.bv === null ? 'no budget' : (x.bv > 0 ? '+' : '') + x.bv + '%'}\nItems ${x.M.plan.length}`)}><span>${esc(x.e.programme.name.split(/\s+/).map(s => s[0]).join('').slice(0, 3))}</span></button>`; }).join('')}
    <div class="q-ax q-x">On schedule →</div><div class="q-ax q-y">Forecast over budget →</div></div>`;
  // roadmap: milestones next 120 days
  const H = 120, L0 = T, X = d => (+d - L0) / (H * DAY) * 100;
  const months = []; for (let m = new Date(T0.getFullYear(), T0.getMonth() + 1, 1); +m < T + H * DAY; m.setMonth(m.getMonth() + 1)) months.push(new Date(m));
  const road = `<div class="road">${P.map(x => `<div class="road-r"><div class="road-l" data-go="#/p/${x.e.programme.id}/plan">${dot(x.M.prog.rag)}${esc(x.e.programme.name)}</div><div class="road-t">${months.map(m => `<span class="road-m" style="left:${X(m)}%"></span>`).join('')}
    ${x.M.plan.filter(i => i.type === 'milestone' && i._due && +i._due >= T - 30 * DAY && +i._due <= T + H * DAY).map(i => `<span class="road-d road-d--${i._closed ? 'done' : i._sig}" style="left:${Math.max(0, X(i._due))}%" ${tipAttr(`${x.e.programme.name}\n◆ ${i.title}\n${fd(i._due)} · ${i.status}`)}></span>`).join('')}</div></div>`).join('')}
    <div class="road-r road-h"><div></div><div class="road-t">${months.map(m => `<span class="road-ml" style="left:${X(m)}%">${m.toLocaleDateString(undefined, { month: 'short' })}</span>`).join('')}</div></div></div>`;
  return `<div class="insights">
    <section class="iband"><p class="eyebrow">Portfolio pulse · every active programme</p><h2 class="ih2">${cnt('R')} of ${P.length} programmes are red by their plan.</h2>${kp}${cards}</section>
    <section class="iband iband--ink"><p class="eyebrow">Schedule against budget</p><h2 class="ih2">Where each programme sits.</h2><div class="hcard">${bub.replace('quad--light', '')}<p class="src">Across: share of dated work on schedule. Up: forecast spend above budget (capped at ±30%; middle line = on budget). Size: number of items. Click a bubble to open it.</p></div></section>
    <section class="iband iband--paper"><p class="eyebrow">Milestone roadmap · next 120 days</p><h2 class="ih2">${ms90} milestones land in the next 90 days.</h2><div class="icard">${road}<p class="src">◆ coloured by status: red past due, amber due within 7 days, green on track, grey achieved. Click a programme name to open its plan.</p></div></section>
  </div>`;
}

// ---------------- public API ----------------
window.PMInsights = {
  model,
  ring,
  forecast,
  fmtMoney,
  portfolio,
  /** Compact strip for the Overview tab */
  strip(cur) { const M = model(cur); return `<div class="card mb"><h3>Plan status at a glance</h3>${stackBar(M.tot, M.plan.length)}</div>`; },
  /** Small ring + derived RAG for the programme list */
  mini(cur) { const M = model(cur); return { ring: ring(M.tot, M.plan.length, 44), rag: M.prog.rag }; },
  render(cur) {
    const M = model(cur);
    if (!M.plan.length) return '<div class="card empty">Add items with due dates to see the visual insights.</div>';
    return `<div class="insights">
      ${countdown(M, cur.programme)}
      <section class="iband"><p class="eyebrow">Fused status · whole programme</p>
        <h2 class="ih2">${M.W.filter(x => x.rag === 'R').length} red, ${M.W.filter(x => x.rag === 'A').length} amber and ${M.W.filter(x => x.rag === 'G').length} green workstreams by the plan.</h2>
        ${kpis(M)}<div class="icard" style="margin-top:16px">${stackBar(M.tot, M.plan.length)}</div>${wsCards(M)}
        <details class="rules"><summary>How status is worked out</summary><ul>
          <li>${dot('R')}<b>Item red</b> – status Blocked, or due date passed and not closed.</li>
          <li>${dot('A')}<b>Item amber</b> – due within 7 days. ${dot('G')}<b>Green</b> – closed or due later. ${dot('X')}<b>Grey</b> – no due date.</li>
          <li>${dot('R')}<b>Workstream red</b> – any High/Critical item red, or 25%+ of its dated items red. ${dot('A')}<b>Amber</b> – any item red or amber.</li>
          <li>The owner's RAG is kept as entered; a flag shows where it differs from the plan.</li></ul></details>
      </section>
      ${health(M)}${timeline(M)}${burnup(cur, M)}${variance(cur, M)}${deps(M, cur)}${riskMatrix(cur)}${hygiene(cur, M)}
    </div>`;
  },
  /** Wire up interactions after the HTML is in the page */
  bind(root, cur, rerender) {
    root.querySelectorAll('[data-sel]').forEach(el => el.addEventListener('click', () => { sel = Number(el.dataset.sel); rerender(); }));
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) root.querySelectorAll('[data-count]').forEach(el => {
      const end = Number(el.dataset.count); if (!end) return; const t0 = performance.now();
      const step = t => { const p = Math.min(1, (t - t0) / 900); el.textContent = Math.round(end * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(step); }; requestAnimationFrame(step);
    });
  }
};

// tooltips for anything with data-tip
let tip;
document.addEventListener('mouseover', e => { const t = e.target.closest && e.target.closest('[data-tip]'); if (!t) { if (tip) tip.hidden = true; return; }
  if (!tip) { tip = document.createElement('div'); tip.className = 'itip'; document.body.append(tip); }
  tip.textContent = t.dataset.tip; tip.hidden = false; });
document.addEventListener('mousemove', e => { if (tip && !tip.hidden) { tip.style.left = Math.min(e.clientX + 14, innerWidth - 300) + 'px'; tip.style.top = (e.clientY + 14) + 'px'; } });
})();
