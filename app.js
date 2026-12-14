import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const SUPABASE_URL = 'https://inaztxmhckwcatootwls.supabase.co';
const SUPABASE_KEY = 'sb_publishable_5E7CgOXAoky6NPN-7h4SUA_22zYcXsk'; // publishable key, safe in the browser
const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

// Pay split rules: 5% booking to Amber, rest split 6 ways (5 members + band fund).
// Member shares round up to the nearest $5; the fund gets the balance, capped at $300.
const BOOKING_PCT = 0.05;
const PLAYERS = 5;
const FUND_CAP = 300;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const longDate = (s) => parseYmd(s).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

const state = {
  me: null,          // members row for the signed-in user
  members: [],
  blackouts: [],     // {id, member_email, day, note}
  family: [],        // family_birthdays: partners & kids {name, birthday 'MM-DD'}
  gigs: [],
  month: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  when: 'upcoming',
  status: 'all',
  tasks: [],         // {gig_id, task, value, done_by, done_at}
  fund: [],
  moneyView: 'payments',
  payFilter: 'open',
  fundDir: 'out',
  editing: null,
};

// Song vote state (see Song vote section)
const PLAY_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>';
const YT_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M14 4h6v6h-2V7.4l-7.3 7.3-1.4-1.4L16.6 6H14zM5 6h6v2H6v10h10v-5h2v7H4V6z" fill="currentColor"/></svg>';
const ytSearch = (s) => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(`${s.title.replace(/\s*\([^)]*version\)/i, '')} ${(s.artist || '').replace(/\s*\(.*$/, '')}`.trim());
const preview = { id: null, loading: false, audio: new Audio(), urls: {} };
preview.audio.preload = 'none';
preview.audio.addEventListener('ended', () => { preview.id = null; drawSongList(); });
preview.audio.addEventListener('error', () => { if (preview.id) { voteToast('That preview wouldn’t play.'); preview.id = null; drawSongList(); } });

const vote = {
  loaded: false, songs: [], votes: [], voters: [], as: null, tab: 'rock', busy: new Set(), timer: null,
  settings: { votes_per_genre: 30, cutoff: 3, voting_open: true, round: 1, rounds_total: 3, target: 25 },
  hidden: [], showHidden: false, allSongs: [],
};

/* ---------- Views ---------- */
const VIEWS = ['loading', 'login', 'view-calendar', 'view-gigs', 'view-gig', 'view-gig-form', 'view-account', 'view-money', 'view-songs', 'view-contacts'];
function show(id) {
  VIEWS.forEach((v) => { $(v).hidden = v !== id; });
  $('topbar').hidden = ['loading', 'login'].includes(id);
  const tab = id === 'view-contacts' ? 'contacts' : id === 'view-songs' ? 'songs' : id === 'view-calendar' ? 'calendar' : id === 'view-money' ? (state.moneyView === 'fund' ? 'fund' : 'money') : (id.startsWith('view-gig') ? 'gigs' : null);
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === tab));
  window.scrollTo(0, 0);
  setMenu(false);
  setAcctMenu(false);
  document.documentElement.style.setProperty('--topbar-h', $('topbar').offsetHeight + 'px');
  if (id !== 'view-songs') { stopVoteRefresh(); if (preview.id) { preview.audio.pause(); preview.id = null; } }
}
// Phone menu (tabs fold into a menu button next to the account icon)
function setMenu(open) {
  $('topbar').classList.toggle('menu-open', open);
  $('menu-btn').setAttribute('aria-expanded', String(open));
}
$('menu-btn').addEventListener('click', () => { setAcctMenu(false); setMenu(!$('topbar').classList.contains('menu-open')); });
// A link to a page here (e.g. #/songs) survives the sign-in round trip.
const NEXT_KEY = 'wpb-next';
try { if (/^#\/[a-z]/.test(location.hash)) localStorage.setItem(NEXT_KEY, location.hash); } catch (e) {}

/* ---------- Updates ----------
   Phones (and the home-screen shortcut) can reuse a saved copy of this page for ~10 min.
   Ask the server for the current build; if it's newer, load it from a fresh URL. */
async function checkForUpdate() {
  try {
    const mine = document.querySelector('meta[name="build"]').content;
    const res = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return;
    const { v } = await res.json();
    const tried = new URLSearchParams(location.search).get('v');
    if (v && v !== mine && v !== tried) location.replace(location.pathname + '?v=' + v + location.hash);
  } catch (e) { /* offline: keep going */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });

/* ---------- Auth ---------- */
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('email').value.trim().toLowerCase();
  const password = $('password').value;
  if (!password) { sendMagicLink(email); return; }
  const btn = $('login-btn');
  btn.disabled = true;
  $('login-msg').textContent = 'Signing in…';
  const { error } = await sb.auth.signInWithPassword({ email, password });
  btn.disabled = false;
  if (error) {
    $('login-msg').textContent = /invalid/i.test(error.message)
      ? "Email or password didn't match. No password yet? Use the email link."
      : 'Could not sign in: ' + error.message;
  } else {
    $('login-msg').textContent = '';
  }
});

$('magic-btn').addEventListener('click', () => {
  const email = $('email').value.trim().toLowerCase();
  if (!email) { $('login-msg').textContent = 'Enter your email first.'; $('email').focus(); return; }
  sendMagicLink(email);
});

async function sendMagicLink(email) {
  const btn = $('magic-btn');
  btn.disabled = true;
  $('login-msg').textContent = 'Sending…';
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: window.location.origin + window.location.pathname },
  });
  btn.disabled = false;
  if (error) {
    const notMember = /members list|Database error/i.test(error.message);
    $('login-msg').textContent = notMember
      ? "That email isn't on the band list. Use the email you gave Taylor."
      : /rate|limit/i.test(error.message)
        ? 'Too many sign-in emails right now. Try again in a few minutes.'
        : 'Could not send the link: ' + error.message;
  } else {
    $('login-msg').textContent = 'Check your email for the sign-in link. Open it on this device.';
  }
}

/* ---------- Account / password ---------- */
// Person icon in the top bar opens a small menu: Account settings / Sign out
function setAcctMenu(open) {
  $('acct-drop').hidden = !open;
  $('acct-btn').setAttribute('aria-expanded', String(open));
  $('acct-menu').classList.toggle('open', open);
  if (open && state.me) {
    $('acct-name').textContent = state.me.name || '';
    $('acct-mail').textContent = state.me.email || '';
  }
}
$('acct-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  const open = $('acct-drop').hidden;
  if (open) setMenu(false);
  setAcctMenu(open);
});
document.addEventListener('click', (e) => { if (!$('acct-menu').contains(e.target)) setAcctMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setAcctMenu(false); });
$('account-link').addEventListener('click', () => { setAcctMenu(false); location.hash = '#/account'; });
function renderAccount() {
  show('view-account');
  $('account-email').textContent = `Signed in as ${state.me.name} (${state.me.email})`;
  $('pw-username').value = state.me.email;
  $('password-msg').textContent = '';
}
$('password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('new-password').value;
  if (pw !== $('confirm-password').value) { $('password-msg').textContent = "Passwords don't match."; return; }
  if (pw.length < 8) { $('password-msg').textContent = 'Use at least 8 characters.'; return; }
  $('password-msg').textContent = 'Saving…';
  const { error } = await sb.auth.updateUser({ password: pw });
  if (error) {
    $('password-msg').textContent = /reauth|recent/i.test(error.message)
      ? 'For security, sign out, sign back in with an email link, then set your password right away.'
      : "Couldn't save: " + error.message;
    return;
  }
  // Don't clear the fields right away: iPhone/Safari reads them to offer "Save Password".
  $('password-msg').textContent = 'Password saved. If your phone offers to save it, tap Save. Then you can sign in with Face ID.';
  setTimeout(() => { $('new-password').value = ''; $('confirm-password').value = ''; }, 3000);
});

$('signout').addEventListener('click', async () => {
  setAcctMenu(false);
  await sb.auth.signOut();
  state.me = null;
  show('login');
});

async function boot(session) {
  if (!session) { show('login'); return; }
  show('loading');
  const email = (session.user.email || '').toLowerCase();
  const [m, b, g, t, f, fam] = await Promise.all([
    sb.from('members').select('*').order('sort'),
    sb.from('blackouts').select('id, member_email, day, note'),
    sb.from('gigs').select('*').order('gig_date'),
    sb.from('gig_tasks').select('*'),
    sb.from('fund_entries').select('*').order('entry_date'),
    sb.from('family_birthdays').select('name, birthday'),
  ]);
  const err = m.error || b.error || g.error || t.error || f.error;
  if (err) {
    $('loading').innerHTML = `<p class="muted">Something went wrong loading the site. ${esc(err.message)}</p>`;
    return;
  }
  state.me = m.data.find((x) => x.email === email);
  state.members = m.data.filter((x) => x.role !== 'voter'); // song-vote-only logins stay out of band features
  if (!state.me) {
    await sb.auth.signOut();
    show('login');
    $('login-msg').textContent = "That email isn't on the band list.";
    return;
  }
  state.blackouts = b.data;
  state.gigs = g.data;
  state.tasks = t.data;
  state.fund = f.data;
  state.family = fam.error ? [] : fam.data;
  document.body.classList.toggle('is-admin', state.me.role === 'admin');
  document.body.classList.toggle('is-voter', state.me.role === 'voter');
  checkForUpdate();
  try {
    const next = localStorage.getItem(NEXT_KEY);
    localStorage.removeItem(NEXT_KEY);
    if (next && next !== location.hash) { history.replaceState(null, '', next); }
  } catch (e) {}
  document.querySelectorAll('.admin-only').forEach((el) => { el.hidden = state.me.role !== 'admin'; });
  route();
}

let booted = false;
sb.auth.onAuthStateChange((event, session) => {
  if (event === 'SIGNED_OUT') { booted = false; show('login'); return; }
  if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') {
    if (booted && event === 'SIGNED_IN') return;
    booted = !!session;
    // Clean auth params out of the address bar
    if (location.hash.includes('access_token') || location.search.includes('code=')) {
      history.replaceState(null, '', location.pathname);
    }
    setTimeout(() => boot(session), 0);
  }
});

/* ---------- Routing ---------- */
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  if (h === 'account') { renderAccount(); return; }
  if (h === 'songs' || state.me.role === 'voter') { renderSongs(); return; }
  if (h.startsWith('gig/')) { renderGig(h.slice(4)); return; }
  if (h === 'gigs') { renderGigs(); return; }
  if (h === 'contacts') { renderContacts(); return; }
  if (h === 'payments' || h === 'money') { state.moneyView = 'payments'; renderMoney(); return; }
  if (h === 'fund') { state.moneyView = 'fund'; renderMoney(); return; }
  if (h === 'new-gig' && state.me.role === 'admin') { openGigForm(null); return; }
  renderCalendar();
}
window.addEventListener('hashchange', () => { if (state.me) route(); });
document.querySelectorAll('.tab[data-view]').forEach((t) => t.addEventListener('click', () => {
  setMenu(false);
  location.hash = { gigs: '#/gigs', money: '#/payments', fund: '#/fund', contacts: '#/contacts', songs: '#/songs' }[t.dataset.view] || '#/';
}));

/* ---------- Holidays & birthdays ---------- */
const holidayCache = {};
function nthWeekday(y, m, dow, n) { // n-th (1-based) weekday of month; n = -1 for last
  if (n > 0) { const d = new Date(y, m, 1); d.setDate(1 + ((dow - d.getDay() + 7) % 7) + (n - 1) * 7); return d; }
  const d = new Date(y, m + 1, 0); d.setDate(d.getDate() - ((d.getDay() - dow + 7) % 7)); return d;
}
function easter(y) { // Anonymous Gregorian algorithm
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31) - 1, day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month, day);
}
function holidaysFor(y) {
  if (holidayCache[y]) return holidayCache[y];
  const list = [
    [new Date(y, 0, 1), "New Year's Day"],
    [nthWeekday(y, 0, 1, 3), 'MLK Day'],
    [new Date(y, 1, 14), "Valentine's Day"],
    [nthWeekday(y, 1, 1, 3), "Presidents' Day"],
    [new Date(y, 2, 17), "St. Patrick's Day"],
    [easter(y), 'Easter'],
    [nthWeekday(y, 4, 0, 2), "Mother's Day"],
    [nthWeekday(y, 4, 1, -1), 'Memorial Day'],
    [nthWeekday(y, 5, 0, 3), "Father's Day"],
    [new Date(y, 6, 4), 'Independence Day'],
    [nthWeekday(y, 8, 1, 1), 'Labor Day'],
    [new Date(y, 9, 31), 'Halloween'],
    [nthWeekday(y, 10, 4, 4), 'Thanksgiving'],
    [new Date(y, 11, 24), 'Christmas Eve'],
    [new Date(y, 11, 25), 'Christmas Day'],
    [new Date(y, 11, 31), "New Year's Eve"],
  ];
  const map = {};
  list.forEach(([d, name]) => { (map[ymd(d)] ||= []).push(name); });
  return (holidayCache[y] = map);
}
const holidaysOn = (day) => holidaysFor(Number(day.slice(0, 4)))[day] || [];
// Names with a birthday on this day: band members, Amber, and family (partners & kids)
const birthdaysOn = (day) => [...state.members, ...state.family].filter((m) => m.birthday && m.birthday === day.slice(5)).map((m) => m.name);

/* ---------- Calendar ---------- */
const memberByEmail = (e) => state.members.find((m) => m.email === e);
const outsOn = (day) => state.blackouts.filter((b) => b.day === day);
const gigsOn = (day) => state.gigs.filter((g) => g.gig_date === day);

