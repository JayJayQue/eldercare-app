// Elder care app: plain JavaScript on Supabase. No build step.
(() => {
  const cfg = window.APP_CONFIG || {};
  const app = document.getElementById('app');
  const who = document.getElementById('who');
  const tabsEl = document.getElementById('tabs');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ymd = d => { const x = new Date(d); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); };
  const fmt = s => s ? new Date(s+'T12:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}) : '';
  const ghs = n => 'GH₵' + Number(n || 0).toLocaleString('en-GB');
  const LEVELS = ['Good','Fair','Poor'];
  const MEASURES = [
    {k:'sys',n:'Systolic',u:'mmHg'},{k:'dia',n:'Diastolic',u:'mmHg'},{k:'pulse',n:'Pulse',u:'bpm'},
    {k:'sugar',n:'Blood sugar',u:'mmol/L'},{k:'spo2',n:'Oxygen',u:'%'},{k:'temp',n:'Temperature',u:'°C'},{k:'weight',n:'Weight',u:'kg'}];

  if (!window.supabase || !cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes('YOUR-PROJECT')) {
    app.innerHTML = '<div class="card"><h2>Setup needed</h2><p>Add your Supabase project URL and anon key to config.js, then reload.</p></div>';
    return;
  }
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  let me = null, tab = null;

  const fail = (where, e) => { console.error(where, e); return `<div class="msg err">${esc(where)}: ${esc(e?.message || e)}</div>`; };
  async function q(p, where) { const { data, error } = await p; if (error) throw Object.assign(new Error(error.message), { where }); return data; }

  // ---------- Sign in ----------
  function loginView(note) {
    tabsEl.innerHTML = ''; who.innerHTML = '';
    app.innerHTML = `<div class="card login"><h2>Sign in</h2>
      <p class="mut">Enter your email and we will send you a sign-in link.</p>
      <form id="lf"><label for="em">Email</label><input id="em" type="email" autocomplete="email" required>
      <p><button class="btn" type="submit">Send sign-in link</button></p></form>
      <div id="lmsg">${note ? `<div class="msg">${esc(note)}</div>` : ''}</div></div>`;
    document.getElementById('lf').onsubmit = async e => {
      e.preventDefault();
      const email = document.getElementById('em').value.trim();
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
      document.getElementById('lmsg').innerHTML = error ? fail('Sign-in', error) : '<div class="msg">Check your email for the sign-in link. It can take a minute to arrive.</div>';
    };
  }

  async function boot() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return loginView();
    try {
      const prof = await q(sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle(), 'Profile');
      me = prof || { email: session.user.email, role: 'family' };
    } catch (e) { app.innerHTML = fail('Profile', e); return; }
    who.innerHTML = `<span>${esc(me.email)} · ${esc(me.role)}</span><button class="btn link" id="so">Sign out</button>`;
    document.getElementById('so').onclick = async () => { await sb.auth.signOut(); location.reload(); };
    const tabs = me.role === 'coordinator' ? ['Overview','Log visit','Clients','Payments','Settings']
               : me.role === 'nurse' ? ['Log visit','Recent visits'] : ['My family'];
    tab = tab && tabs.includes(tab) ? tab : tabs[0];
    tabsEl.innerHTML = tabs.map(t => `<button role="tab" aria-selected="${t === tab}" data-t="${esc(t)}">${esc(t)}</button>`).join('');
    tabsEl.querySelectorAll('button').forEach(b => b.onclick = () => { tab = b.dataset.t; boot(); });
    app.innerHTML = '<p>Loading…</p>';
    try {
      if (tab === 'My family') await familyView();
      else if (tab === 'Log visit') await visitView();
      else if (tab === 'Recent visits' || tab === 'Overview') await overviewView();
      else if (tab === 'Clients') await clientsView();
      else if (tab === 'Payments') await paymentsView();
      else if (tab === 'Settings') await settingsView();
    } catch (e) { app.innerHTML = fail(e.where || 'Loading', e); }
  }

  // ---------- Family ----------
  async function familyView() {
    const clients = await q(sb.from('clients').select('*').order('full_name'), 'Clients');
    if (!clients.length) { app.innerHTML = '<div class="card"><h2>No family member linked yet</h2><p>Your email is not linked to anyone yet. Please contact the care coordinator.</p></div>'; return; }
    const visits = await q(sb.from('visits_with_alerts').select('*').order('visit_date'), 'Visits');
    const pays = await q(sb.from('payments').select('*').order('month', { ascending: false }), 'Payments');
    app.innerHTML = clients.map(c => {
      const vs = visits.filter(v => v.client_id === c.id);
      const last = vs[vs.length - 1];
      const bad = last ? (last.alerts || []) : [];
      const month = ymd(new Date()).slice(0, 7);
      const thisMonth = vs.filter(v => v.visit_date.slice(0, 7) === month);
      const cp = pays.filter(p => p.client_id === c.id);
      return `<div class="grid"><div class="card">
        <h2>${esc(c.full_name)}</h2><div class="mut">${esc(c.plan)} plan${c.area ? ' · ' + esc(c.area) : ''}${last ? ' · last visit ' + fmt(last.visit_date) : ''}</div>
        ${!last ? '<div class="okb">No visits recorded yet.</div>' : bad.length ? `<div class="banner">Last visit flagged: ${bad.map(esc).join(', ')}. The nurse lead has been told and will contact you.</div>` : '<div class="okb">All readings at the last visit were within the agreed limits.</div>'}
        ${last ? `<div class="tiles">${MEASURES.map(m => `<div class="tile ${bad.some(b => b.startsWith(m.n)) ? 'bad' : ''}"><span>${m.n}</span><b>${esc(last[m.k] ?? '–')}</b><span>${m.u}</span></div>`).join('')}</div>` : ''}
        <p class="mut small">${thisMonth.length} visit(s) this month, ${thisMonth.filter(v => (v.alerts || []).length).length} with an alert.</p>
      </div><div class="card"><h3>Blood pressure over recent visits</h3><svg class="bp" data-c="${esc(c.id)}" width="100%" height="220" role="img" aria-label="Blood pressure chart"></svg>
        <p class="mut small">Dark line systolic, light line diastolic.</p></div></div>
      <div class="card"><h3>Visit notes</h3><ul class="tl">${vs.slice().reverse().map(v => `<li class="${(v.alerts || []).length ? 'bad' : ''}"><small>${fmt(v.visit_date)}${v.nurse_name ? ' · ' + esc(v.nurse_name) : ''}</small>${esc(v.notes || 'Routine visit.')}${(v.alerts || []).length ? ' <span class="pill r">Alert</span>' : ''}</li>`).join('') || '<li>No visits yet.</li>'}</ul></div>
      ${cp.length ? `<div class="card"><h3>Payments</h3><div class="scroll"><table><thead><tr><th>Month</th><th>Due</th><th>Paid</th></tr></thead><tbody>${cp.map(p => `<tr><td>${esc(p.month.slice(0, 7))}</td><td>${ghs(p.amount_due)}</td><td>${ghs(p.amount_paid)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
    }).join('');
    document.querySelectorAll('svg.bp').forEach(svg => drawBP(svg, visits.filter(v => v.client_id === svg.dataset.c)));
  }

  function drawBP(svg, vs) {
    const draw = () => {
      const pts = vs.filter(v => v.sys != null).slice(-10), W = svg.clientWidth || 320, H = 220, p = 34, min = 60, max = 200;
      if (!pts.length) { svg.innerHTML = '<text x="10" y="30">No readings yet</text>'; return; }
      const x = i => p + (W - p - 10) * (pts.length < 2 ? 0 : i / (pts.length - 1));
      const y = v => H - 24 - (H - 40) * (Math.min(max, Math.max(min, v)) - min) / (max - min);
      const line = k => pts.filter(v => v[k] != null).map((v, i) => (i ? 'L' : 'M') + x(pts.indexOf(v)).toFixed(1) + ',' + y(v[k]).toFixed(1)).join('');
      svg.innerHTML = [80, 120, 160, 200].map(g => `<line x1="${p}" x2="${W - 10}" y1="${y(g)}" y2="${y(g)}" stroke="var(--line)"/><text x="2" y="${y(g) + 4}">${g}</text>`).join('') +
        `<path d="${line('dia')}" fill="none" stroke="#8fd3f4" stroke-width="3"/><path d="${line('sys')}" fill="none" stroke="var(--ink)" stroke-width="3"/>` +
        pts.map((v, i) => `<circle cx="${x(i)}" cy="${y(v.sys)}" r="5" fill="${(v.alerts || []).length ? '#ff6b4a' : 'var(--ink)'}"/>`).join('');
    };
    const ro = new ResizeObserver(draw); ro.observe(svg); draw();
  }

  // ---------- Nurse: log a visit ----------
  async function visitView(note) {
    const clients = await q(sb.from('clients').select('id,code,full_name,area').eq('active', true).order('full_name'), 'Clients');
    const opt = a => a.map(o => `<option>${o}</option>`).join('');
    app.innerHTML = `<div class="card"><h2>Log a visit</h2>${note || ''}
      ${clients.length ? `<form id="vf">
      <div class="row"><div><label for="cid">Client</label><select id="cid" required>${clients.map(c => `<option value="${esc(c.id)}">${esc(c.full_name)} (${esc(c.code)})</option>`).join('')}</select></div>
      <div><label for="vd">Visit date</label><input id="vd" type="date" value="${ymd(new Date())}" required></div>
      <div><label for="nn">Nurse name</label><input id="nn" value="${esc(me.full_name || '')}"></div></div>
      <div class="row">${MEASURES.map(m => `<div><label for="m-${m.k}">${m.n} (${m.u})</label><input id="m-${m.k}" type="number" step="any" inputmode="decimal"></div>`).join('')}</div>
      <div class="row"><div><label for="mt">Medicines taken</label><select id="mt">${opt(['Yes', 'No'])}</select></div>
      <div><label for="rf">Refill needed</label><select id="rf">${opt(['No', 'Yes'])}</select></div>
      ${['mood', 'appetite', 'sleep', 'mobility'].map(k => `<div><label for="w-${k}">${k[0].toUpperCase() + k.slice(1)}</label><select id="w-${k}">${opt(LEVELS)}</select></div>`).join('')}</div>
      <label for="nt">Notes for the family</label><textarea id="nt" rows="3"></textarea>
      <p><button class="btn" type="submit">Save visit</button></p></form>` : '<p>No clients yet. The coordinator adds clients first.</p>'}</div>`;
    const f = document.getElementById('vf'); if (!f) return;
    f.onsubmit = async e => {
      e.preventDefault();
      const g = id => document.getElementById(id).value;
      const row = { client_id: g('cid'), visit_date: g('vd'), nurse_name: g('nn') || null, meds_taken: g('mt') === 'Yes', refill_needed: g('rf') === 'Yes', notes: g('nt') || null };
      MEASURES.forEach(m => { const v = g('m-' + m.k); row[m.k] = v === '' ? null : Number(v); });
      ['mood', 'appetite', 'sleep', 'mobility'].forEach(k => row[k] = g('w-' + k));
      try {
        const ins = await q(sb.from('visits').insert(row).select('id').single(), 'Saving visit');
        const saved = await q(sb.from('visits_with_alerts').select('alerts').eq('id', ins.id).single(), 'Checking alerts');
        const a = saved.alerts || [];
        visitView(a.length ? `<div class="banner">Saved with an alert: ${a.map(esc).join(', ')}. Call the nurse lead now and tell the family today.</div>` : '<div class="okb">Visit saved. All readings are within the limits, and the family can see it now.</div>');
      } catch (err) { f.insertAdjacentHTML('beforebegin', fail(err.where, err)); }
    };
  }

  // ---------- Overview / recent visits ----------
  async function overviewView() {
    const clients = await q(sb.from('clients').select('id,code,full_name,plan,active').order('full_name'), 'Clients');
    const visits = await q(sb.from('visits_with_alerts').select('*').order('visit_date', { ascending: false }).limit(200), 'Visits');
    const name = id => clients.find(c => c.id === id)?.full_name || '';
    const month = ymd(new Date()).slice(0, 7);
    const vm = visits.filter(v => v.visit_date.slice(0, 7) === month);
    let head = '';
    if (me.role === 'coordinator') {
      const prices = await q(sb.from('plan_prices').select('*'), 'Prices');
      const price = p => prices.find(x => x.plan === p)?.price_ghs || 0;
      const active = clients.filter(c => c.active);
      const income = active.reduce((s, c) => s + Number(price(c.plan)), 0);
      head = `<div class="tiles" style="margin-bottom:20px">
        <div class="tile"><span>Active clients</span><b>${active.length}</b></div>
        <div class="tile"><span>Visits this month</span><b>${vm.length}</b></div>
        <div class="tile ${vm.some(v => (v.alerts || []).length) ? 'bad' : ''}"><span>Visits with alerts this month</span><b>${vm.filter(v => (v.alerts || []).length).length}</b></div>
        <div class="tile"><span>Monthly plan income</span><b>${ghs(income)}</b></div></div>`;
    }
    app.innerHTML = head + `<div class="card"><h2>Recent visits</h2><div class="scroll"><table><thead><tr><th>Date</th><th>Client</th><th>BP</th><th>Sugar</th><th>Oxygen</th><th>Status</th></tr></thead><tbody>
      ${visits.slice(0, 50).map(v => `<tr><td>${fmt(v.visit_date)}</td><td>${esc(name(v.client_id))}</td><td>${esc(v.sys ?? '–')}/${esc(v.dia ?? '–')}</td><td>${esc(v.sugar ?? '–')}</td><td>${esc(v.spo2 ?? '–')}</td><td>${(v.alerts || []).length ? `<span class="pill r">${(v.alerts).map(esc).join(', ')}</span>` : '<span class="pill g">Within limits</span>'}</td></tr>`).join('') || '<tr><td colspan="6">No visits yet.</td></tr>'}
      </tbody></table></div></div>`;
  }

  // ---------- Coordinator: clients ----------
  async function clientsView(note) {
    const clients = await q(sb.from('clients').select('*').order('full_name'), 'Clients');
    const fam = await q(sb.from('client_family').select('*'), 'Family emails');
    app.innerHTML = `<div class="card"><h2>Add a client</h2>${note || ''}<form id="cf">
      <div class="row"><div><label for="c-code">Client ID</label><input id="c-code" required placeholder="C001"></div>
      <div><label for="c-name">Full name</label><input id="c-name" required></div>
      <div><label for="c-area">Area or address</label><input id="c-area"></div>
      <div><label for="c-plan">Plan</label><select id="c-plan"><option>Basic</option><option>Plus</option></select></div>
      <div><label for="c-start">Start date</label><input id="c-start" type="date"></div></div>
      <div class="row"><div><label for="c-cond">Conditions</label><input id="c-cond"></div><div><label for="c-meds">Current medicines</label><input id="c-meds"></div></div>
      <label for="c-fam">Family emails (separate with commas)</label><input id="c-fam" placeholder="name@example.com, other@example.com">
      <div class="row"><div><label for="c-cons">Consent signed</label><select id="c-cons"><option>No</option><option>Yes</option></select></div><div><label for="c-cd">Consent date</label><input id="c-cd" type="date"></div></div>
      <p><button class="btn" type="submit">Add client</button></p></form></div>
      <div class="card"><h2>Clients</h2><div class="scroll"><table><thead><tr><th>ID</th><th>Name</th><th>Plan</th><th>Family emails</th><th>Consent</th><th>Active</th></tr></thead><tbody>
      ${clients.map(c => `<tr><td>${esc(c.code)}</td><td>${esc(c.full_name)}<br><span class="mut small">${esc(c.conditions || '')}</span></td><td>${esc(c.plan)}</td>
        <td>${fam.filter(f => f.client_id === c.id).map(f => esc(f.email)).join('<br>') || '<span class="pill r">None</span>'}
          <form class="addfam" data-c="${esc(c.id)}" style="margin-top:6px;display:flex;gap:6px"><input aria-label="Add family email" type="email" placeholder="Add email" required><button class="btn alt" type="submit">Add</button></form></td>
        <td>${c.consent_signed ? '<span class="pill g">Yes</span>' : '<span class="pill r">No</span>'}</td>
        <td><button class="btn alt toggle" data-c="${esc(c.id)}" data-a="${c.active}">${c.active ? 'Active' : 'Paused'}</button></td></tr>`).join('') || '<tr><td colspan="6">No clients yet.</td></tr>'}
      </tbody></table></div></div>`;
    const g = id => document.getElementById(id).value.trim();
    document.getElementById('cf').onsubmit = async e => {
      e.preventDefault();
      try {
        const c = await q(sb.from('clients').insert({ code: g('c-code'), full_name: g('c-name'), area: g('c-area') || null, plan: g('c-plan'), start_date: g('c-start') || null, conditions: g('c-cond') || null, medicines: g('c-meds') || null, consent_signed: g('c-cons') === 'Yes', consent_date: g('c-cd') || null }).select('id').single(), 'Adding client');
        const emails = g('c-fam').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
        if (emails.length) await q(sb.from('client_family').insert(emails.map(email => ({ client_id: c.id, email }))), 'Adding family emails');
        clientsView('<div class="okb">Client added.</div>');
      } catch (err) { e.target.insertAdjacentHTML('beforebegin', fail(err.where, err)); }
    };
    document.querySelectorAll('form.addfam').forEach(f => f.onsubmit = async e => {
      e.preventDefault();
      try { await q(sb.from('client_family').insert({ client_id: f.dataset.c, email: f.querySelector('input').value.trim().toLowerCase() }), 'Adding family email'); clientsView('<div class="okb">Family email added.</div>'); }
      catch (err) { f.insertAdjacentHTML('afterend', fail(err.where, err)); }
    });
    document.querySelectorAll('button.toggle').forEach(b => b.onclick = async () => {
      try { await q(sb.from('clients').update({ active: b.dataset.a !== 'true' }).eq('id', b.dataset.c), 'Updating client'); clientsView(); }
      catch (err) { b.insertAdjacentHTML('afterend', fail(err.where, err)); }
    });
  }

  // ---------- Coordinator: payments ----------
  async function paymentsView(note) {
    const clients = await q(sb.from('clients').select('id,code,full_name,plan').order('full_name'), 'Clients');
    const prices = await q(sb.from('plan_prices').select('*'), 'Prices');
    const pays = await q(sb.from('payments').select('*').order('month', { ascending: false }).limit(300), 'Payments');
    const name = id => clients.find(c => c.id === id)?.full_name || '';
    const due = id => prices.find(p => p.plan === clients.find(c => c.id === id)?.plan)?.price_ghs || 0;
    app.innerHTML = `<div class="card"><h2>Record a payment</h2>${note || ''}<form id="pf"><div class="row">
      <div><label for="p-c">Client</label><select id="p-c">${clients.map(c => `<option value="${esc(c.id)}">${esc(c.full_name)}</option>`).join('')}</select></div>
      <div><label for="p-m">Month paid for</label><input id="p-m" type="month" value="${ymd(new Date()).slice(0, 7)}" required></div>
      <div><label for="p-a">Amount paid (GH₵)</label><input id="p-a" type="number" step="any" required></div>
      <div><label for="p-d">Date paid</label><input id="p-d" type="date" value="${ymd(new Date())}"></div>
      <div><label for="p-x">Method</label><select id="p-x"><option>Card</option><option>Mobile money</option><option>Bank transfer</option><option>Cash</option></select></div></div>
      <p><button class="btn" type="submit">Save payment</button></p></form></div>
      <div class="card"><h2>Payments</h2><div class="scroll"><table><thead><tr><th>Month</th><th>Client</th><th>Due</th><th>Paid</th><th>Balance</th><th>Method</th></tr></thead><tbody>
      ${pays.map(p => { const b = Number(p.amount_due) - Number(p.amount_paid); return `<tr><td>${esc(p.month.slice(0, 7))}</td><td>${esc(name(p.client_id))}</td><td>${ghs(p.amount_due)}</td><td>${ghs(p.amount_paid)}</td><td>${b > 0 ? `<span class="pill r">${ghs(b)}</span>` : '<span class="pill g">Paid</span>'}</td><td>${esc(p.method || '')}</td></tr>`; }).join('') || '<tr><td colspan="6">No payments yet.</td></tr>'}
      </tbody></table></div></div>`;
    document.getElementById('pf').onsubmit = async e => {
      e.preventDefault();
      const g = id => document.getElementById(id).value;
      try {
        await q(sb.from('payments').insert({ client_id: g('p-c'), month: g('p-m') + '-01', amount_due: due(g('p-c')), amount_paid: Number(g('p-a')), date_paid: g('p-d') || null, method: g('p-x') }), 'Saving payment');
        paymentsView('<div class="okb">Payment saved.</div>');
      } catch (err) { e.target.insertAdjacentHTML('beforebegin', fail(err.where, err)); }
    };
  }

  // ---------- Coordinator: settings ----------
  async function settingsView(note) {
    const limits = await q(sb.from('alert_limits').select('*').order('measure'), 'Limits');
    const prices = await q(sb.from('plan_prices').select('*').order('plan'), 'Prices');
    const staff = await q(sb.from('profiles').select('*').order('email'), 'People');
    app.innerHTML = `${note || ''}<div class="grid"><div class="card"><h2>Alert limits</h2><p class="mut small">Agree these with the nurse lead. Leave a box empty for no limit.</p><form id="lf2">
      <div class="scroll"><table><thead><tr><th>Measure</th><th>Alert at or above</th><th>Alert below</th></tr></thead><tbody>
      ${limits.map(l => `<tr><td>${esc(l.label)}</td><td><input aria-label="${esc(l.label)} upper" data-m="${esc(l.measure)}" data-f="alert_at_or_above" type="number" step="any" value="${esc(l.alert_at_or_above ?? '')}"></td><td><input aria-label="${esc(l.label)} lower" data-m="${esc(l.measure)}" data-f="alert_below" type="number" step="any" value="${esc(l.alert_below ?? '')}"></td></tr>`).join('')}
      </tbody></table></div><p><button class="btn" type="submit">Save limits</button></p></form></div>
      <div class="card"><h2>Plan prices</h2><form id="pr">${prices.map(p => `<label for="pp-${esc(p.plan)}">${esc(p.plan)} (GH₵ a month)</label><input id="pp-${esc(p.plan)}" data-p="${esc(p.plan)}" type="number" step="any" value="${esc(p.price_ghs)}">`).join('')}
      <p><button class="btn" type="submit">Save prices</button></p></form></div></div>
      <div class="card"><h2>People and roles</h2><p class="mut small">Everyone who signs in starts as family. Make your nurses "nurse" here.</p><div class="scroll"><table><thead><tr><th>Email</th><th>Role</th></tr></thead><tbody>
      ${staff.map(s => `<tr><td>${esc(s.email)}</td><td><select class="role" data-id="${esc(s.id)}" aria-label="Role for ${esc(s.email)}">${['family', 'nurse', 'coordinator'].map(r => `<option ${r === s.role ? 'selected' : ''}>${r}</option>`).join('')}</select></td></tr>`).join('')}
      </tbody></table></div></div>`;
    document.getElementById('lf2').onsubmit = async e => {
      e.preventDefault();
      try {
        for (const l of limits) {
          const val = f => { const v = document.querySelector(`input[data-m="${l.measure}"][data-f="${f}"]`).value; return v === '' ? null : Number(v); };
          await q(sb.from('alert_limits').update({ alert_at_or_above: val('alert_at_or_above'), alert_below: val('alert_below') }).eq('measure', l.measure), 'Saving limits');
        }
        settingsView('<div class="okb">Limits saved.</div>');
      } catch (err) { e.target.insertAdjacentHTML('beforebegin', fail(err.where, err)); }
    };
    document.getElementById('pr').onsubmit = async e => {
      e.preventDefault();
      try {
        for (const i of e.target.querySelectorAll('input[data-p]')) await q(sb.from('plan_prices').update({ price_ghs: Number(i.value) }).eq('plan', i.dataset.p), 'Saving prices');
        settingsView('<div class="okb">Prices saved.</div>');
      } catch (err) { e.target.insertAdjacentHTML('beforebegin', fail(err.where, err)); }
    };
    document.querySelectorAll('select.role').forEach(s => s.onchange = async () => {
      try { await q(sb.from('profiles').update({ role: s.value }).eq('id', s.dataset.id), 'Changing role'); settingsView('<div class="okb">Role changed.</div>'); }
      catch (err) { s.insertAdjacentHTML('afterend', fail(err.where, err)); }
    });
  }

  sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') boot(); });
  boot();
})();
