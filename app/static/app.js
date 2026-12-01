const app = document.getElementById('app');
const idr = n => 'Rp ' + Number(n).toLocaleString('id-ID');
const day = s => new Date(s).toLocaleDateString([], {weekday: 'long', day: 'numeric', month: 'long'});
const time = s => new Date(s).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
const when = s => day(s) + ', ' + time(s);
const people = n => n + (n === 1 ? ' person' : ' people');
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Kept in this browser only. "bookings" maps id -> token (the customer's credential).
// "details" remembers which activity and time each one is for, which the booking API does not return.
function saved(key) {
  let data = {};
  try { data = JSON.parse(localStorage.getItem(key) || '{}'); } catch {}
  return {data, put(id, value) { data[id] = value; try { localStorage.setItem(key, JSON.stringify(data)); } catch {} }};
}
const tokens = saved('bookings');
const details = saved('details');
const slotInfo = new Map(); // slot id -> what the activity page last showed

async function api(path, opts = {}) {
  let r;
  try { r = await fetch(path, opts); } catch { throw new Error('Cannot reach the server. Check that it is running.'); }
  const body = await r.json().catch(() => null);
  if (!r.ok) {
    let d = body && body.detail;
    if (Array.isArray(d)) d = d.map(e => (e.loc || []).slice(1).join('.') + ': ' + e.msg).join('; ');
    throw new Error(d || 'Request failed (' + r.status + ')');
  }
  return body;
}
const authed = id => ({headers: {'X-Booking-Token': tokens.data[id] || ''}});

// Each navigation gets a number, so a slow response cannot draw over a newer page.
let page = 0;
let timers = [];
const show = html => { app.innerHTML = html; };
const every = (ms, fn) => timers.push(setInterval(fn, ms));
const loading = () => show('<div role="status" aria-label="Loading"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>');
const empty = (text, link = '') => `<div class="empty"><p>${text}</p>${link}</div>`;
const badge = status => `<span class="badge s-${status}">${status}</span>`;

function showError(message) {
  show(`<div class="empty"><p class="err" role="alert">${esc(message)}</p><button id="retry">Try again</button>
    <p><a class="back" href="#/">Back to activities</a></p></div>`);
  document.getElementById('retry').onclick = route;
}

async function home(me) {
  loading();
  const list = await api('/activities');
  if (me !== page) return;
  show('<h1>Find your next activity</h1><p class="muted">Pick an activity to see open times.</p>' +
    (list.length ? list.map(a => `<a class="card row" href="#/activity/${a.id}"><span><span class="title">${esc(a.name)}</span><br>
      <span class="muted">${esc(a.description)}</span></span><span class="chev">See times →</span></a>`).join('')
      : empty('No activities yet. Check back soon.')));
}

function slotCard(s) {
  const open = s.seats_available;
  const seats = open === 0 ? 'No seats left' : open <= 2 ? `Only ${open} left` : `${open} of ${s.capacity} seats left`;
  const info = `<span><span class="title">${time(s.starts_at)}</span><br><span class="muted">${idr(s.price_idr)} per person</span>
    <div class="meter" aria-hidden="true"><i style="width:${Math.round(100 * open / s.capacity)}%"></i></div>
    <span class="${open <= 2 ? 'low' : 'muted'}">${seats}</span></span>`;
  return open ? `<div class="card row">${info}<a class="btn" href="#/slot/${s.id}">Book</a></div>`
    : `<div class="card row">${info}<span class="badge s-full">Full</span></div>`;
}

async function activity(me, id) {
  loading();
  const key = encodeURIComponent(id);
  const [a, slots] = await Promise.all([api('/activities/' + key), api(`/activities/${key}/slots`)]);
  if (me !== page) return;
  const days = new Map();
  for (const s of slots) {
    slotInfo.set(s.id, {...s, name: a.name});
    days.set(day(s.starts_at), [...(days.get(day(s.starts_at)) || []), s]);
  }
  show(`<a class="back" href="#/">← All activities</a><h1>${esc(a.name)}</h1><p class="muted">${esc(a.description)}</p>` +
    (slots.length ? [...days].map(([label, list]) => `<h2>${label}</h2>${list.map(slotCard).join('')}`).join('')
      : empty('No upcoming times for this activity.')));
}

function bookForm(slotId) {
  const slot = slotInfo.get(slotId);
  // After a reload we no longer know the slot, so send the customer back to pick it again.
  if (!slot) { location.replace('#/'); return; }
  const max = Math.min(slot.seats_available, 50);
  const key = crypto.randomUUID(); // makes a double-click or retry safe on the server
  show(`<a class="back" href="#/activity/${slot.activity_id}">← Other times</a><h1>${esc(slot.name)}</h1>
  <p class="muted">${when(slot.starts_at)}</p>
  <form class="card" id="f">
    <label for="name">Name</label><input id="name" name="customer_name" required maxlength="160" autocomplete="name">
    <label for="wa">WhatsApp number</label><input id="wa" name="customer_whatsapp" type="tel" required placeholder="+62 812 3456 7890" autocomplete="tel">
    <label for="party">People (up to ${max})</label>
    <div class="stepper"><button type="button" class="secondary" data-step="-1" aria-label="One person fewer">−</button>
      <input id="party" name="party_size" type="number" min="1" max="${max}" value="1" required>
      <button type="button" class="secondary" data-step="1" aria-label="One person more">+</button></div>
    <div class="total"><span>Total</span><span id="tot"></span></div>
    <p class="err" id="e" role="alert"></p>
    <button class="wide" id="go">Hold my seats</button>
    <p class="muted">Your seats are held for a short time while you pay.</p>
  </form>`);
  const f = document.getElementById('f');
  const sync = () => {
    const n = Number(f.party_size.value) || 0;
    document.getElementById('tot').textContent = idr(slot.price_idr * n);
    f.querySelector('[data-step="-1"]').disabled = n <= 1;
    f.querySelector('[data-step="1"]').disabled = n >= max;
  };
  f.querySelectorAll('[data-step]').forEach(b => b.onclick = () => {
    f.party_size.value = Math.min(max, Math.max(1, (Number(f.party_size.value) || 0) + Number(b.dataset.step)));
    sync();
  });
  f.oninput = () => { f.customer_whatsapp.setCustomValidity(''); sync(); };
  sync();
  f.onsubmit = async ev => {
    ev.preventDefault();
    const phone = f.customer_whatsapp.value.replace(/[\s()-]/g, '');
    if (!/^\+?[0-9]{8,15}$/.test(phone)) {
      f.customer_whatsapp.setCustomValidity('Enter 8 to 15 digits, with an optional + in front.');
      f.reportValidity();
      return;
    }
    const button = document.getElementById('go');
    button.disabled = true; button.textContent = 'Holding your seats…';
    try {
      const b = await api(`/slots/${encodeURIComponent(slotId)}/bookings`, {method: 'POST',
        headers: {'Content-Type': 'application/json', 'Idempotency-Key': key},
        body: JSON.stringify({customer_name: f.customer_name.value.trim(), customer_whatsapp: phone,
          party_size: Number(f.party_size.value)})});
      tokens.put(b.id, b.access_token);
      details.put(b.id, {name: slot.name, starts_at: slot.starts_at});
      location.hash = '#/booking/' + b.id;
    } catch (e) {
      document.getElementById('e').textContent = e.message;
      button.disabled = false; button.textContent = 'Hold my seats';
    }
  };
}

const isLive = b => b.status === 'pending' && new Date(b.hold_expires_at) > new Date();

function countdown(until) {
  const s = Math.max(0, Math.floor((new Date(until) - new Date()) / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

async function booking(me, id) {
  if (!tokens.data[id]) {
    return show(empty('This booking is not saved on this device.', '<a class="back" href="#/">Back to activities</a>'));
  }
  loading();
  const path = '/bookings/' + encodeURIComponent(id);
  let drawn = '';
  let current;
  let changes = 0; // a poll that started before a cancel is out of date
  const draw = b => {
    const live = isLive(b);
    const snapshot = JSON.stringify([b, live]);
    if (snapshot === drawn) return; // redrawing for nothing would drop focus and close the dialog
    drawn = snapshot;
    const info = details.data[id];
    const notice = live ? `<p class="notice">Seats held for <b id="left">${countdown(b.hold_expires_at)}</b>. Pay to confirm.</p>`
      : b.status === 'pending' ? '<p class="notice">The hold has run out. These seats are no longer reserved.</p>'
      : b.status === 'confirmed' ? '<p class="notice">You are booked. See you there!</p>' : '';
    const canCancel = b.status === 'pending' || b.status === 'confirmed';
    show(`<a class="back" href="#/mine">← My bookings</a><div class="row"><h1>${esc(info ? info.name : 'Your booking')}</h1>${badge(b.status)}</div>
    ${info ? `<p class="muted">${when(info.starts_at)}</p>` : ''}${notice}
    <div class="card"><dl><dt>Name</dt><dd>${esc(b.customer_name)}</dd><dt>WhatsApp</dt><dd>${esc(b.customer_whatsapp)}</dd>
      <dt>Party</dt><dd>${people(b.party_size)}</dd><dt>Total</dt><dd>${idr(b.total_idr)}</dd><dt>Paid</dt><dd>${idr(b.paid_idr)}</dd>
      ${b.refund_due_idr ? `<dt class="err">Refund due</dt><dd class="err">${idr(b.refund_due_idr)}</dd>` : ''}</dl>
      <p class="muted">Reference ${esc(b.id.slice(0, 8).toUpperCase())}</p></div>
    <p class="err" id="e" role="alert"></p>
    ${live ? `<button class="wide" id="pay">Pay ${idr(b.total_idr - b.paid_idr)}</button>` : ''}
    ${canCancel ? `<button class="wide danger" id="cx">Cancel booking</button>
    <dialog id="ask" aria-labelledby="ask-title"><b id="ask-title">Cancel this booking?</b>
      <p class="muted">Your seats are released.${b.paid_idr ? ` ${idr(b.paid_idr)} becomes refund due.` : ''}</p>
      <div class="actions"><button class="secondary" id="cx-no">Keep booking</button><button class="danger" id="cx-yes">Cancel booking</button></div></dialog>` : ''}`);
    const fail = m => { document.getElementById('e').textContent = m; };
    const pay = document.getElementById('pay');
    if (pay) pay.onclick = async () => {
      pay.disabled = true;
      try { location.href = (await api(path + '/pay', {method: 'POST', ...authed(id)})).payment_url; }
      catch (e) { pay.disabled = false; fail(e.message); }
    };
    if (!canCancel) return;
    const dialog = document.getElementById('ask');
    document.getElementById('cx').onclick = () => dialog.showModal();
    document.getElementById('cx-no').onclick = () => dialog.close();
    document.getElementById('cx-yes').onclick = async () => {
      dialog.close();
      try { const after = await api(path + '/cancel', {method: 'POST', ...authed(id)}); changes++; current = after; if (me === page) draw(after); }
      catch (e) { fail(e.message); }
    };
  };

  current = await api(path, authed(id));
  if (me !== page) return;
  draw(current);
  every(1000, () => {
    const left = document.getElementById('left');
    if (left) left.textContent = countdown(current.hold_expires_at);
    if (current.status === 'pending' && !isLive(current)) draw(current);
  });
  let polling = false;
  every(5000, async () => {
    if (polling) return;
    polling = true;
    const before = changes;
    try {
      const next = await api(path, authed(id));
      if (me === page && before === changes) { current = next; draw(next); }
    } catch {} // a missed poll is retried; the page keeps what it has
    polling = false;
  });
}

async function mine(me) {
  const ids = Object.keys(tokens.data).reverse(); // newest first
  const none = empty('Nothing booked from this device yet.', '<a class="btn" href="#/">Explore activities</a>');
  if (!ids.length) return show('<h1>My bookings</h1>' + none);
  loading();
  let failed = 0;
  const rows = (await Promise.all(ids.map(id => api('/bookings/' + encodeURIComponent(id), authed(id))
    .catch(() => { failed++; return null; })))).filter(Boolean);
  if (me !== page) return;
  if (!rows.length) throw new Error('Could not load your bookings.');
  show('<h1>My bookings</h1>' + (failed ? `<p class="notice">${failed} saved booking(s) could not be loaded.</p>` : '') +
    rows.map(b => {
      const info = details.data[b.id];
      return `<a class="card row" href="#/booking/${b.id}"><span><span class="title">${esc(info ? info.name : b.customer_name)}</span><br>
        <span class="muted">${info ? when(info.starts_at) + ' · ' : ''}${people(b.party_size)} · ${idr(b.total_idr)}</span></span>${badge(b.status)}</a>`;
    }).join(''));
}

async function route() {
  const me = ++page;
  timers.forEach(clearInterval);
  timers = [];
  const [, name, arg] = location.hash.split('/');
  const onMine = name === 'mine' || name === 'booking';
  document.getElementById('nav-home').toggleAttribute('aria-current', !onMine);
  document.getElementById('nav-mine').toggleAttribute('aria-current', onMine);
  window.scrollTo(0, 0);
  try {
    if (name === 'activity') await activity(me, arg);
    else if (name === 'slot') bookForm(arg);
    else if (name === 'booking') await booking(me, arg);
    else if (name === 'mine') await mine(me);
    else await home(me);
  } catch (e) { if (me === page) showError(e.message); }
}
addEventListener('hashchange', route);
route();