function renderCalendar() {
  show('view-calendar');
  const first = state.month;
  $('month-title').innerHTML = `${first.toLocaleDateString('en-US', { month: 'long' })} <span>${first.getFullYear()}</span>`;
  const start = new Date(first); start.setDate(1 - first.getDay());
  const today = ymd(new Date());
  let html = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    if (i >= 35 && d.getMonth() !== first.getMonth()) break;
    const key = ymd(d);
    const outs = outsOn(key).filter((o) => (memberByEmail(o.member_email) || {}).plays);
    const gigs = gigsOn(key);
    const mine = outs.some((o) => o.member_email === state.me.email);
    const cls = ['day', d.getMonth() !== first.getMonth() && 'other', key === today && 'today', (d.getDay() === 5 || d.getDay() === 6) && 'we', key < today && 'past'].filter(Boolean).join(' ');
    const initials = outs.map((o) => { const m = memberByEmail(o.member_email); return m ? m.initials : '?'; });
    html += `<button class="${cls}" data-day="${key}" aria-label="${esc(longDate(key))}">
      <span class="num">${d.getDate()}</span>
      ${gigs.map((g) => `<span class="ev ${g.act === 'mm' ? 'mm' : 'gig'}">${esc(g.venue)}</span>`).join('')}
      ${outs.length ? `<span class="ev out${mine ? ' me' : ''}">${esc(initials.join(' '))}</span>` : ''}
      ${holidaysOn(key).map((h) => `<span class="daytag">${esc(h)}</span>`).join('')}
      ${birthdaysOn(key).map((n) => `<span class="daytag">🎂 ${esc(n)}</span>`).join('')}
    </button>`;
  }
  $('cal-grid').innerHTML = html;
  $('legend').innerHTML = state.members.filter((m) => m.plays).map((m) => `<span><b class="av">${esc(m.initials)}</b>${esc(m.name)}</span>`).join('');
  renderOpenDates();
}

// Open weekends: one line per Fri/Sat weekend, grouped by month. Shows weekends where at least one night is open.
function renderOpenDates() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const end = new Date(d); end.setMonth(end.getMonth() + 6);
  const playerEmails = new Set(state.members.filter((m) => m.plays).map((m) => m.email));
  const isOpen = (key) => !outsOn(key).some((o) => playerEmails.has(o.member_email)) && !gigsOn(key).length;
  // Start at this week's Friday (or last Friday if today is Saturday, so tonight still shows)
  const fri = new Date(d); fri.setDate(fri.getDate() + ((5 - fri.getDay() + 7) % 7) - (d.getDay() === 6 ? 7 : 0));
  const weeks = [];
  for (; fri <= end; fri.setDate(fri.getDate() + 7)) {
    const sat = new Date(fri); sat.setDate(sat.getDate() + 1);
    const nights = [fri, sat].map((x) => ({ key: ymd(x), day: x.getDay(), past: x < d }));
    nights.forEach((n) => { n.open = !n.past && isOpen(n.key); });
    if (nights.some((n) => n.open)) weeks.push({ fri: new Date(fri), sat, nights });
  }
  if (!weeks.length) { $('open-dates').innerHTML = '<span class="muted small">No open weekends in the next 6 months.</span>'; return; }
  let html = '', lastMonth = '';
  weeks.forEach((w) => {
    const mo = `${w.fri.toLocaleDateString('en-US', { month: 'long' })} ${w.fri.getFullYear()}`;
    if (mo !== lastMonth) { html += `<div class="wk-month">${mo}</div>`; lastMonth = mo; }
    const range = w.fri.getMonth() === w.sat.getMonth()
      ? `${MONTHS[w.fri.getMonth()]} ${w.fri.getDate()}–${w.sat.getDate()}`
      : `${MONTHS[w.fri.getMonth()]} ${w.fri.getDate()} – ${MONTHS[w.sat.getMonth()]} ${w.sat.getDate()}`;
    const both = w.nights.every((n) => n.open);
    html += `<div class="wk-row">
      <span class="wk-date">${range}</span>
      <span class="wk-nights">${w.nights.map((n) => n.open
        ? `<button class="night open" data-jump="${n.key}">${DOW[n.day]}</button>`
        : `<button class="night taken" data-jump="${n.key}" ${n.past ? 'disabled' : ''}>${DOW[n.day]}</button>`).join('')}</span>
      <span class="wk-tag ${both ? 'both' : ''}">${both ? 'Both open' : (w.nights[0].open ? 'Fri only' : 'Sat only')}</span>
    </div>`;
  });
  $('open-dates').innerHTML = html;
}

$('prev-month').addEventListener('click', () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1); renderCalendar(); });
$('next-month').addEventListener('click', () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1); renderCalendar(); });
$('today-month').addEventListener('click', () => { const n = new Date(); state.month = new Date(n.getFullYear(), n.getMonth(), 1); renderCalendar(); });
$('cal-grid').addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (b) openDay(b.dataset.day); });
$('open-dates').addEventListener('click', (e) => { const b = e.target.closest('[data-jump]'); if (b) openDay(b.dataset.jump); });

/* ---------- Day sheet ---------- */
function openDay(day) {
  $('sheet-title').textContent = longDate(day);
  const outs = outsOn(day);
  const isAdmin = state.me.role === 'admin';
  const gigs = gigsOn(day);
  const flags = [...holidaysOn(day), ...birthdaysOn(day).map((n) => `🎂 ${n}'s birthday`)];
  let html = flags.length ? `<div class="flags">${flags.map((f) => `<span class="chip">${esc(f)}</span>`).join('')}</div>` : '';
  html += gigs.map((g) => `<a class="gigbox${g.act === 'mm' ? ' mm' : ''}" href="#/gig/${g.id}" data-close>
      <span class="gb-k">${g.act === 'mm' ? 'Matt Mueller show' : 'Gig booked'}</span>
      <span class="gb-v">${esc(g.venue)}${g.city ? ' · ' + esc(g.city) : ''}</span></a>`).join('');
  const people = state.members.filter((m) => m.plays); // booking-only members (Amber) aren't listed
  html += people.map((m) => {
    const o = outs.find((x) => x.member_email === m.email);
    const canEdit = m.email === state.me.email || isAdmin;
    return `<div class="who">
      <div><div>${esc(m.name)}${m.email === state.me.email ? ' (you)' : ''}</div>
        <div class="st ${o ? 'out' : 'in'}"><i></i>${o ? "Can't play" : 'Available'}</div></div>
      ${canEdit ? `<button class="toggle" data-toggle="${esc(m.email)}">${o ? 'Mark available' : "Mark can't play"}</button>` : ''}
    </div>`;
  }).join('');
  $('sheet-body').innerHTML = html;
  $('sheet-body').dataset.day = day;
  $('day-sheet').hidden = false;
  $('sheet-backdrop').hidden = false;
}
function closeSheet() { $('day-sheet').hidden = true; $('sheet-backdrop').hidden = true; }
$('sheet-backdrop').addEventListener('click', closeSheet);
$('sheet-body').addEventListener('click', async (e) => {
  if (e.target.closest('[data-close]')) { closeSheet(); return; }
  const t = e.target.closest('[data-toggle]');
  if (!t) return;
  const email = t.dataset.toggle;
  const day = $('sheet-body').dataset.day;
  t.disabled = true;
  const existing = state.blackouts.find((b) => b.member_email === email && b.day === day);
  if (existing) {
    const { error } = await sb.from('blackouts').delete().eq('id', existing.id);
    if (!error) state.blackouts = state.blackouts.filter((b) => b.id !== existing.id);
    else alertErr(error);
  } else {
    const { data, error } = await sb.from('blackouts').insert({ member_email: email, day }).select('id, member_email, day, note').single();
    if (!error) state.blackouts.push(data);
    else alertErr(error);
  }
  openDay(day);
  renderCalendar();
});
function alertErr(error) { console.error(error); $('sheet-body').insertAdjacentHTML('afterbegin', `<p class="alert">Couldn't save: ${esc(error.message)}</p>`); }

/* ---------- Gig checklist ---------- */
const CHECKLIST = [
  { key: 'contract', label: 'Contract signed', phase: 'pre' },
  { key: 'deposit', label: 'Deposit received (or waived)', phase: 'pre' },
  { key: 'w9', label: 'W9 sent', phase: 'pre', optional: true },
  { key: 'gcal', label: 'Added to Google Calendar', phase: 'pre', seasonal: { summer: [-1, '10-01'], off: [0, '03-01'] } },
  { key: 'fbevent', label: 'Facebook event created', phase: 'pre', seasonal: { summer: [0, '03-01'], off: [0, '08-01'] } },
  { key: 'paid', label: 'Paid in full', phase: 'post' },
  { key: 'thanks', label: 'Thank-you / review request sent', phase: 'post' },
];
const taskDone = (gigId, key) => state.tasks.find((t) => t.gig_id === gigId && t.task === key);
const isPast = (g) => g.gig_date < ymd(new Date());
// Some steps are done by season, so they aren't due until a start date. seasonal: { summer: [yearOffset, 'MM-DD'], off: [...] }.
// Summer = May–Oct; off-season = Nov–Apr, counted from the Nov/Dec year (a Jan–Apr gig belongs to the season that began the year before).
//   Facebook event: summer from Mar 1 of the gig year; off-season from Aug 1.
//   Google Calendar: summer from Oct 1 of the year before; off-season from Mar 1.
function seasonStart(g, c) {
  const y = Number(g.gig_date.slice(0, 4)), m = Number(g.gig_date.slice(5, 7));
  const summer = m >= 5 && m <= 10;
  const [off, md] = summer ? c.seasonal.summer : c.seasonal.off;
  const base = summer || m >= 11 ? y : y - 1;
  return `${base + off}-${md}`;
}
const notDueYet = (g, c) => !!c.seasonal && ymd(new Date()) < seasonStart(g, c) && !taskDone(g.id, c.key);
// Upcoming gigs are judged on the pre-gig list; past gigs on everything.
function progress(g) {
  const items = CHECKLIST.filter((c) => !c.optional && !notDueYet(g, c) && (isPast(g) || c.phase === 'pre'));
  const extras = g.extra_tasks || [];
  const done = items.filter((c) => taskDone(g.id, c.key)).length + extras.filter((x) => x.done).length;
  const total = items.length + extras.length;
  return { done, total, complete: done === total, label: isPast(g) ? 'Pre + post' : 'Pre-gig' };
}
function checklistSection(g, phase, title) {
  const items = CHECKLIST.filter((c) => c.phase === phase);
  const req = items.filter((c) => !c.optional && !notDueYet(g, c));
  const extras = phase === 'pre' ? (g.extra_tasks || []) : [];
  const done = req.filter((c) => taskDone(g.id, c.key)).length + extras.filter((x) => x.done).length;
  const total = req.length + extras.length;
  const complete = done === total;
  const admin = state.me.role === 'admin';
  return `<div class="card checklist"><div class="section-head"><h3 class="display sm">${title}</h3><span class="status-tag ${complete ? 'done' : ''}">${complete ? 'Complete' : `${done}/${total}`}</span></div>
    ${phase === 'post' && !isPast(g) ? '<p class="muted small" style="margin-bottom:6px">For after the show.</p>' : ''}
    ${items.map((c) => { const t = taskDone(g.id, c.key); const who = t && memberByEmail(t.done_by);
      if (c.key === 'deposit') return depositRow(g, c, t, who);
      if (notDueYet(g, c)) { const later = `<button class="check-row later" data-task="${c.key}" data-gig="${g.id}"><span class="box">–</span><span class="ct"><span>${esc(c.label)}</span><span class="muted small">Starts ${new Date(seasonStart(g, c) + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span></span></button>`; const ql = quickLink(g, c.key); return ql ? `<div class="extra-wrap">${later}${ql}</div>` : later; }
      const row = `<button class="check-row ${t ? 'checked' : ''}" data-task="${c.key}" data-gig="${g.id}"><span class="box">${t ? '✓' : ''}</span><span class="ct"><span>${esc(c.label)}${c.optional ? ' <em class="muted">(if needed)</em>' : ''}</span>${t ? `<span class="muted small">${t.value ? esc(VALUE_LABEL[t.value]) + ' · ' : ''}${esc(who ? who.name : 'Someone')} · ${new Date(t.done_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>` : ''}</span></button>`;
      const link = quickLink(g, c.key);
      return link ? `<div class="extra-wrap">${row}${link}</div>` : row; }).join('')}
    ${extras.map((x) => { const who = x.by && memberByEmail(x.by); const adder = x.added_by && memberByEmail(x.added_by);
      const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const added = x.added_by ? `Added by ${esc(adder ? adder.name : 'Someone')} · ${day(x.added_at)}` : '';
      const sub = x.done ? `${esc(who ? who.name : 'Someone')} · ${day(x.at)}${added ? ' · ' + added.charAt(0).toLowerCase() + added.slice(1) : ''}` : added;
      return `<div class="extra-wrap"><button class="check-row ${x.done ? 'checked' : ''}" data-extra="${esc(x.id)}" data-gig="${g.id}" ${admin ? '' : 'disabled'}><span class="box">${x.done ? '✓' : ''}</span><span class="ct"><span>${esc(x.label)}</span>${sub ? `<span class="muted small">${sub}</span>` : ''}</span></button>${admin ? `<button class="mini del" data-extra-rm="${esc(x.id)}" data-gig="${g.id}" aria-label="Remove item">×</button>` : ''}</div>`; }).join('')}
    ${phase === 'pre' && admin ? `<form class="extra-add" data-gig="${g.id}"><input type="text" maxlength="120" placeholder="Add an item, e.g. Get insurance" aria-label="New checklist item"><button class="mini" type="submit">Add</button></form>` : ''}
  </div>`;
}

// Deposit row: pick Received or Waived (and switch/undo later) instead of a plain checkbox.
function depositRow(g, c, t, who) {
  const v = t && (t.value || 'received');
  const b = (act, text) => `<button class="mini" data-dep="${act}" data-gig="${g.id}">${text}</button>`;
  const actions = !t ? b('received', 'Received') + b('waived', 'Waived')
    : (v === 'waived' ? b('received', 'Mark received') : b('waived', 'Mark waived')) + b('clear', 'Undo');
  return `<div class="check-row dep-row ${t ? 'checked' : ''}"><span class="box">${t ? '✓' : ''}</span><span class="ct"><span>Deposit received or waived</span>${t ? `<span class="muted small">${esc(VALUE_LABEL[v])} · ${esc(who ? who.name : 'Someone')} · ${new Date(t.done_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>` : ''}</span><span class="dep-actions">${actions}</span></div>`;
}

// Quick links next to checklist steps: a pre-filled Google Calendar event, and the band's Facebook events page.
const FB_EVENTS_URL = 'https://www.facebook.com/events?source=46&action_history=null';
function gigTimes(g) {
  const m = (g.set_times || '').match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?\s*[–-]\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/i);
  if (!m) return null;
  const to24 = (h, ap) => (Number(h) % 12) + (ap.toUpperCase() === 'PM' ? 12 : 0);
  const sh = to24(m[1], m[3] || m[6]), eh = to24(m[4], m[6]);
  const start = parseYmd(g.gig_date); start.setHours(sh, Number(m[2] || 0));
  const end = parseYmd(g.gig_date); end.setHours(eh, Number(m[5] || 0));
  if (end <= start) end.setDate(end.getDate() + 1);
  return [start, end];
}
function gcalUrl(g) {
  const f = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  const t = gigTimes(g);
  let dates;
  if (t) dates = `${f(t[0])}/${f(t[1])}`;
  else { const d = parseYmd(g.gig_date), n = parseYmd(g.gig_date); n.setDate(n.getDate() + 1); dates = `${f(d).slice(0, 8)}/${f(n).slice(0, 8)}`; }
  // authuser opens it in the band's booking Google account, even when a personal account is signed in too.
  const q = new URLSearchParams({ action: 'TEMPLATE', text: g.venue, dates, ctz: 'America/Chicago', location: g.address || g.city || '', authuser: 'booking@whiskeypeddlerband.com' });
  return `https://calendar.google.com/calendar/render?${q}`;
}
function quickLink(g, key) {
  if (key === 'gcal') return `<a class="mini quick-link" href="${esc(gcalUrl(g))}" target="_blank" rel="noopener">Add to Calendar ↗</a>`;
  if (key === 'fbevent') return `<a class="mini quick-link" href="${FB_EVENTS_URL}" target="_blank" rel="noopener">Open Facebook ↗</a>`;
  return '';
}

/* ---------- Gigs ---------- */
function conflictsFor(g) {
  return outsOn(g.gig_date).map((o) => memberByEmail(o.member_email)).filter((m) => m && m.plays);
}

function renderGigs() {
  show('view-gigs');
  const today = ymd(new Date());
  const base = state.when === 'upcoming'
    ? state.gigs.filter((g) => g.gig_date >= today)
    : state.gigs.filter((g) => g.gig_date < today).reverse();
  const tracked = base.filter((g) => g.act !== 'mm' && !g.archived); // Matt Mueller shows and archived gigs are info only
  const counts = { all: base.length, pending: tracked.filter((g) => !progress(g).complete).length };
  counts.complete = tracked.length - counts.pending;
  document.querySelectorAll('.pill-btn[data-status]').forEach((b) => {
    b.classList.toggle('active', b.dataset.status === state.status);
    b.querySelector('span').textContent = counts[b.dataset.status];
  });
  const list = state.status === 'all' ? base : tracked.filter((g) => (state.status === 'complete') === progress(g).complete);
  let lastYear = null;
  $('gig-list').innerHTML = list.length ? list.map((g) => {
    const d = parseYmd(g.gig_date);
    const yr = g.gig_date.slice(0, 4);
    const yearHead = yr !== lastYear ? `<h3 class="display sm year-head">${yr}</h3>` : '';
    lastYear = yr;
    const c = conflictsFor(g);
    return `${yearHead}<a class="gig-row" href="#/gig/${g.id}" style="text-decoration:none;color:inherit">
      <div class="datebox${g.act === 'mm' ? ' mm' : ''}"><div class="mo">${MONTHS[d.getMonth()]}</div><div class="dd">${d.getDate()}</div><div class="dw">${DOW[d.getDay()]}</div></div>
      <div>${g.act === 'mm' ? '<div class="act-label">Matt Mueller</div>' : ''}<div class="venue">${esc(g.venue)}</div><div class="muted small">${esc(g.city || '')}${g.set_times ? ' · ' + esc(g.set_times) : ''}</div>
      ${[...holidaysOn(g.gig_date), ...birthdaysOn(g.gig_date).map((n) => `🎂 ${n}`)].map((f) => `<span class="daytag inline">${esc(f)}</span>`).join('')}
      ${g.act === 'mm' ? '' : g.archived ? '<span class="tag">Archived</span>' : (() => { const pr = progress(g); return `<div class="prog ${pr.complete ? 'done' : ''}"><span class="bar"><i style="width:${Math.round(pr.done / pr.total * 100)}%"></i></span>${pr.complete ? 'Complete' : `${pr.label} ${pr.done}/${pr.total}`}</div>`; })()}
      ${c.length ? `<span class="warn">${c.map((m) => esc(m.name)).join(', ')} marked out</span>` : ''}</div>
    </a>`;
  }).join('') : `<div class="empty">${state.status !== 'all' ? `No ${state.status} gigs here.` : state.when === 'upcoming' ? 'No upcoming gigs yet.' : 'No past gigs.'}${state.me.role === 'admin' && state.when === 'upcoming' ? '<br>Tap “Add gig” to create one.' : ''}</div>`;
}
document.querySelectorAll('.seg-btn[data-when]').forEach((b) => b.addEventListener('click', () => {
  state.when = b.dataset.when;
  document.querySelectorAll('.seg-btn[data-when]').forEach((x) => x.classList.toggle('active', x === b));
  renderGigs();
}));
document.querySelectorAll('.pill-btn[data-status]').forEach((b) => b.addEventListener('click', () => {
  state.status = b.dataset.status;
  renderGigs();
}));
$('new-gig').addEventListener('click', () => { location.hash = '#/new-gig'; });
$('back-to-gigs').addEventListener('click', () => { location.hash = '#/gigs'; });

export function paySplit(gross) {
  const g = Number(gross) || 0;
  const booking = Math.round(g * BOOKING_PCT * 100) / 100;
  const net = g - booking;
  let share = Math.ceil(net / (PLAYERS + 1) / 5) * 5;
  if (share * PLAYERS > net) share = Math.floor(net / PLAYERS / 5) * 5; // tiny gigs: never pay out more than the net
  let fund = Math.round((net - share * PLAYERS) * 100) / 100;
  if (fund > FUND_CAP) {
    const extra = fund - FUND_CAP;
    share = Math.floor((share + extra / PLAYERS) * 100) / 100;
    fund = Math.round((net - share * PLAYERS) * 100) / 100;
  }
  return { gross: g, booking, net, share, fund };
}

function renderSetlist(text) {
  if (!text || !text.trim()) return '<p class="muted">No set list yet.</p>';
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/).map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean)).filter((b) => b.length);
  return blocks.map((lines, i) => {
    let title = `Set ${i + 1}`;
    if (/^set\b/i.test(lines[0]) && lines.length > 1) title = lines.shift();
    return `<div class="set"><h4>${esc(title)}</h4><ol>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ol></div>`;
  }).join('');
}

function renderGig(id) {
  const g = state.gigs.find((x) => x.id === id);
  if (!g) { location.hash = '#/gigs'; return; }
  show('view-gig');
  const c = conflictsFor(g);
  const isMM = g.act === 'mm';
  const noTrack = isMM || !!g.archived; // no checklists or pay split (archived gigs still keep contract/payment files)
  const p = g.gross_pay != null && !noTrack ? paySplit(g.gross_pay) : null;
  const fact = (k, v, full) => v ? `<div class="fact${full ? ' full' : ''}"><div class="k">${k}</div><div>${v}</div></div>` : '';
  const amber = state.members.find((m) => m.role === 'admin' && !m.plays);
  $('gig-detail').innerHTML = `
    <div class="detail-head"><div class="when">${esc(longDate(g.gig_date))}${[...holidaysOn(g.gig_date), ...birthdaysOn(g.gig_date).map((n) => `🎂 ${n}'s birthday`)].map((f) => ' · ' + esc(f)).join('')}</div>
      ${isMM ? '<div class="act-label">Matt Mueller show</div>' : ''}<h2 class="display">${esc(g.venue)}</h2>${g.city ? `<div class="muted">${esc(g.city)}</div>` : ''}</div>
    ${c.length ? `<div class="alert">Heads up: ${c.map((m) => esc(m.name)).join(', ')} marked this date as can't play.</div>` : ''}
    <div class="facts">
      ${fact('Load-in', esc(g.load_in))}
      ${fact('Set times', esc(g.set_times))}
      ${fact('Address', g.address ? `<a href="https://maps.google.com/?q=${encodeURIComponent(g.address)}" target="_blank" rel="noopener">${esc(g.address)}</a>` : '', true)}
      ${fact('Contact', [esc(g.contact_name), g.contact_phone ? `<a href="tel:${esc(g.contact_phone.replace(/[^\d+]/g, ''))}">${esc(g.contact_phone)}</a>` : ''].filter(Boolean).join(' · '))}
      ${fact('Production', esc(g.production))}
      ${fact('Notes', esc(g.notes).replace(/\n/g, '<br>'), true)}
    </div>
    ${g.archived ? '<p class="muted small" style="margin:0 0 14px">Archived from the booking sheets.</p>' : ''}
    ${noTrack ? '' : checklistSection(g, 'pre', 'Pre-gig checklist')}
    ${isMM ? '' : fileCard('contract')}
    <div class="card setlist"><h3 class="display sm" style="margin-bottom:12px">Set list</h3>${renderSetlist(g.setlist)}</div>
    ${p ? `<div class="card pay"><h3 class="display sm" style="margin-bottom:10px">Pay</h3><table>
      <tr><td>Gross</td><td>${money(p.gross)}</td></tr>
      <tr><td>Booking (${amber ? esc(amber.name) : 'booking'}, 5%)</td><td>${money(p.booking)}</td></tr>
      <tr><td>Each member (×${PLAYERS})</td><td>${money(p.share)}</td></tr>
      <tr class="total"><td>Band fund</td><td>${money(p.fund)}</td></tr>
    </table></div>` : ''}
    ${noTrack && g.gross_pay != null ? `<div class="card pay"><h3 class="display sm" style="margin-bottom:10px">Pay</h3><table><tr class="total"><td>Gross</td><td>${money(g.gross_pay)}</td></tr></table></div>` : ''}
    ${noTrack ? '' : checklistSection(g, 'post', 'Post-gig')}
    ${isMM ? '' : fileCard('check')}
    ${state.me.role === 'admin' ? `<div class="detail-actions"><button class="btn sm" id="edit-gig">Edit gig</button></div>` : ''}`;
  const eb = $('edit-gig');
  if (eb) eb.addEventListener('click', () => openGigForm(g));
  if (!isMM) {
    Object.keys(FILE_KINDS).forEach((k) => loadFiles(g.id, k));
  }
}

/* ---------- Gig files: contracts & checks (private storage bucket; members view, admins upload/delete) ---------- */
const BUCKET = 'contracts';
const MAX_MB = 25;
// Contracts live at <gig id>/<file>, check photos at <gig id>/checks/<file>.
// Files are named <timestamp>__<original name>; the prefix keeps names unique.
const FILE_KINDS = {
  contract: { title: 'Contract', dir: (id) => id, accept: '.pdf,.doc,.docx,image/*', empty: 'No contract on file.', hint: ' Upload the signed copy (PDF or photo).', autoTask: 'contract' },
  check: { title: 'Payments', dir: (id) => `${id}/checks`, accept: 'image/*,.pdf', empty: 'No payments logged yet.', hint: ' Log each check, Venmo or cash payment as it comes in.',
    tags: { deposit: 'Deposit', final: 'Final' },
    methods: { check: 'Check', venmo: 'Venmo', cash: 'Cash' } }, // stored in the file name: <timestamp>__<tag>__<method>__<name> (older check files have no method)
};
function parseName(name, k) {
  const rest = name.replace(/^\d+__/, '');
  const m = k.tags && rest.match(/^([a-z]+)__(.*)$/);
  if (!m || !k.tags[m[1]]) return { tag: null, method: null, label: rest };
  const mm = k.methods && m[2].match(/^([a-z]+)__(.*)$/);
  const method = mm && k.methods[mm[1]] ? mm[1] : (k.methods ? 'check' : null);
  let label = mm && k.methods[mm[1]] ? mm[2] : m[2];
  // Amount: <method>__amt-1200__<file>. Generated receipts (no photo) are named receipt.png / cash-<amt>.png.
  const a = label.match(/^amt-(\d+(?:\.\d+)?)__(.*)$/);
  const legacyCash = label.match(/^cash-(\d+(?:\.\d+)?)\.png$/);
  const amount = a ? Number(a[1]) : legacyCash ? Number(legacyCash[1]) : null;
  const file = a ? a[2] : label;
  const generated = /^(receipt|cash-.*)\.png$/.test(file);
  if (amount != null) label = money(amount) + (generated ? '' : ' · photo');
  else if (generated) label = 'No amount noted';
  return { tag: k.tags[m[1]], method: method && k.methods[method], label };
}
function fileCard(kind) {
  const k = FILE_KINDS[kind];
  const btns = k.methods
    ? Object.entries(k.tags).map(([tag, text]) => `<button class="mini upload-btn" data-pick="${tag}" data-kind="${kind}">+ ${text}</button>`).join('')
    : `<label class="mini upload-btn">Upload<input type="file" class="file-input" data-kind="${kind}" data-tag="" accept="${k.accept}" hidden></label>`;
  return `<div class="card contracts" id="${kind}-card"><div class="section-head"><h3 class="display sm">${k.title}</h3>
    ${state.me.role === 'admin' ? `<div class="upload-btns">${btns}</div>` : ''}</div>
    ${k.methods && state.me.role === 'admin' ? `<div class="pay-picker" id="${kind}-picker" hidden></div>` : ''}
    <div id="${kind}-list"><p class="muted small">Loading…</p></div><p class="muted small" id="${kind}-msg"></p></div>`;
}
// Payment picker: "+ Deposit"/"+ Final" asks how it was paid. Check/Venmo open the photo picker; cash takes an amount.
function showPicker(kind, tag, gigId) {
  const k = FILE_KINDS[kind];
  const box = $(`${kind}-picker`);
  box.hidden = false;
  box.innerHTML = `<span class="muted small">${k.tags[tag]} paid by</span>
    ${Object.entries(k.methods).map(([m, text]) => `<button class="mini" data-method="${m}" data-tag="${tag}" data-kind="${kind}" data-gig="${gigId}">${text}</button>`).join('')}
    <button class="mini" data-cancel="${kind}">Cancel</button>`;
}
// Amount and photo are both optional. With no photo, a small receipt image is saved instead.
function showPayForm(kind, tag, method, gigId) {
  const k = FILE_KINDS[kind];
  const box = $(`${kind}-picker`);
  const photo = method === 'venmo' ? 'screenshot' : 'photo';
  box.innerHTML = `<span class="muted small">${k.tags[tag]} · ${k.methods[method]}</span>
    <input type="number" class="cash-amt" inputmode="decimal" min="0" step="0.01" placeholder="$ amount (optional)">
    <label class="mini">+ ${photo}<input type="file" class="pay-file" accept="${k.accept}" hidden></label>
    <button class="mini upload-btn" data-pay-save="${tag}" data-method="${method}" data-kind="${kind}" data-gig="${gigId}">Save</button>
    <button class="mini" data-cancel="${kind}">Cancel</button>
    <p class="muted small pick-hint">${method === 'cash' ? 'No photo needed.' : `${photo[0].toUpperCase() + photo.slice(1)} optional.`}</p>`;
  box.querySelector('.cash-amt').focus();
}
// The bucket only takes images/PDFs, so a cash payment is saved as a small receipt image.
function payReceipt(tagLabel, methodLabel, amount, gig) {
  const c = document.createElement('canvas'); c.width = 600; c.height = 320;
  const x = c.getContext('2d');
  x.fillStyle = '#0d0d0d'; x.fillRect(0, 0, 600, 320);
  x.strokeStyle = '#E8772E'; x.lineWidth = 4; x.strokeRect(12, 12, 576, 296);
  x.fillStyle = '#E8772E'; x.font = '800 26px "Big Shoulders Display", Impact, sans-serif'; x.fillText(`${methodLabel.toUpperCase()} ${tagLabel.toUpperCase()}`, 40, 70);
  x.fillStyle = '#F1D09D'; x.font = '900 72px "Big Shoulders Display", Impact, sans-serif'; x.fillText(amount != null ? money(amount) : 'Amount not noted', 40, 160);
  x.fillStyle = '#ffffff'; x.font = '20px "Helvetica Neue", Helvetica, Arial, sans-serif';
  x.fillText(`${gig.venue || 'Gig'} · ${gig.gig_date}`, 40, 220);
  x.fillText(`Logged by ${state.me.name || state.me.email} · ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`, 40, 260);
  return new Promise((res) => c.toBlob((b) => res(new File([b], 'receipt.png', { type: 'image/png' })), 'image/png'));
}
async function loadFiles(gigId, kind) {
  const k = FILE_KINDS[kind];
  const box = $(`${kind}-list`);
  if (!box) return;
  const dir = k.dir(gigId);
  const { data, error } = await sb.storage.from(BUCKET).list(dir, { sortBy: { column: 'created_at', order: 'desc' } });
  if ($(`${kind}-list`) !== box) return; // navigated away
  if (error) { box.innerHTML = `<p class="muted small">Couldn't load files: ${esc(error.message)}</p>`; return; }
  const files = (data || []).filter((f) => f.id); // skip folders
  const admin = state.me.role === 'admin';
  box.innerHTML = files.length ? files.map((f) => { const n = parseName(f.name, k); return `<div class="file-row">
      ${n.tag ? `<span class="tag ok">${esc(n.tag)}</span>` : ''}${n.method ? `<span class="tag">${esc(n.method)}</span>` : ''}<button class="file-open" data-open="${esc(dir + '/' + f.name)}" data-kind="${kind}">${esc(n.label)}</button>
      <span class="muted small">${new Date(f.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
      ${admin ? `<button class="mini del" data-rm="${esc(dir + '/' + f.name)}" data-kind="${kind}" data-gig="${gigId}" aria-label="Delete file">×</button>` : ''}
    </div>`; }).join('')
    : `<p class="muted small">${k.empty}${admin ? k.hint : ''}</p>`;
}
async function uploadFile(g, kind, file, tag, method, amount) {
  const k = FILE_KINDS[kind];
  const msg = $(`${kind}-msg`);
  if (!file) return;
  if (file.size > MAX_MB * 1024 * 1024) { msg.textContent = `That file is over ${MAX_MB} MB.`; return; }
  const safe = file.name.replace(/[^\w.\- ]+/g, '_').slice(-120);
  msg.textContent = 'Uploading…';
  const m = method && k.methods?.[method] ? method + '__' + (amount != null ? `amt-${amount}__` : '') : '';
  const { error } = await sb.storage.from(BUCKET).upload(`${k.dir(g.id)}/${Date.now()}__${tag && k.tags?.[tag] ? tag + '__' : ''}${m}${safe}`, file, { contentType: file.type || undefined });
  if (error) { msg.textContent = "Couldn't upload: " + error.message; return; }
  const picker = $(`${kind}-picker`); if (picker) { picker.hidden = true; picker.innerHTML = ''; }
  msg.textContent = tag && k.tags?.[tag] ? `${k.tags[tag]} (${(k.methods?.[method] || 'check').toLowerCase()}) logged${amount != null ? ' · ' + money(amount) : ''}.` : 'Uploaded.';
  // A signed contract on file checks its box. (Check photos don't: a check may be the deposit.)
  if (k.autoTask && !g.archived && !taskDone(g.id, k.autoTask)) {
    const { data, error: tErr } = await sb.from('gig_tasks').insert({ gig_id: g.id, task: k.autoTask }).select().single();
    if (!tErr) { state.tasks.push(data); renderGig(g.id); return; }
  }
  loadFiles(g.id, kind);
}
$('gig-detail').addEventListener('change', (e) => {
  const pf = e.target.closest('.pay-file');
  if (pf) { const l = pf.closest('label'); if (pf.files[0]) l.firstChild.textContent = '✓ ' + pf.files[0].name.slice(0, 18); return; }
  const fi = e.target.closest('.file-input');
  if (!fi || !fi.files[0]) return;
  const g = state.gigs.find((x) => x.id === (fi.dataset.gig || location.hash.split('/')[2]));
  if (g) uploadFile(g, fi.dataset.kind, fi.files[0], fi.dataset.tag, fi.dataset.method);
  fi.value = '';
});
$('gig-detail').addEventListener('click', async (e) => {
  const pick = e.target.closest('[data-pick]');
  if (pick) { showPicker(pick.dataset.kind, pick.dataset.pick, location.hash.split('/')[2]); return; }
  const cancel = e.target.closest('[data-cancel]');
  if (cancel) { const b = $(`${cancel.dataset.cancel}-picker`); b.hidden = true; b.innerHTML = ''; return; }
  const save = e.target.closest('[data-pay-save]');
  if (save) {
    const k = FILE_KINDS[save.dataset.kind], tag = save.dataset.paySave, method = save.dataset.method;
    const g = state.gigs.find((x) => x.id === save.dataset.gig);
    const v = save.parentElement.querySelector('.cash-amt').value;
    const amt = v === '' ? null : Math.round(Number(v) * 100) / 100;
    save.disabled = true;
    const file = save.parentElement.querySelector('.pay-file').files[0] || await payReceipt(k.tags[tag], k.methods[method], amt, g);
    await uploadFile(g, save.dataset.kind, file, tag, method, amt);
    save.disabled = false;
    return;
  }
  const meth = e.target.closest('[data-method]:not([data-pay-save])');
  if (meth) { showPayForm(meth.dataset.kind, meth.dataset.tag, meth.dataset.method, meth.dataset.gig); return; }
  const open = e.target.closest('[data-open]');
  if (open) {
    // Open the tab now so phone browsers don't block it, then point it at the signed link.
    const win = window.open('', '_blank');
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(open.dataset.open, 600);
    if (error) { if (win) win.close(); $(`${open.dataset.kind}-msg`).textContent = "Couldn't open: " + error.message; return; }
    if (win) win.location = data.signedUrl; else location.href = data.signedUrl;
    return;
  }
  const rm = e.target.closest('[data-rm]');
  if (rm) {
    if (rm.dataset.confirm !== '1') { rm.dataset.confirm = '1'; rm.textContent = 'Delete?'; return; }
    rm.disabled = true;
    const { error } = await sb.storage.from(BUCKET).remove([rm.dataset.rm]);
    if (error) { $(`${rm.dataset.kind}-msg`).textContent = "Couldn't delete: " + error.message; rm.disabled = false; return; }
    loadFiles(rm.dataset.gig, rm.dataset.kind);
  }
});

/* ---------- Gig form (admins) ---------- */
const FIELDS = ['act', 'gig_date', 'venue', 'city', 'address', 'load_in', 'set_times', 'contact_name', 'contact_phone', 'production', 'gross_pay', 'setlist', 'notes'];
function openGigForm(g) {
  state.editing = g;
  show('view-gig-form');
  $('gig-form-title').textContent = g ? 'Edit gig' : 'Add gig';
  $('delete-gig').hidden = !g;
  $('gig-form-msg').textContent = '';
  const f = $('gig-form');
  FIELDS.forEach((k) => { f.elements[k].value = g && g[k] != null ? g[k] : (k === 'act' ? 'wpb' : ''); });
}
$('cancel-gig').addEventListener('click', () => {
  location.hash = state.editing ? `#/gig/${state.editing.id}` : '#/gigs';
  if (state.editing) route();
});
$('gig-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const row = {};
  FIELDS.forEach((k) => { const v = f.elements[k].value.trim(); row[k] = v === '' ? null : v; });
  if (row.gross_pay != null) row.gross_pay = Number(row.gross_pay);
  $('gig-form-msg').textContent = 'Saving…';
  const q = state.editing
    ? sb.from('gigs').update(row).eq('id', state.editing.id).select().single()
    : sb.from('gigs').insert(row).select().single();
  const { data, error } = await q;
  if (error) { $('gig-form-msg').textContent = "Couldn't save: " + error.message; return; }
  state.gigs = state.gigs.filter((x) => x.id !== data.id).concat(data).sort((a, b) => a.gig_date.localeCompare(b.gig_date));
  location.hash = `#/gig/${data.id}`;
  route();
});
$('delete-gig').addEventListener('click', async () => {
  const btn = $('delete-gig');
  if (btn.dataset.confirm !== '1') { btn.dataset.confirm = '1'; btn.textContent = 'Tap again to delete'; return; }
  // Remove the gig's contract and check files too, so nothing is left orphaned in storage.
  const paths = [];
  for (const k of Object.values(FILE_KINDS)) {
    const dir = k.dir(state.editing.id);
    const { data: files } = await sb.storage.from(BUCKET).list(dir);
    (files || []).filter((f) => f.id).forEach((f) => paths.push(`${dir}/${f.name}`));
  }
  if (paths.length) await sb.storage.from(BUCKET).remove(paths);
  const { error } = await sb.from('gigs').delete().eq('id', state.editing.id);
  if (error) { $('gig-form-msg').textContent = "Couldn't delete: " + error.message; return; }
  state.gigs = state.gigs.filter((x) => x.id !== state.editing.id);
  btn.dataset.confirm = ''; btn.textContent = 'Delete';
  location.hash = '#/gigs';
});

// Custom pre-gig items live on the gig row (gigs.extra_tasks: [{id, label, done, by, at, added_by, added_at}]); admins edit them.
async function saveExtras(gigId, list) {
  const { data, error } = await sb.from('gigs').update({ extra_tasks: list }).eq('id', gigId).select().single();
  if (error) { console.error(error); $('gig-detail').insertAdjacentHTML('afterbegin', `<p class="alert">Couldn't save: ${esc(error.message)}</p>`); return; }
  state.gigs = state.gigs.map((x) => (x.id === gigId ? data : x));
  renderGig(gigId);
}
$('gig-detail').addEventListener('submit', (e) => {
  const f = e.target.closest('.extra-add');
  if (!f) return;
  e.preventDefault();
  const label = f.querySelector('input').value.trim();
  if (!label) return;
  const g = state.gigs.find((x) => x.id === f.dataset.gig);
  f.querySelector('button').disabled = true;
  saveExtras(g.id, [...(g.extra_tasks || []), { id: Date.now().toString(36), label, done: false, added_by: state.me.email, added_at: new Date().toISOString() }]);
});
$('gig-detail').addEventListener('click', async (e) => {
  const ex = e.target.closest('[data-extra]');
  if (ex) {
    const g = state.gigs.find((x) => x.id === ex.dataset.gig);
    ex.disabled = true;
    saveExtras(g.id, (g.extra_tasks || []).map((x) => (x.id !== ex.dataset.extra ? x
      : x.done ? { ...x, done: false, by: null, at: null } : { ...x, done: true, by: state.me.email, at: new Date().toISOString() })));
    return;
  }
  const exRm = e.target.closest('[data-extra-rm]');
  if (exRm) {
    if (exRm.dataset.confirm !== '1') { exRm.dataset.confirm = '1'; exRm.textContent = 'Remove?'; return; }
    const g = state.gigs.find((x) => x.id === exRm.dataset.gig);
    exRm.disabled = true;
    saveExtras(g.id, (g.extra_tasks || []).filter((x) => x.id !== exRm.dataset.extraRm));
    return;
  }
  const dep = e.target.closest('[data-dep]');
  if (dep) {
    const { dep: act, gig } = dep.dataset;
    dep.disabled = true;
    if (act === 'clear') {
      const { error } = await sb.from('gig_tasks').delete().eq('gig_id', gig).eq('task', 'deposit');
      if (!error) state.tasks = state.tasks.filter((t) => !(t.gig_id === gig && t.task === 'deposit'));
    } else {
      const { data, error } = await sb.from('gig_tasks').upsert({ gig_id: gig, task: 'deposit', value: act, done_by: state.me.email, done_at: new Date().toISOString() }).select().single();
      if (!error) { state.tasks = state.tasks.filter((t) => !(t.gig_id === gig && t.task === 'deposit')); state.tasks.push(data); }
      else console.error(error);
    }
    renderGig(gig);
    return;
  }
  const row = e.target.closest('[data-task]');
  if (!row) return;
  const { task, gig } = row.dataset;
  row.disabled = true;
  const existing = taskDone(gig, task);
  if (existing) {
    const { error } = await sb.from('gig_tasks').delete().eq('gig_id', gig).eq('task', task);
    if (!error) state.tasks = state.tasks.filter((t) => !(t.gig_id === gig && t.task === task));
  } else {
    const { data, error } = await sb.from('gig_tasks').insert({ gig_id: gig, task }).select().single();
    if (!error) state.tasks.push(data);
  }
  renderGig(gig);
});

/* ---------- Payments & band fund ---------- */
const VALUE_LABEL = { received: 'Received', waived: 'Waived', na: 'Not needed' };
const DEPOSIT_PCT = 0.2;
// Archived gigs (imported history) are records only: no checklists, payments or band-fund share.
const moneyGigs = () => state.gigs.filter((g) => g.act !== 'mm' && !g.archived);
function payInfo(g) {
  const gross = g.gross_pay != null ? Number(g.gross_pay) : null;
  const dep = taskDone(g.id, 'deposit');
  const paid = taskDone(g.id, 'paid');
  const depositAmt = gross != null ? Math.round(gross * DEPOSIT_PCT * 100) / 100 : null;
  const depositIn = dep && dep.value === 'received' ? depositAmt : 0;
  const noPay = !!(paid && paid.value === 'na');       // e.g. showcase we paid to play
  const unknown = gross === null && !noPay;            // pay not entered yet (tentative)
  const balance = gross != null && !paid ? gross - (depositIn || 0) : 0;
  const depositDue = !dep && !noPay && !unknown;
  const balanceDue = !paid && !noPay && !unknown;
  return { gross, dep, paid, depositAmt, depositIn, balance, depositDue, balanceDue, noPay, unknown, settled: noPay || !!paid };
}

function renderMoney() {
  show('view-money');
  $('money-title').textContent = state.moneyView === 'fund' ? 'Band Fund' : 'Payments';
  $('money-payments').hidden = state.moneyView !== 'payments';
  $('money-fund').hidden = state.moneyView !== 'fund';
  document.querySelectorAll('.admin-only').forEach((el) => { el.hidden = state.me.role !== 'admin'; });
  if (state.moneyView === 'payments') renderPayments(); else renderFund();
}

function renderPayments() {
  const gigs = moneyGigs();
  const infos = gigs.map((g) => [g, payInfo(g)]);
  const sum = (arr, k) => arr.reduce((a, [, p]) => a + (Number(p[k]) || 0), 0);
  const depOut = infos.filter(([, p]) => p.depositDue);
  const balOut = infos.filter(([, p]) => p.balanceDue);
  $('pay-stats').innerHTML = `
    <div class="stat"><div class="k">Deposits due</div><div class="v">${money(sum(depOut, 'depositAmt'))}</div><div class="s">${depOut.length} gig${depOut.length === 1 ? '' : 's'}</div></div>
    <div class="stat"><div class="k">Balances due</div><div class="v">${money(sum(balOut, 'balance'))}</div><div class="s">${balOut.length} gig${balOut.length === 1 ? '' : 's'}</div></div>
    <div class="stat"><div class="k">Deposits in</div><div class="v">${money(sum(infos, 'depositIn'))}</div><div class="s">received so far</div></div>
    <div class="stat total"><div class="k">Total</div><div class="v">${money(sum(balOut, 'balance') + sum(infos, 'depositIn'))}</div><div class="s">still due + received (a gig's balance already includes its unpaid deposit)</div></div>`;
  const groups = {
    open: infos.filter(([, p]) => !p.settled),
    deposit: depOut,
    balance: balOut,
    settled: infos.filter(([, p]) => p.settled),
  };
  document.querySelectorAll('[data-pay]').forEach((b) => {
    b.classList.toggle('active', b.dataset.pay === state.payFilter);
    b.querySelector('span').textContent = groups[b.dataset.pay].length;
  });
  const admin = state.me.role === 'admin';
  const list = groups[state.payFilter];
  $('pay-list').innerHTML = list.length ? list.map(([g, p]) => {
    const d = parseYmd(g.gig_date);
    const depTag = p.dep ? `<span class="tag ok">${VALUE_LABEL[p.dep.value || 'received']}</span>` : p.unknown ? '<span class="tag">Pay not set</span>' : '<span class="tag due">Due</span>';
    const paidTag = p.paid ? `<span class="tag ok">${p.paid.value === 'na' ? 'No pay' : 'Paid'}</span>` : p.unknown ? '<span class="tag">Pay not set</span>' : '<span class="tag due">Due</span>';
    return `<div class="pay-row card">
      <div class="pay-head">
        <a href="#/gig/${g.id}" class="pay-title"><span class="mo">${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}</span><span class="venue">${esc(g.venue)}</span></a>
        <div class="pay-gross">${p.gross != null ? money(p.gross) : '—'}</div>
      </div>
      <div class="pay-line">
        <div><div class="k">Deposit${p.depositAmt != null ? ` · ${money(p.depositAmt)}` : ''}</div>${depTag}</div>
        ${admin ? `<div class="pay-actions">${p.dep
          ? `<button class="mini" data-act="clear" data-task="deposit" data-gig="${g.id}">Undo</button>`
          : `<button class="mini" data-act="received" data-task="deposit" data-gig="${g.id}">Received</button><button class="mini" data-act="waived" data-task="deposit" data-gig="${g.id}">Waive</button>`}</div>` : ''}
      </div>
      <div class="pay-line">
        <div><div class="k">Balance${p.balanceDue ? ` · ${money(p.balance)}` : ''}</div>${paidTag}</div>
        ${admin ? `<div class="pay-actions">${p.paid
          ? `<button class="mini" data-act="clear" data-task="paid" data-gig="${g.id}">Undo</button>`
          : (p.gross != null ? `<button class="mini" data-act="received" data-task="paid" data-gig="${g.id}">Paid in full</button>` : '')}</div>` : ''}
      </div>
    </div>`;
  }).join('') : '<div class="empty">Nothing here.</div>';
}
document.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', () => { state.payFilter = b.dataset.pay; renderPayments(); }));
$('pay-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const { act, task, gig } = btn.dataset;
  btn.disabled = true;
  if (act === 'clear') {
    const { error } = await sb.from('gig_tasks').delete().eq('gig_id', gig).eq('task', task);
    if (!error) state.tasks = state.tasks.filter((t) => !(t.gig_id === gig && t.task === task));
  } else {
    const { data, error } = await sb.from('gig_tasks').upsert({ gig_id: gig, task, value: task === 'paid' ? null : act, done_by: state.me.email, done_at: new Date().toISOString() }).select().single();
    if (!error) { state.tasks = state.tasks.filter((t) => !(t.gig_id === gig && t.task === task)); state.tasks.push(data); }
    else console.error(error);
  }
  renderPayments();
});

// Register = manual entries + each paid gig's fund share
function fundRegister() {
  const auto = moneyGigs().filter((g) => { const p = taskDone(g.id, 'paid'); return p && p.value !== 'na' && g.gross_pay != null; })
    .map((g) => ({ auto: true, entry_date: g.gig_date, description: g.venue, amount: paySplit(g.gross_pay).fund, gig_id: g.id }));
  const rows = [...state.fund.map((f) => ({ ...f, amount: Number(f.amount) })), ...auto]
    .sort((a, b) => a.entry_date.localeCompare(b.entry_date) || (a.auto ? 1 : -1));
  let bal = 0;
  rows.forEach((r) => { bal = Math.round((bal + r.amount) * 100) / 100; r.balance = bal; });
  return rows;
}
function renderFund() {
  const rows = fundRegister();
  const bal = rows.length ? rows[rows.length - 1].balance : 0;
  const ins = rows.filter((r) => r.amount > 0).reduce((a, r) => a + r.amount, 0);
  const outs = rows.filter((r) => r.amount < 0).reduce((a, r) => a + r.amount, 0);
  const upcoming = moneyGigs().filter((g) => !taskDone(g.id, 'paid') && g.gross_pay != null).reduce((a, g) => a + paySplit(g.gross_pay).fund, 0);
  // Out-of-pocket spending is paid back as the fund recovers: anyone owed is repaid before the balance goes positive.
  const owedTotals = {};
  state.fund.filter((f) => f.owed_to).forEach((f) => { owedTotals[f.owed_to] = (owedTotals[f.owed_to] || 0) + Math.abs(Number(f.amount)); });
  const owedSum = Object.values(owedTotals).reduce((a, b) => a + b, 0);
  const stillOwed = Math.min(owedSum, Math.max(0, -bal));
  const owedNames = Object.keys(owedTotals).map((e) => (memberByEmail(e) || {}).name || e).join(' & ');
  $('fund-stats').innerHTML = `
    ${stillOwed > 0 ? `<div class="alert owed">Recouping: <b>${esc(owedNames)}</b> is owed <b>${money(stillOwed)}</b>. Gig fund shares go to paying that back until the balance is positive.</div>` : ''}
    <div class="stat"><div class="k">Balance</div><div class="v${bal < 0 ? ' negv' : ''}">${bal < 0 ? '−' : ''}${money(Math.abs(bal))}</div><div class="s">${bal < 0 ? 'recouping' : 'right now'}</div></div>
    <div class="stat"><div class="k">In / out</div><div class="v sm">+${money(ins)} / −${money(Math.abs(outs))}</div><div class="s">all time</div></div>
    <div class="stat"><div class="k">Coming in</div><div class="v">${money(upcoming)}</div><div class="s">from booked gigs</div></div>`;
  const admin = state.me.role === 'admin';
  $('fund-list').innerHTML = rows.length ? `<table class="register"><thead><tr><th>Date</th><th>Description</th><th>Amount</th><th>Balance</th></tr></thead><tbody>${rows.slice().reverse().map((r) => {
    const d = parseYmd(r.entry_date);
    return `<tr><td>${MONTHS[d.getMonth()]} ${d.getDate()}, ${String(d.getFullYear()).slice(2)}</td>
      <td>${r.auto ? `<a href="#/gig/${r.gig_id}">${esc(r.description)}</a>` : esc(r.description)}${!r.auto && admin ? ` <button class="mini del" data-del="${r.id}" aria-label="Delete entry">×</button>` : ''}</td>
      <td class="${r.amount < 0 ? 'neg' : 'pos'}">${r.amount < 0 ? '−' : '+'}${money(Math.abs(r.amount))}</td>
      <td class="${r.balance < 0 ? 'neg' : ''}">${r.balance < 0 ? '−' : ''}${money(Math.abs(r.balance))}</td></tr>`;
  }).join('')}</tbody></table>` : '<div class="empty">No entries yet. Add a starting balance to begin.</div>';
  const f = $('fund-form');
  const sel = $('owed-to');
  if (sel.options.length === 1) state.members.forEach((m) => sel.insertAdjacentHTML('beforeend', `<option value="${esc(m.email)}">${esc(m.name)} (out of pocket)</option>`));
  $('paid-by-wrap').hidden = state.fundDir !== 'out';
  if (!f.elements.entry_date.value) f.elements.entry_date.value = ymd(new Date());
}
document.querySelectorAll('.fund-dir').forEach((b) => b.addEventListener('click', () => {
  state.fundDir = b.dataset.dir;
  document.querySelectorAll('.fund-dir').forEach((x) => x.classList.toggle('active', x === b));
  $('paid-by-wrap').hidden = state.fundDir !== 'out';
}));
$('fund-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const amt = Math.abs(Number(f.elements.amount.value));
  const row = { entry_date: f.elements.entry_date.value, description: f.elements.description.value.trim(), amount: state.fundDir === 'out' ? -amt : amt,
    owed_to: state.fundDir === 'out' && f.elements.owed_to.value ? f.elements.owed_to.value : null };
  $('fund-msg').textContent = 'Saving…';
  const { data, error } = await sb.from('fund_entries').insert(row).select().single();
  if (error) { $('fund-msg').textContent = "Couldn't save: " + error.message; return; }
  state.fund.push(data);
  f.elements.amount.value = ''; f.elements.description.value = ''; f.elements.owed_to.value = '';
  $('fund-msg').textContent = 'Added.';
  renderFund();
});
$('fund-list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-del]');
  if (!b) return;
  if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Delete?'; return; }
  const { error } = await sb.from('fund_entries').delete().eq('id', b.dataset.del);
  if (!error) state.fund = state.fund.filter((x) => x.id !== b.dataset.del);
  renderFund();
});

/* ---------- Song vote ----------
   Everyone on the members list votes, including "voter" logins who only see this tab.
   The server stamps who voted and who added a song from the login, enforces the
   per-genre budget and the open/closed switch (vote_settings). */
const VOTE_REFRESH_MS = 20000;
const VOTE_AS_KEY = 'wpb-vote-as';
const myVoters = () => vote.voters.filter((v) => v.login_email === state.me.email).map((v) => v.name);

async function loadVotes() {
  const [s, v, st, vv] = await Promise.all([
    sb.from('vote_songs').select('id, title, artist, genre, note, added_by, created_at, itunes_id, out_round'),
    sb.from('votes').select('song_id, voter').limit(5000),
    sb.from('vote_settings').select('votes_per_genre, cutoff, voting_open, round, rounds_total, target, carry_votes').eq('id', 1).maybeSingle(),
    sb.from('vote_voters').select('name, login_email, sort').order('sort'),
  ]);
  const err = s.error || v.error || st.error || vv.error;
  if (err) throw err;
  const h = await sb.from('vote_hidden').select('voter, song_id');
  vote.hidden = h.error ? vote.hidden : h.data;
  vote.allSongs = s.data;
  vote.songs = s.data.filter((x) => x.out_round == null); // songs cut in an earlier round drop off
  vote.votes = v.data;
  if (st.data) vote.settings = st.data;
  vote.voters = vv.data;
  // Who this login votes for: themselves, plus anyone they vote for (Matt -> Marti, Kory -> Audrey).
  const mine = myVoters();
  if (!mine.includes(vote.as)) {
    let saved = null;
    try { saved = localStorage.getItem(VOTE_AS_KEY); } catch (e) {}
    vote.as = mine.includes(saved) ? saved : (mine.includes(state.me.name) ? state.me.name : mine[0] || null);
  }
  vote.loaded = true;
}

const vSortKey = (s) => s.title.toLowerCase().replace(/^[^a-z0-9]+/, '').replace(/^the /, '');
const vByTitle = (a, b) => vSortKey(a).localeCompare(vSortKey(b));
const vNorm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const vCount = (id) => vote.votes.filter((v) => v.song_id === id).length;
const iVoted = (id) => vote.votes.some((v) => v.song_id === id && v.voter === vote.as);
const vGenre = (id) => (vote.songs.find((s) => s.id === id) || {}).genre;
const votesLeft = (g) => vote.settings.votes_per_genre -
  vote.votes.filter((v) => v.voter === vote.as && vGenre(v.song_id) === g).length;

function stopVoteRefresh() { clearInterval(vote.timer); vote.timer = null; }

async function renderSongs() {
  show('view-songs');
  if (!vote.loaded) {
    $('vote-status').hidden = false;
    $('vote-status').textContent = 'Loading songs…';
    try { await loadVotes(); }
    catch (err) { console.error(err); $('vote-status').textContent = "Couldn't load the song list. Refresh to try again."; return; }
  }
  if (!vote.as) { $('vote-status').textContent = "You're not on the voter list yet. Ask Taylor."; return; }
  $('vote-status').hidden = true;
  $('vote-main').hidden = false;
  drawVote();
  stopVoteRefresh();
  vote.timer = setInterval(refreshVotes, VOTE_REFRESH_MS);
}

async function refreshVotes() {
  if (document.hidden || vote.busy.size || $('view-songs').hidden) return;
  try { await loadVotes(); drawVote(); } catch (e) { /* keep what we have */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.me && !$('view-songs').hidden) refreshVotes(); });

function drawVote() {
  const mine = myVoters();
  $('vote-as').hidden = mine.length < 2;
  $('vote-as').innerHTML = '<span class="k">Voting as</span>' + mine.map((n) =>
    `<button type="button" class="pill-btn vote-as-btn${n === vote.as ? ' active' : ''}" data-as="${esc(n)}">${esc(n)}</button>`).join('');
  $('vote-budget-text').textContent = vote.settings.votes_per_genre;
  $('vote-cutoff-text').textContent = vote.settings.cutoff;
  const st = vote.settings;
  $('vote-round-text').textContent = st.round > st.rounds_total ? `Round ${st.round}` : `Round ${st.round} of ${st.rounds_total}`;
  $('vote-reset-text').textContent = st.carry_votes
    ? 'the rest are cut when the round ends, and votes on cut songs come back to you. Your other votes carry over.'
    : "the rest are cut when the round ends and everyone's votes reset.";
  $('left-rock').textContent = votesLeft('rock');
  $('left-country').textContent = votesLeft('country');
  document.querySelectorAll('[data-vtab]').forEach((b) => b.classList.toggle('active', b.dataset.vtab === vote.tab));
  const results = vote.tab === 'results';
  $('vote-pane').hidden = results;
  $('results-pane').hidden = !results;
  results ? drawResults() : drawSongList();
}

function songRow(s) {
  const voted = iVoted(s.id);
  const sub = [s.artist, s.note ? '“' + s.note + '”' : null].filter(Boolean).join(' · ');
  const playing = preview.id === s.id;
  const hid = isHidden(s.id);
  return `<li class="vote-li${hid ? ' is-hidden' : ''}" data-vswipe="${s.id}"><button type="button" class="vote-swipe-act" data-vhide="${s.id}" tabindex="-1">${hid ? 'Unhide' : 'Hide'}</button><div class="vote-row"><button type="button" class="vote-song${voted ? ' is-voted' : ''}" data-song="${s.id}" aria-pressed="${voted}"
    ${vote.busy.has(s.id) || !vote.settings.voting_open || hid ? 'disabled' : ''}>
    <span class="vote-mark" aria-hidden="true">${voted ? '✓' : ''}</span>
    <span class="vote-text"><span class="song-title">${esc(s.title)}</span>${sub ? `<span class="song-artist">${esc(sub)}</span>` : ''}</span>
    ${s.added_by ? '<span class="song-tag">New</span>' : ''}
  </button>${preview.urls[s.id] === null
    ? `<a class="song-play is-ext" href="${ytSearch(s)}" target="_blank" rel="noopener" aria-label="No Apple preview. Listen to ${esc(s.title)} on YouTube" title="No Apple preview. Opens YouTube">${YT_ICON}</a>`
    : `<button type="button" class="song-play${playing ? ' is-playing' : ''}${playing && preview.loading ? ' is-loading' : ''}" data-play="${s.id}"
    aria-label="${playing ? 'Stop' : 'Play'} preview of ${esc(s.title)}">${playing && !preview.loading ? PAUSE_ICON : PLAY_ICON}</button>`}${hid ? `<button type="button" class="pill-btn unhide-btn" data-vunhide="${s.id}">Unhide</button>` : ''}</div></li>`;
}

function drawSongList() {
  const q = vNorm($('vote-search').value);
  const mine = $('vote-mine').checked;
  const hiddenHere = vote.songs.filter((s) => s.genre === vote.tab && isHidden(s.id)).length;
  $('vote-hidden-wrap').hidden = !hiddenHere;
  $('vote-hidden-count').textContent = hiddenHere;
  if (!hiddenHere) vote.showHidden = false;
  $('vote-show-hidden').checked = vote.showHidden;
  const list = vote.songs.filter((s) => s.genre === vote.tab &&
    (!q || vNorm(s.title).includes(q) || vNorm(s.artist).includes(q)) && (!mine || iVoted(s.id)) &&
    (vote.showHidden || !isHidden(s.id)));
  const fresh = list.filter((s) => s.added_by).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const rest = list.filter((s) => !s.added_by).sort(vByTitle);
  $('vote-new-wrap').hidden = !fresh.length;
  $('vote-new').innerHTML = fresh.map(songRow).join('');
  $('vote-all-head').hidden = !rest.length;
  $('vote-list').innerHTML = rest.map(songRow).join('');
  $('vote-empty').hidden = list.length > 0;
  $('add-genre').value = vote.tab;
}

function drawResults() {
  const open = vote.settings.voting_open;
  $('vote-open-text').textContent = open ? 'Voting is open.' : 'Voting is closed.';
  $('vote-open-btn').textContent = open ? 'Close voting' : 'Reopen voting';
  $('vote-admin').hidden = state.me.role !== 'admin';
  drawProgress();
  if (state.me.role === 'admin') drawRoundAdmin();
  ['rock', 'country'].forEach((g) => {
    const ranked = vote.songs.filter((s) => s.genre === g).map((s) => ({ s, n: vCount(s.id) }))
      .filter((r) => r.n > 0).sort((a, b) => b.n - a.n || vByTitle(a.s, b.s));
    let html = '';
    let lineDone = false;
    ranked.forEach((r) => {
      if (!lineDone && r.n < vote.settings.cutoff) {
        lineDone = true;
        html += `<li class="result-cutline">Cut line: ${vote.settings.cutoff}+ votes</li>`;
      }
      html += `<li class="result-row${r.n >= vote.settings.cutoff ? ' makes-cut' : ''}"><span class="result-count">${r.n}</span>
        <span>${esc(r.s.title)}${iVoted(r.s.id) ? '<span class="result-mine"> ✓</span>' : ''}</span></li>`;
    });
    $('results-' + g).innerHTML = html || '<li class="result-empty">No votes yet.</li>';
  });
}

async function toggleVote(id) {
  const s = vote.songs.find((x) => x.id === id);
  if (!s || vote.busy.has(id)) return;
  const voted = iVoted(id);
  if (!voted && votesLeft(s.genre) <= 0) { voteToast(`Out of ${s.genre} votes. Take one back first.`); return; }
  vote.busy.add(id);
  const me = vote.as;
  if (voted) vote.votes = vote.votes.filter((v) => !(v.song_id === id && v.voter === me));
  else vote.votes.push({ song_id: id, voter: me });
  drawVote();
  const { error } = voted
    ? await sb.from('votes').delete().eq('song_id', id).eq('voter', me)
    // upsert + ignoreDuplicates: if the same vote gets sent twice (phones sometimes resend), the repeat is a no-op
    : await sb.from('votes').upsert({ song_id: id, voter: me }, { onConflict: 'song_id,voter', ignoreDuplicates: true });
  if (error && error.code !== '23505') {
    if (voted) vote.votes.push({ song_id: id, voter: me });
    else vote.votes = vote.votes.filter((v) => !(v.song_id === id && v.voter === me));
    voteToast(error.message);
  }
  vote.busy.delete(id);
  drawVote();
}

let toastTimer;
function voteToast(text) {
  $('vote-toast').textContent = text;
  $('vote-toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('vote-toast').hidden = true; }, 4000);
}

['vote-new', 'vote-list'].forEach((id) => $(id).addEventListener('click', (e) => {
  if (vSwipe.justSwiped) { vSwipe.justSwiped = false; return; }
  const hb = e.target.closest('[data-vhide]');
  if (hb) { isHidden(hb.dataset.vhide) ? unhideSong(hb.dataset.vhide) : hideSong(hb.dataset.vhide); return; }
  const ub = e.target.closest('[data-vunhide]');
  if (ub) { unhideSong(ub.dataset.vunhide); return; }
  if (vSwipe.open && !e.target.closest('.vote-li.open')) { closeVoteSwipes(); return; }
  const p = e.target.closest('[data-play]');
  if (p) { togglePreview(p.dataset.play); return; }
  const b = e.target.closest('[data-song]');
  if (b) toggleVote(b.dataset.song);
}));
document.querySelectorAll('[data-vtab]').forEach((b) => b.addEventListener('click', () => { vote.tab = b.dataset.vtab; drawVote(); }));
$('vote-search').addEventListener('input', drawSongList);
$('vote-as').addEventListener('click', (e) => {
  const b = e.target.closest('[data-as]');
  if (!b) return;
  vote.as = b.dataset.as;
  try { localStorage.setItem(VOTE_AS_KEY, vote.as); } catch (e2) {}
  drawVote();
});
$('vote-mine').addEventListener('change', drawSongList);
$('vote-show-hidden').addEventListener('change', (e) => { vote.showHidden = e.target.checked; drawSongList(); });

$('vote-open-btn').addEventListener('click', async () => {
  const next = !vote.settings.voting_open;
  const { error } = await sb.from('vote_settings').update({ voting_open: next }).eq('id', 1);
  if (error) { voteToast(error.message); return; }
  vote.settings.voting_open = next;
  drawVote();
});

$('vote-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('add-msg');
  const title = $('add-title').value.trim();
  const artist = $('add-artist').value.trim();
  const genre = $('add-genre').value;
  const note = $('add-note').value.trim();
  const alsoVote = $('add-vote').checked;
  if (!title) { msg.textContent = 'Song name is required.'; $('add-title').focus(); return; }
  const dupe = vote.songs.find((s) => s.genre === genre && vNorm(s.title) === vNorm(title));
  if (dupe) { msg.textContent = `"${dupe.title}" is already on the list.`; return; }
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true;
  msg.textContent = 'Adding…';
  const { data, error } = await sb.from('vote_songs')
    .insert({ title, artist: artist || null, genre, note: note || null })
    .select('id, title, artist, genre, note, added_by, created_at').single();
  btn.disabled = false;
  if (error) { msg.textContent = /duplicate/i.test(error.message) ? 'That song is already on the list.' : error.message; return; }
  vote.songs.push(data);
  e.target.reset();
  $('add-vote').checked = true;
  msg.textContent = `Added "${data.title}".`;
  vote.tab = data.genre;
  if (alsoVote && votesLeft(data.genre) > 0) await toggleVote(data.id);
  else drawVote();
});

/* ---------- Contacts (table `contacts`; members read, admins edit) ---------- */
const contacts = { loaded: false, list: [], q: '', seg: 'customer', stat: 'all', fresh: false, editing: null, sort: 'venue', dir: 1 };
// Sortable columns: tap a header (or pick from the phone "Sort by" menu) to sort; tap again to flip. Blanks always sort last.
const CONTACT_SORTS = {
  venue: { label: 'Venue', key: (c) => c.venue },
  contact: { label: 'Contact', key: (c) => c.contact_name },
  phone: { label: 'Phone', key: (c) => c.phone },
  email: { label: 'Email', key: (c) => c.email },
  last: { label: 'Last played', key: (c) => lastPlayed(c) },
  status: { label: 'Status', key: (c) => c.status ? ({ booked: '1', progress: '2', open: '3', other: '4' }[contactStat(c)] + c.status) : null },
};
function sortContacts(list) {
  const { key } = CONTACT_SORTS[contacts.sort];
  return list.slice().sort((a, b) => {
    const x = (key(a) || '').toString().toLowerCase(), y = (key(b) || '').toString().toLowerCase();
    if (!x !== !y) return x ? -1 : 1;
    return contacts.dir * x.localeCompare(y, undefined, { numeric: true }) || a.venue.localeCompare(b.venue);
  });
}
const CONTACT_FIELDS = [
  ['venue', 'Venue / event'], ['city', 'City, state'], ['type', 'Type'], ['contact_name', 'Contact'],
  ['phone', 'Phone'], ['email', 'Email'], ['status', 'Status (e.g. Booked 6/19/27, Not booked)'],
  ['dates_played', 'Dates played (e.g. 7/12/25; 7/11/26)'],
];
// Last played = latest date in "dates played" that's already happened (skips cancelled/upcoming ones).
function lastPlayed(c) {
  const today = ymd(new Date());
  let best = null;
  (c.dates_played || '').split(/[;,]| and /).forEach((part) => {
    if (/cancel/i.test(part)) return;
    const m = part.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (!m) return;
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    const d = `${y}-${pad(+m[1])}-${pad(+m[2])}`;
    if (d <= today && (!best || d > best)) best = d;
  });
  return best;
}
const contactStat = (c) => { const s = (c.status || '').toLowerCase();
  return s.startsWith('booked') ? 'booked' : s.startsWith('not booked') ? 'open' : /tentative|contract sent|pending/.test(s) ? 'progress' : 'other'; };
// Customers = venues we've played for (or are booked with); Leads = contacts we haven't booked yet. Stored in contacts.segment.
const SEG_NOTES = { customer: "Venues and clients we've played for or are booked with.", lead: "Contacts we haven't booked yet: no reply, no date, or it fell through." };
const segOf = (c) => (c.segment === 'customer' ? 'customer' : 'lead');
async function renderContacts() {
  show('view-contacts');
  if (!contacts.loaded) {
    const { data, error } = await sb.from('contacts').select('*').order('venue');
    if (error) { $('contact-list').innerHTML = `<p class="muted">Couldn't load contacts: ${esc(error.message)}</p>`; return; }
    contacts.list = data; contacts.loaded = true;
  }
  drawContacts();
}
function contactForm(c) {
  const v = (k) => esc(c && c[k] != null ? c[k] : '');
  return `<form class="card form contact-form" data-id="${c ? c.id : ''}">
    <h3 class="display sm">${c ? 'Edit contact' : 'Add contact'}</h3>
    <div class="contact-form-grid">${state.me.role !== 'admin' ? '<input type="hidden" name="segment" value="lead">' : `<label>Group<select name="segment">${[['customer', 'Customer (played / booked)'], ['lead', 'Lead (not booked yet)']].map(([k, l]) => `<option value="${k}"${(c ? segOf(c) : contacts.seg) === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label><span></span>`}${CONTACT_FIELDS.map(([k, label]) => `<label>${label}<input name="${k}" value="${v(k)}"${k === 'venue' ? ' required' : ''}></label>`).join('')}</div>
    <div class="form-actions"><button class="btn sm" type="submit">Save</button><button class="link-btn" type="button" data-c-cancel>Cancel</button>
      ${c ? `<button class="link-btn danger" type="button" data-c-del="${c.id}">Delete</button>` : ''}</div>
    <p class="muted small c-msg"></p>
  </form>`;
}
function drawContacts() {
  const admin = state.me.role === 'admin';
  const q = contacts.q.trim().toLowerCase();
  const hit = contacts.list.filter((c) => !q || [c.venue, c.city, c.type, c.contact_name, c.email, c.phone, c.status].some((x) => (x || '').toLowerCase().includes(q)));
  const segCounts = { customer: 0, lead: 0 };
  hit.forEach((c) => { segCounts[segOf(c)]++; });
  document.querySelectorAll('[data-cseg]').forEach((b) => { b.classList.toggle('active', b.dataset.cseg === contacts.seg); b.querySelector('span').textContent = segCounts[b.dataset.cseg]; });
  $('contact-seg-note').textContent = SEG_NOTES[contacts.seg];
  const freshCut = Date.now() - 30 * 86400000;
  const isFresh = (c) => c.created_at && new Date(c.created_at).getTime() >= freshCut;
  const segAll = hit.filter((c) => segOf(c) === contacts.seg);
  const fb = $('contact-fresh');
  fb.hidden = contacts.seg !== 'lead';
  if (contacts.seg !== 'lead') contacts.fresh = false;
  fb.classList.toggle('active', contacts.fresh); fb.setAttribute('aria-pressed', String(contacts.fresh));
  fb.querySelector('span').textContent = segAll.filter(isFresh).length;
  const inSeg = contacts.fresh ? segAll.filter(isFresh) : segAll;
  const counts = { all: inSeg.length, booked: 0, progress: 0, open: 0 };
  inSeg.forEach((c) => { const s = contactStat(c); if (counts[s] != null) counts[s]++; });
  document.querySelectorAll('[data-cstat]').forEach((b) => { b.classList.toggle('active', b.dataset.cstat === contacts.stat); b.querySelector('span').textContent = counts[b.dataset.cstat]; });
  const list = sortContacts(contacts.stat === 'all' ? inSeg : inSeg.filter((c) => contactStat(c) === contacts.stat));
  $('contact-new').innerHTML = contacts.editing === 'new' && state.me.role !== 'voter' ? contactForm(null) : '';
  const rows = list.map((c) => {
    if (admin && contacts.editing === c.id) return `<div class="ct-edit">${contactForm(c)}</div>`;
    const st = contactStat(c);
    const phones = (c.phone || '').match(/\d{3}[-. ]?\d{3}[-. ]?\d{4}/g) || [];
    const emails = (c.email || '').split(/[;,]\s*/).filter(Boolean);
    const phoneHtml = phones.length ? phones.map((p) => `<a href="tel:${p.replace(/\D/g, '')}">${esc(p)}</a>`).join('<br>') : esc(c.phone || '');
    const swipe = admin && segOf(c) === 'lead';
    return `${swipe ? `<div class="ct-swipe" data-swipe="${c.id}"><button class="ct-swipe-del" data-swipe-del="${c.id}" tabindex="-1">Delete</button>` : ''}<div class="ct-row${admin ? ' editable' : ''}" ${admin ? `data-c-edit="${c.id}"` : ''}>
      <div class="ct-venue"><div class="venue">${esc(c.venue)}</div><div class="muted small">${[c.city, c.type].filter(Boolean).map(esc).join(' · ')}</div></div>
      <div class="ct-name">${esc(c.contact_name || '')}</div>
      <div class="ct-phone">${phoneHtml}</div>
      <div class="ct-email">${emails.map((m) => `<a href="mailto:${esc(m)}">${esc(m)}</a>`).join('<br>')}</div>
      <div class="ct-last">${(() => { const lp = lastPlayed(c); return lp ? `<span class="ct-mlabel">Last played </span>${parseYmd(lp).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: '2-digit' })}` : ''; })()}</div>
      <div class="ct-status">${c.status ? `<span class="tag ${st === 'booked' ? 'ok' : st === 'progress' ? 'due' : ''}">${esc(c.status)}</span>` : ''}</div>
    </div>${swipe ? '</div>' : ''}`; }).join('');
  $('contact-list').innerHTML = list.length ? `<div class="ct-table"><div class="ct-row ct-headrow">${Object.entries(CONTACT_SORTS).map(([k, o]) => `<button class="ct-sort${k === 'status' ? ' ct-status' : ''}${contacts.sort === k ? ' on' : ''}" data-csort="${k}">${o.label}<span class="arrow">${contacts.sort === k ? (contacts.dir > 0 ? '▲' : '▼') : ''}</span></button>`).join('')}</div>${rows}</div>`
    : `<div class="empty">${contacts.seg === 'lead' && !q && contacts.stat === 'all' ? 'No leads yet. Add one with + Add contact.' : 'No contacts here.'}</div>`;
}
$('contact-search').addEventListener('input', (e) => { contacts.q = e.target.value; drawContacts(); });
function setContactSort(k, dir) {
  if (dir) { contacts.sort = k; contacts.dir = dir; }
  else if (contacts.sort === k) contacts.dir = -contacts.dir;
  else { contacts.sort = k; contacts.dir = k === 'last' ? -1 : 1; } // Last played starts newest-first
  $('contact-sort').value = `${contacts.sort}:${contacts.dir}`;
  drawContacts();
}
$('contact-sort').addEventListener('change', (e) => { const [k, d] = e.target.value.split(':'); setContactSort(k, Number(d)); });
document.querySelectorAll('[data-cseg]').forEach((b) => b.addEventListener('click', () => { contacts.seg = b.dataset.cseg; contacts.stat = 'all'; contacts.editing = null; drawContacts(); }));
document.querySelectorAll('[data-cstat]').forEach((b) => b.addEventListener('click', () => { contacts.stat = b.dataset.cstat; drawContacts(); }));
$('contact-fresh').addEventListener('click', () => { contacts.fresh = !contacts.fresh; drawContacts(); });
$('new-contact').addEventListener('click', () => { if (state.me.role !== 'admin') { contacts.seg = 'lead'; contacts.stat = 'all'; } contacts.editing = 'new'; drawContacts(); window.scrollTo(0, 0); });
$('view-contacts').addEventListener('click', async (e) => {
  if (swipeState.justSwiped) { swipeState.justSwiped = false; e.stopPropagation(); return; }
  const sd = e.target.closest('[data-swipe-del]');
  if (sd) { deleteLead(sd.dataset.swipeDel); return; }
  if (swipeState.open && !e.target.closest('.ct-swipe.open')) { closeSwipes(); return; }
  const so = e.target.closest('[data-csort]');
  if (so) { setContactSort(so.dataset.csort); return; }
  const ed = e.target.closest('[data-c-edit]');
  if (ed && !e.target.closest('a')) { contacts.editing = ed.dataset.cEdit; drawContacts(); return; }
  if (e.target.closest('[data-c-cancel]')) { contacts.editing = null; drawContacts(); return; }
  const del = e.target.closest('[data-c-del]');
  if (del) {
    if (del.dataset.confirm !== '1') { del.dataset.confirm = '1'; del.textContent = 'Tap again to delete'; return; }
    const { error } = await sb.from('contacts').delete().eq('id', del.dataset.cDel);
    if (error) { del.closest('form').querySelector('.c-msg').textContent = "Couldn't delete: " + error.message; return; }
    contacts.list = contacts.list.filter((c) => c.id !== del.dataset.cDel); contacts.editing = null; drawContacts();
  }
});
$('view-contacts').addEventListener('submit', async (e) => {
  const f = e.target.closest('.contact-form');
  if (!f) return;
  e.preventDefault();
  const row = { updated_at: new Date().toISOString() };
  CONTACT_FIELDS.forEach(([k]) => { const v = f.elements[k].value.trim(); row[k] = v === '' ? null : v; });
  row.segment = f.elements.segment.value;
  f.querySelector('.c-msg').textContent = 'Saving…';
  const id = f.dataset.id;
  const { data, error } = id ? await sb.from('contacts').update(row).eq('id', id).select().single() : await sb.from('contacts').insert(row).select().single();
  if (error) { f.querySelector('.c-msg').textContent = "Couldn't save: " + error.message; return; }
  contacts.list = contacts.list.filter((c) => c.id !== data.id).concat(data).sort((a, b) => a.venue.localeCompare(b.venue));
  contacts.editing = null;
  if (segOf(data) !== contacts.seg) { contacts.seg = segOf(data); contacts.stat = 'all'; }
  drawContacts();
});

/* ---------- Swipe left to delete a lead (admins), like email ----------
   Drag a lead row left: past halfway deletes it; a shorter drag reveals a Delete button.
   Every delete shows an Undo toast for 6 seconds. */
const SWIPE_BTN = 96;
const swipeState = { el: null, row: null, x0: 0, y0: 0, base: 0, dx: 0, active: false, open: null, justSwiped: false };
function setSwipeX(row, x, animate) { row.style.transition = animate ? 'transform .18s ease' : 'none'; row.style.transform = x ? `translateX(${x}px)` : ''; }
function closeSwipes() {
  document.querySelectorAll('.ct-swipe.open').forEach((w) => { w.classList.remove('open'); setSwipeX(w.querySelector('.ct-row'), 0, true); });
  swipeState.open = null;
}
$('contact-list').addEventListener('pointerdown', (e) => {
  const w = e.target.closest('.ct-swipe');
  if (!w || e.target.closest('a, button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
  if (swipeState.open && swipeState.open !== w) closeSwipes();
  Object.assign(swipeState, { el: w, row: w.querySelector('.ct-row'), x0: e.clientX, y0: e.clientY, base: w.classList.contains('open') ? -SWIPE_BTN : 0, dx: 0, active: false });
});
$('contact-list').addEventListener('pointermove', (e) => {
  const st = swipeState; if (!st.el) return;
  const dx = e.clientX - st.x0, dy = e.clientY - st.y0;
  if (!st.active) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { st.el = null; return; } // vertical scroll wins
    if (Math.abs(dx) < 10) return;
    st.active = true;
    st.el.classList.add('swiping');
    try { st.el.setPointerCapture(e.pointerId); } catch (_) {}
  }
  st.dx = Math.min(0, Math.max(-st.el.offsetWidth, st.base + dx));
  st.el.classList.toggle('arming', st.dx < -st.el.offsetWidth / 2);
  setSwipeX(st.row, st.dx, false);
});
function endSwipe() {
  const st = swipeState; if (!st.el) return;
  const w = st.el; st.el = null;
  if (!st.active) return;
  st.justSwiped = true; setTimeout(() => { st.justSwiped = false; }, 50);
  w.classList.remove('arming', 'swiping');
  if (st.dx < -w.offsetWidth / 2) { setSwipeX(st.row, -w.offsetWidth, true); deleteLead(w.dataset.swipe); return; }
  if (st.dx < -SWIPE_BTN / 2) { w.classList.add('open'); st.open = w; setSwipeX(st.row, -SWIPE_BTN, true); }
  else { w.classList.remove('open'); if (st.open === w) st.open = null; setSwipeX(st.row, 0, true); }
}
$('contact-list').addEventListener('pointerup', endSwipe);
$('contact-list').addEventListener('pointercancel', endSwipe);

let undoTimer;
async function deleteLead(id) {
  const c = contacts.list.find((x) => x.id === id);
  if (!c) return;
  swipeState.open = null;
  contacts.list = contacts.list.filter((x) => x.id !== id);
  drawContacts();
  const { error } = await sb.from('contacts').delete().eq('id', id);
  if (error) {
    contacts.list = contacts.list.concat(c).sort((a, b) => a.venue.localeCompare(b.venue)); drawContacts();
    showUndo(`Couldn't delete ${c.venue}: ${error.message}`, null); return;
  }
  showUndo(`Deleted ${c.venue}`, async () => {
    const { data, error: e2 } = await sb.from('contacts').insert(c).select().single();
    if (e2) { showUndo("Couldn't undo: " + e2.message, null); return; }
    contacts.list = contacts.list.concat(data).sort((a, b) => a.venue.localeCompare(b.venue)); drawContacts();
  });
}
function showUndo(text, onUndo) {
  const t = $('contact-toast');
  t.querySelector('span').textContent = text;
  const b = t.querySelector('button');
  b.hidden = !onUndo;
  b.onclick = () => { t.hidden = true; clearTimeout(undoTimer); if (onUndo) onUndo(); };
  t.hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => { t.hidden = true; }, 6000);
}

/* ---------- Song previews (30-second clips from Apple / iTunes) ----------
   vote_songs.itunes_id holds the matched Apple track. The clip URL is looked up when
   someone taps play (links can change, so they aren't stored). Songs without a match
   are searched by title + artist on the spot. One clip plays at a time. */
async function previewUrl(s) {
  if (preview.urls[s.id] !== undefined) return preview.urls[s.id];
  let url = null;
  try {
    if (s.itunes_id) {
      const j = await (await fetch(`https://itunes.apple.com/lookup?id=${s.itunes_id}&country=US`)).json();
      url = j.results && j.results[0] && j.results[0].previewUrl || null;
    }
    if (!url && (s.artist || '').trim()) {
      const title = s.title.replace(/\s*\([^)]*version\)/i, '');
      const artist = (s.artist || '').replace(/\s*\(.*$/, '').split(/\s+(?:ft\.?|feat\.?|&)\s+|,/i)[0];
      const j = await (await fetch('https://itunes.apple.com/search?entity=song&limit=10&country=US&term=' + encodeURIComponent(`${title} ${artist}`.trim()))).json();
      const t = vNorm(title).slice(0, 12), a = vNorm(artist).slice(0, 6);
      const hit = (j.results || []).find((x) => x.previewUrl && vNorm(x.trackName).startsWith(t) && (!a || vNorm(x.artistName).includes(a)));
      url = hit ? hit.previewUrl : null;
    }
  } catch (e) { url = null; }
  preview.urls[s.id] = url;
  return url;
}

async function togglePreview(id) {
  if (preview.id === id) { preview.audio.pause(); preview.id = null; drawSongList(); return; }
  const s = vote.songs.find((x) => x.id === id);
  if (!s) return;
  preview.audio.pause();
  preview.id = id; preview.loading = true; drawSongList();
  const url = await previewUrl(s);
  if (preview.id !== id) return; // tapped something else meanwhile
  preview.loading = false;
  if (!url) { preview.id = null; drawSongList(); voteToast(`No Apple preview for ${s.title}. Tap the arrow to hear it on YouTube.`); return; }
  preview.audio.src = url;
  try { await preview.audio.play(); } catch (e) { preview.id = null; voteToast('Tap play again to start the preview.'); }
  drawSongList();
}

/* ---------- Hide songs (per voter) ----------
   Swipe a song left (or drag with a mouse) to hide it from your list; "Show songs I hid" brings them back.
   Hiding a song you voted for takes the vote back. Hidden lists reset when a round ends. */
const isHidden = (id) => vote.hidden.some((h) => h.song_id === id && h.voter === vote.as);
async function hideSong(id) {
  const s = vote.songs.find((x) => x.id === id);
  if (!s || isHidden(id)) return;
  const me = vote.as;
  const hadVote = iVoted(id);
  if (hadVote) await toggleVote(id);
  vote.hidden.push({ voter: me, song_id: id });
  vSwipe.open = null;
  drawSongList();
  const { error } = await sb.from('vote_hidden').insert({ voter: me, song_id: id });
  if (error) { vote.hidden = vote.hidden.filter((h) => !(h.voter === me && h.song_id === id)); drawSongList(); voteToast("Couldn't hide: " + error.message); return; }
  showUndo(`Hid ${s.title}${hadVote ? ' (vote taken back)' : ''}`, () => unhideSong(id, me));
}
async function unhideSong(id, who) {
  const me = who || vote.as;
  vote.hidden = vote.hidden.filter((h) => !(h.voter === me && h.song_id === id));
  vSwipe.open = null;
  drawSongList();
  const { error } = await sb.from('vote_hidden').delete().eq('voter', me).eq('song_id', id);
  if (error) { vote.hidden.push({ voter: me, song_id: id }); drawSongList(); voteToast("Couldn't unhide: " + error.message); }
}

const V_ACT = 96;
const vSwipe = { el: null, row: null, x0: 0, y0: 0, base: 0, dx: 0, active: false, open: null, justSwiped: false };
function setVX(row, x, anim) { row.style.transition = anim ? 'transform .18s ease' : 'none'; row.style.transform = x ? `translateX(${x}px)` : ''; }
function closeVoteSwipes() {
  document.querySelectorAll('.vote-li.open').forEach((w) => { w.classList.remove('open'); setVX(w.querySelector('.vote-row'), 0, true); });
  vSwipe.open = null;
}
['vote-new', 'vote-list'].forEach((cid) => {
  const c = $(cid);
  c.addEventListener('pointerdown', (e) => {
    const w = e.target.closest('.vote-li');
    if (!w || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (vSwipe.open && vSwipe.open !== w) closeVoteSwipes();
    Object.assign(vSwipe, { el: w, row: w.querySelector('.vote-row'), x0: e.clientX, y0: e.clientY, base: w.classList.contains('open') ? -V_ACT : 0, dx: 0, active: false });
  });
  c.addEventListener('pointermove', (e) => {
    const st = vSwipe; if (!st.el) return;
    const dx = e.clientX - st.x0, dy = e.clientY - st.y0;
    if (!st.active) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { st.el = null; return; }
      if (Math.abs(dx) < 12) return;
      st.active = true; st.el.classList.add('swiping');
      try { st.el.setPointerCapture(e.pointerId); } catch (_) {}
    }
    st.dx = Math.min(0, Math.max(-st.el.offsetWidth, st.base + dx));
    st.el.classList.toggle('arming', st.dx < -st.el.offsetWidth * 0.4);
    setVX(st.row, st.dx, false);
  });
  const end = () => {
    const st = vSwipe; if (!st.el) return;
    const w = st.el; st.el = null;
    if (!st.active) return;
    st.justSwiped = true; setTimeout(() => { st.justSwiped = false; }, 60);
    w.classList.remove('arming', 'swiping');
    const id = w.dataset.vswipe;
    if (st.dx < -w.offsetWidth * 0.4) { setVX(st.row, -w.offsetWidth, true); setTimeout(() => (isHidden(id) ? unhideSong(id) : hideSong(id)), 150); return; }
    if (st.dx < -V_ACT / 2) { w.classList.add('open'); st.open = w; setVX(st.row, -V_ACT, true); }
    else { w.classList.remove('open'); if (st.open === w) st.open = null; setVX(st.row, 0, true); }
  };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
});

/* ---------- Rounds (admin) ----------
   End a round: cut songs at or below a vote count (or keep the top N per genre for the final cut),
   archive the votes to vote_history, then reset votes and hidden lists. Done by end_vote_round() in the database. */
function cutPlan() {
  const top = $('cut-top').checked;
  const max = Math.max(0, parseInt($('cut-max').value, 10) || 0);
  const out = {};
  ['rock', 'country'].forEach((g) => {
    const live = vote.songs.filter((s) => s.genre === g).map((s) => vCount(s.id)).sort((a, b) => b - a);
    let keep;
    if (top) { const line = live[vote.settings.target - 1]; keep = line === undefined ? live.length : live.filter((n) => n >= line).length; }
    else keep = live.filter((n) => n > max).length;
    out[g] = { total: live.length, keep, cut: live.length - keep };
  });
  return { top, max, out };
}
// Who still has votes to use this round. A voter is "required" when they're the main person on their
// login (lowest sort on that email); partners voting through someone else's login are optional.
function voteProgress() {
  const firstOnLogin = {};
  [...vote.voters].sort((a, b) => a.sort - b.sort).forEach((v) => { if (!(v.login_email in firstOnLogin)) firstOnLogin[v.login_email] = v.name; });
  const need = (g) => Math.min(vote.settings.votes_per_genre, vote.songs.filter((s) => s.genre === g).length);
  const ids = new Set(vote.songs.map((s) => s.id));
  return [...vote.voters].sort((a, b) => a.sort - b.sort).map((v) => {
    const used = (g) => vote.votes.filter((x) => x.voter === v.name && ids.has(x.song_id) && vGenre(x.song_id) === g).length;
    const r = { name: v.name, required: firstOnLogin[v.login_email] === v.name,
      rock: used('rock'), country: used('country'), needRock: need('rock'), needCountry: need('country') };
    r.done = r.rock >= r.needRock && r.country >= r.needCountry;
    return r;
  });
}
function drawProgress() {
  const p = voteProgress();
  $('vote-progress-list').innerHTML = p.map((r) => `<li class="${r.done ? 'is-done' : ''}">
    <span class="pg-name">${r.done ? '✓ ' : ''}${esc(r.name)}${r.required ? '' : ' <span class="muted small">(optional)</span>'}</span>
    <span class="pg-n">Rock ${r.rock}/${r.needRock}</span><span class="pg-n">Country ${r.country}/${r.needCountry}</span></li>`).join('');
}
function drawRoundAdmin() {
  const st = vote.settings;
  $('round-admin-head').textContent = `End round ${st.round}`;
  $('cut-target').textContent = st.target;
  if (document.activeElement !== $('cut-max')) $('cut-max').value = Math.max(0, (st.cutoff || 3) - 1);
  $('cut-keep').checked = !!st.carry_votes;
  $('cut-help').textContent = st.carry_votes
    ? "Saves this round's votes to history, cuts those songs and gives back only the votes on them. Everyone's other votes and hidden songs carry into the next round."
    : "Saves this round's votes to history, cuts those songs, then clears everyone's votes and hidden songs and opens the next round.";
  $('cut-max').disabled = $('cut-top').checked;
  const p = cutPlan();
  const line = (g, n) => `${g}: cuts ${n.cut} of ${n.total}, leaves ${n.keep}${n.keep < st.target ? ` (under ${st.target}!)` : ''}`;
  const waiting = voteProgress().filter((r) => r.required && !r.done).map((r) => r.name);
  const force = $('cut-force').checked;
  $('cut-preview').textContent = `${line('Rock', p.out.rock)} · ${line('Country', p.out.country)}` +
    (waiting.length ? ` · Waiting on ${waiting.join(', ')} to use all their votes${force ? ' (ending anyway)' : ''}.` : ' · Everyone with a login is done.');
  const b = $('end-round-btn');
  b.disabled = waiting.length > 0 && !force;
  if (b.dataset.confirm !== '1') b.textContent = `End round ${st.round}`;
}
$('cut-max').addEventListener('input', async () => {
  const max = Math.max(0, parseInt($('cut-max').value, 10) || 0);
  drawRoundAdmin();
  // keep everyone's "N+ votes stay in" text and the Results cut line in step
  vote.settings.cutoff = max + 1;
  $('vote-cutoff-text').textContent = max + 1;
  clearTimeout(window.__cutSave);
  window.__cutSave = setTimeout(() => sb.from('vote_settings').update({ cutoff: max + 1 }).eq('id', 1), 600);
});
$('cut-top').addEventListener('change', drawRoundAdmin);
$('cut-force').addEventListener('change', drawRoundAdmin);
$('cut-keep').addEventListener('change', async (e) => {
  vote.settings.carry_votes = e.target.checked;
  drawVote();
  const { error } = await sb.from('vote_settings').update({ carry_votes: e.target.checked }).eq('id', 1);
  if (error) voteToast("Couldn't save: " + error.message);
});
$('end-round-btn').addEventListener('click', async () => {
  const b = $('end-round-btn');
  const p = cutPlan();
  if (b.dataset.confirm !== '1') {
    b.dataset.confirm = '1';
    b.textContent = `Tap again: cut ${p.out.rock.cut} rock + ${p.out.country.cut} country${vote.settings.carry_votes ? '' : ' and reset votes'}`;
    setTimeout(() => { b.dataset.confirm = ''; drawRoundAdmin(); }, 6000);
    return;
  }
  b.dataset.confirm = ''; b.disabled = true; b.textContent = 'Ending round…';
  const force = $('cut-force').checked;
  const keep_votes = !!vote.settings.carry_votes;
  const { data, error } = await sb.rpc('end_vote_round', p.top ? { keep_top: vote.settings.target, force, keep_votes } : { cut_max: p.max, force, keep_votes });
  $('cut-force').checked = false;
  b.disabled = false;
  if (error) { voteToast("Couldn't end the round: " + error.message); drawRoundAdmin(); return; }
  await loadVotes();
  drawVote();
  voteToast(`Round ${data.ended} done. Cut ${data.cut_rock} rock and ${data.cut_country} country. ${data.left_rock} rock and ${data.left_country} country left. ` +
    (data.kept_votes ? `${data.returned} votes on cut songs given back; other votes carry over.` : 'Votes reset.'));
});
// Tapping anywhere outside an open song swipe closes it.
document.addEventListener('pointerdown', (e) => { if (vSwipe.open && !e.target.closest('.vote-li.open')) closeVoteSwipes(); });
