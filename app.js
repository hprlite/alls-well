// How's Everyone: the page's script. It holds no names or messages; everything comes from the engine.
(function () {
  var API = 'https://n8n-ja2h.srv1857775.hstgr.cloud/webhook/checkin-app';
  var KEY = 'checkin-pass';
  var $ = function (id) { return document.getElementById(id); };
  var state = null, busy = false, armed = false, armTimer = null;
  var dirty = false;          // My settings has changes that are not saved yet: a refresh must not wipe them
  // The phone nudge (step 1). The engine says who may turn it on (me.nudge_ok); this phone must be able to show notifications.
  // PUSH_KEY is the public half of the engine's key pair: not a secret, every phone that turns nudges on is handed it.
  var PUSH_KEY = 'BKDrottc5zD-f_-wI-f_lcqarfJhhXomt2060X2RSlNb0OoKstZ90g0R0JOZmnL_-cMsjwk7bsVUUmREBl3hsPo';
  var CAN_PUSH = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  var nudgeSub = null;        // this phone's notification address, once nudges are on for it

  function getPass() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function setPass(v) { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch (e) {} keepPass(v); }
  // A copy of the pass where the background part (sw.js) can read it: when a nudge arrives it asks the engine
  // whether someone needs help. Same phone, same app only; signing out removes it.
  function keepPass(v) {
    try {
      if (!('caches' in window)) return;
      caches.open('hows-everyone-pass').then(function (c) { return v ? c.put('./pass-for-nudges', new Response(v)) : c.delete('./pass-for-nudges'); }).catch(function () {});
    } catch (e) {}
  }

  function ask(body) {
    body.pass = getPass();
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { if (!r.ok) throw new Error('The engine answered ' + r.status); return r.json(); });
  }

  function showSignin(on) {
    document.body.classList.remove('loading');
    document.body.classList.toggle('show-signin', on);
  }

  // Times
  function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function clock(d) { return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase(); }
  function when(iso) {
    if (!iso) return '';
    var d = new Date(iso), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
    if (isNaN(d)) return '';
    if (sameDay(d, now)) return clock(d);
    if (sameDay(d, y)) return 'yesterday';
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  function whenLong(iso) {
    var d = new Date(iso), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
    if (sameDay(d, now)) return 'today, ' + clock(d);
    if (sameDay(d, y)) return 'yesterday, ' + clock(d);
    return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  }
  // Under a person: today the time, the last 5 days the weekday ("Thu"), older the date ("Dec 18").
  function lastSeen(iso) {
    var d = new Date(iso), now = new Date();
    if (!iso || isNaN(d)) return 'not yet';
    if (sameDay(d, now)) return clock(d);
    var days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
    if (days <= 5) return d.toLocaleDateString([], { weekday: 'short' });
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  function today(iso) { return !!iso && sameDay(new Date(iso), new Date()); }

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function render(s, celebrate) {
    state = s;
    var me = s.me, hour = new Date().getHours();
    $('hello').textContent = (hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening') + ', ' + me.name;
    $('who').textContent = 'Signed in as ' + me.name + '.';

    var mineRow = s.people.filter(function (p) { return p.me; })[0], standby = !!(mineRow && mineRow.standby);
    var done = today(me.last_checkin), well = $('well');
    // On standby (all five steps off): no Doing OK button, and a few plain lines in its place.
    well.hidden = standby; $('last').hidden = standby; $('standby').hidden = !standby;
    if (standby) $('note').classList.remove('on');
    well.classList.toggle('done', done);
    $('wellSmall').textContent = done ? 'Checked in \u2713' : 'Tap to check in';
    $('sub').textContent = standby ? 'You are here for the group.' : done ? 'Thanks. Everyone can see you are fine.' : 'One tap lets everyone know you are fine today.';
    var last = $('last'); last.textContent = '';
    if (me.last_checkin) { last.appendChild(document.createTextNode('Last check-in: ')); last.appendChild(el('span', '', whenLong(me.last_checkin) + (done ? '. Tap again any time.' : ''))); }
    else last.appendChild(el('span', '', 'You have not checked in yet.'));
    if (celebrate) pop();

    var box = $('people'); box.textContent = '';
    s.people.forEach(function (p) {
      var idle = !!p.standby && !p.help_since;
      var ok = today(p.last_checkin) && !idle, gone = (!!p.away || idle) && !p.help_since;
      var d = el('div', 'p' + (p.help_since ? ' sos' : gone ? ' away' : ok ? ' ok' : ''));
      d.appendChild(el('div', 'av', p.help_since ? '!' : ok ? '\u2713' : (p.name || '?').charAt(0).toUpperCase()));
      d.appendChild(el('b', '', p.me ? 'You' : p.name));
      d.appendChild(el('i', '', p.help_since ? 'needs help' : idle ? 'on standby' : gone ? 'away' : lastSeen(p.last_checkin)));
      box.appendChild(d);
    });

    var feed = $('feed'); feed.textContent = '';
    if (!s.posts.length) feed.appendChild(el('li', 'empty', 'Nothing here yet. Say hello.'));
    s.posts.forEach(function (p) {
      var li = el('li', (p.kind === 'help' ? 'sos' : p.kind === 'ok' ? 'well-note' : p.kind === 'note' ? 'app-note' : '') + (p.mine && p.kind !== 'help' ? ' me' : ''));
      li.appendChild(el('span', 'who', p.mine ? 'You' : p.name));
      li.appendChild(el('span', 'when', when(p.at)));
      li.appendChild(el('p', '', p.text));
      feed.appendChild(li);
    });

    // Help: mine, or someone else's
    var others = s.people.filter(function (p) { return p.help_since && !p.me; });
    var alertBox = $('alert'), help = $('help');
    if (me.help_since) {
      $('alertText').textContent = 'Everyone in the group can see that you need help.';
      $('alertBtn').hidden = false; alertBox.classList.add('on'); help.textContent = 'Alert sent';
    } else if (!armed) {
      help.textContent = 'Need help';
      if (others.length) {
        $('alertText').textContent = others.map(function (p) { return p.name; }).join(' and ') + (others.length > 1 ? ' need' : ' needs') + ' help. Please check on them.';
        $('alertBtn').hidden = true; alertBox.classList.add('on');
      } else alertBox.classList.remove('on');
    }

    if (!dirty) fillSettings(me);
    drawPlan();
    drawPeople(s);
  }

  // ---- My settings: my email, the wait, the five steps, away ----
  var STEP_WORDS = ['A nudge on my phone', 'An email to me', 'A post in the group', 'An email to the others', 'Marked as Need help'];
  function box(n) { return document.querySelector('input[data-t="' + n + '"]'); }
  function fillSettings(me) {
    var st = me.settings || {}, on = st.on || [], wait = st.wait || [];
    $('em').value = me.email || '';
    $('h0').value = String(st.start || 24);
    for (var n = 1; n <= 5; n++) {
      box(n).checked = on[n - 1] !== false;
      if (n > 1) $('h' + n).value = String(wait[n - 1] == null ? 3 : wait[n - 1]);
    }
    $('nudgesOff').checked = !!st.nudges_off;
    $('away').checked = !!st.away_until;
    $('awayRow').hidden = !st.away_until;
    $('back').value = st.away_until || inDays(7);
    $('testBox').hidden = !me.admin;
    if (me.admin) $('testTo').value = me.test_mail_to || '';
    $('fam').value = st.family || '';
    var famCount = st.family ? st.family.split(',').length : 0;
    $('famNote').textContent = famCount && (me.family_on || 0) < famCount
      ? 'Saved. Email is not switched on for ' + (me.family_on ? 'some of these addresses' : 'these addresses') + ' yet, so for now they are skipped.'
      : 'Only emailed if I am marked as Need help. They do not need the app. The others never see these.';
    $('emNote').textContent = me.email && !me.mail_on
      ? 'Saved. Email is not switched on for this address yet, so the email steps are skipped for now.'
      : 'Only used for the messages below. The others never see it.';
    drawNudge();
  }

  // ---- Step 1, the phone nudge: on or off for this phone ----
  function nudgeOn() { return !!(state && state.me.nudge_ok && CAN_PUSH && nudgeSub && Notification.permission === 'granted'); }
  function drawNudge() {
    var ok = !!(state && state.me.nudge_ok), on = nudgeOn();
    var iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    // The step 1 switch is never locked: switching all five off is how someone goes on standby, from any phone.
    $('nudgeBox').hidden = !(ok && CAN_PUSH);
    $('nudgeOn').hidden = on; $('nudgeTest').hidden = !on; $('nudgeOff').hidden = !on;
    // The obvious ask on the main screen (Dave, 12/27): nudges are how the app reaches people, so a phone without
    // them says so right under the button. Even with their own reminders off, a phone needs nudges to hear a friend's emergency.
    var said = CAN_PUSH && Notification.permission === 'denied';
    $('nudgeAsk').hidden = !(ok && !on && (CAN_PUSH || iphone));
    $('nudgeAskGo').hidden = !CAN_PUSH || said;
    $('nudgeAskText').textContent = !CAN_PUSH ? 'To get nudges on this iPhone, open the app from its Home Screen icon (in Safari: Share, then Add to Home Screen).'
      : said ? 'This phone said no to notifications. To change that, open the phone\u2019s Settings, then Notifications, then How\u2019s Everyone.'
      : 'They are how the app reaches you if you miss a check-in, and how you hear right away that a friend needs help.';
    $('what1').textContent = !ok ? 'Not ready yet: phone notifications are still being tested. This step is skipped for now.'
      : !CAN_PUSH ? (iphone ? 'To get nudges on this iPhone, open the app from its Home Screen icon (in Safari: Share, then Add to Home Screen), then come back here.'
        : 'This browser cannot show notifications from the app, so this step is skipped on this phone.')
      : on ? 'A notification on this phone from the app. Nobody else sees it. Nudges are on for this phone, and it will also buzz if someone else needs help.'
      : 'A notification on my phone from the app. Nobody else sees it. Each phone is turned on by itself:';
    drawPlan();
  }
  function keyBytes(b64) {
    var s = atob(b64.replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function findNudge() {
    if (!CAN_PUSH) return;
    navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); })
      .then(function (sub) { nudgeSub = sub; if (state) drawNudge(); }).catch(function () {});
  }
  var msgAt = 'nudgeMsg';     // where the turning-on messages show: in My settings, or under the ask on the main screen
  function sendNudge(done) {
    go({ action: 'nudge_on', endpoint: nudgeSub.endpoint }, function () { drawNudge(); note(msgAt === 'nudgeAskMsg' ? 'appMsg' : msgAt, done); }, function (why) {
      note(msgAt, why === 'notyet' ? 'Nudges are not switched on for you yet.' : why === 'address' ? 'This phone gave an address the app does not know. Please tell David.' : 'That did not work. Please try again.', true);
    });
  }
  var NUDGE_SAYS = 'It says \u201cHave you tapped Doing OK today?\u201d';
  function turnOn(where) {
    msgAt = where;
    note(msgAt, 'Asking this phone\u2026');
    Promise.resolve(Notification.requestPermission()).then(function (answer) {
      if (answer !== 'granted') throw new Error('no');
      return navigator.serviceWorker.ready;
    }).then(function (reg) {
      return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(PUSH_KEY) });
    }).then(function (sub) {
      nudgeSub = sub;
      sendNudge('Nudges are on for this phone. A test nudge is on its way. ' + NUDGE_SAYS);
    }).catch(function (e) {
      note(msgAt, e && e.message === 'no'
        ? 'This phone said no to notifications. To change that, open the phone\u2019s Settings, then Notifications, then How\u2019s Everyone.'
        : 'This phone could not turn nudges on. Please tell David what it said: ' + (e && e.message ? e.message : 'nothing'), true);
      drawNudge();
    });
  }
  $('nudgeOn').addEventListener('click', function () { turnOn('nudgeMsg'); });
  $('nudgeAskGo').addEventListener('click', function () { turnOn('nudgeAskMsg'); });
  $('nudgeTest').addEventListener('click', function () { msgAt = 'nudgeMsg'; if (nudgeSub) sendNudge('A test nudge is on its way. ' + NUDGE_SAYS + ' Close the app to see it arrive.'); });
  $('nudgeOff').addEventListener('click', function () {
    if (!nudgeSub) return;
    var sub = nudgeSub;
    go({ action: 'nudge_off', endpoint: sub.endpoint }, function () {
      sub.unsubscribe().catch(function () {}).then(function () { nudgeSub = null; drawNudge(); note('nudgeMsg', 'Nudges are off for this phone.'); });
    }, function () { note('nudgeMsg', 'That did not work. Please try again.', true); });
  });
  function inDays(n) { var d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function readSettingsForm() {
    var on = [], wait = [0];
    for (var n = 1; n <= 5; n++) { on.push(box(n).checked); if (n > 1) wait.push(Number($('h' + n).value)); }
    return { start: Number($('h0').value), on: on, wait: wait, away_until: $('away').checked ? $('back').value : '', nudges_off: $('nudgesOff').checked, family: $('fam').value };
  }
  // Anything due in the quiet hours (9 pm to 7 am) waits until 7 am.
  function hold(d) {
    var h = d.getHours(), out = new Date(d);
    if (h >= 21) { out.setDate(out.getDate() + 1); out.setHours(7, 0, 0, 0); }
    else if (h < 7) { out.setHours(7, 0, 0, 0); }
    return out;
  }
  function sayWhen(d) {
    var now = new Date(), days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
    var day = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    return day + ' at ' + clock(d);
  }
  // The plain-words line: when each step would happen, from my last tap.
  function drawPlan() {
    var list = $('plan'); list.textContent = '';
    var f = readSettingsForm(), last = state && state.me.last_checkin ? new Date(state.me.last_checkin) : null;
    var base = last && !isNaN(last) ? last : new Date();
    var hasMail = !!$('em').value.trim(), any = false, away = $('away').checked;
    var usable = [f.on[0] && nudgeOn() && !f.nudges_off, f.on[1] && hasMail, f.on[2], f.on[3], f.on[4]];
    var at = new Date(base.getTime() + f.start * 36e5);
    for (var i = 0; i < 5; i++) {
      document.getElementById('t' + (i + 1)).classList.toggle('off', !usable[i]);
      if (!usable[i] || away) continue;
      at = hold(new Date(at.getTime() + f.wait[i] * 36e5));
      list.appendChild(el('li', '', STEP_WORDS[i] + ', ' + sayWhen(at))); any = true;
    }
    var allOff = !f.on.some(Boolean);
    $('standbyNote').hidden = !allOff;
    $('planHead').textContent = allOff ? 'All five are off: I am on standby.' : away ? "While I'm away, nothing happens."
      : !any ? 'None of the switched-on steps can happen yet, so nothing happens if I miss a check-in.'
      : last ? 'From my last tap (' + sayWhen(base) + '), if I do not tap again:' : 'If I tapped Doing OK right now and then not again:';
  }
  function changed() { dirty = true; $('saved').textContent = ''; $('awayRow').hidden = !$('away').checked; drawPlan(); }
  ['em', 'fam', 'h0', 'h2', 'h3', 'h4', 'h5', 'away', 'back', 'testTo', 'nudgesOff'].forEach(function (id) { $(id).addEventListener('input', changed); $(id).addEventListener('change', changed); });
  for (var t = 1; t <= 5; t++) box(t).addEventListener('change', changed);
  function note(id, text, bad) { var n = $(id); n.textContent = text || ''; n.classList.toggle('bad', !!bad); }
  $('save').addEventListener('click', function () {
    if ($('away').checked && !$('back').value) { note('saved', 'Pick the day you are back.', true); return; }
    var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    var body = { action: 'settings', email: $('em').value.trim(), settings: readSettingsForm(), tz: tz };
    if (state && state.me.admin) body.test_mail_to = $('testTo').value;
    note('saved', 'Saving\u2026');
    dirty = false;
    go(body, function () { note('saved', 'Saved.'); }, function (why) {
      dirty = true;
      note('saved', why === 'email' ? 'That email address does not look right.'
        : why === 'family' ? 'Check the family addresses: up to five, with a comma or a space between them.' : 'That did not save. Please try again.', true);
    });
  });

  // ---- The People box: only the person who runs the group sees it ----
  var sure = '';   // which button is waiting for its second tap
  function drawPeople(s) {
    var boxEl = $('peopleBox'); boxEl.hidden = !s.me.admin;
    if (!s.me.admin) return;
    var list = $('peopleList'); list.textContent = '';
    s.people.forEach(function (p) {
      var row = el('div', 'person'), who = el('div', '', p.me ? p.name + ' (you)' : p.name), btns = el('div', 'btns');
      var bits = [p.locked ? 'locked out' : p.signed_in ? 'signed in' : "added, hasn't signed in yet", p.has_email ? 'has an email' : 'no email yet'];
      bits.push(p.phones ? 'nudges on (' + p.phones + (p.phones > 1 ? ' phones)' : ' phone)') : 'no phone with nudges on');
      if (p.nudges_off) bits.push('own reminders off');
      if (p.standby) bits.push('on standby');
      if (p.away) bits.push('away');
      who.appendChild(el('span', '', bits.join(' \u00b7 ')));
      row.appendChild(who);
      if (!p.me && p.id > 0) {
        if (p.signed_in || p.locked) btns.appendChild(twoTap('reset' + p.id, 'Reset sign-in words', { action: 'people_reset', id: p.id }, p.name + ' can now sign in with new words.'));
        btns.appendChild(twoTap('remove' + p.id, 'Remove', { action: 'people_remove', id: p.id }, p.name + ' was removed.'));
      }
      row.appendChild(btns); list.appendChild(row);
    });
  }
  function twoTap(key, label, body, done) {
    var b = el('button', 'ghost' + (sure === key ? ' sure' : ''), sure === key ? 'Tap again to confirm' : label); b.type = 'button';
    b.addEventListener('click', function () {
      if (sure !== key) { sure = key; if (state) drawPeople(state); setTimeout(function () { if (sure === key) { sure = ''; if (state) drawPeople(state); } }, 6000); return; }
      sure = ''; note('peopleMsg', '');
      go(body, function () { note('peopleMsg', done); }, function () { note('peopleMsg', 'That did not work. Please try again.', true); });
    });
    return b;
  }
  function addPerson() {
    var name = $('addName').value.trim(); if (!name) return;
    note('peopleMsg', '');
    go({ action: 'people_add', new_name: name }, function () {
      $('addName').value = ''; note('peopleMsg', name + ' was added. Their first sign-in sets their words.');
      setTimeout(function () { go({ action: 'state' }); }, 1500);   // picks up the new row, so its buttons appear
    }, function (why) { note('peopleMsg', why === 'taken' ? 'Someone with that name is already in the group.' : 'That did not work. Please try again.', true); });
  }
  $('standbyGo').addEventListener('click', function () { $('set').open = true; $('t1').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('addGo').addEventListener('click', addPerson);
  $('addName').addEventListener('keydown', function (e) { if (e.key === 'Enter') addPerson(); });

  function pop() {
    var well = $('well');
    well.classList.remove('pop'); void well.offsetWidth; well.classList.add('pop');
    var colors = ['#f2b84b', '#2f7d5b', '#e9805a', '#7fb7e0'];
    for (var k = 0; k < 14; k++) {
      var sp = el('span', 'spark'), ang = (Math.PI * 2 * k) / 14, r = 7 + Math.random() * 3;
      sp.style.setProperty('--dx', Math.cos(ang) * r + 'rem'); sp.style.setProperty('--dy', Math.sin(ang) * r + 'rem');
      sp.style.background = colors[k % 4]; well.appendChild(sp);
      setTimeout((function (n) { return function () { n.remove(); }; })(sp), 950);
    }
  }

  function say(text) { $('appMsg').textContent = text || ''; }

  function go(body, after, failed) {
    if (busy) { if (failed) failed('busy'); return; } busy = true; say('');
    ask(body).then(function (r) {
      busy = false;
      if (r.ok) { showSignin(false); render(r, body.action === 'checkin'); if (after) after(r); return; }
      if (r.error === 'signin') { setPass(''); showSignin(true); return; }
      if (failed) { failed(r.error); return; }
      if (r.error !== 'empty') say('That did not work. Please try again.');
    }).catch(function () { busy = false; document.body.classList.remove('loading'); if (failed) failed('net'); say('Could not reach the group just now. Check your connection and try again.'); });
  }

  // Check in, then an optional note
  $('well').addEventListener('click', function () { go({ action: 'checkin' }, function () { $('note').classList.add('on'); }); });
  function postNote() { var v = $('noteIn').value.trim(); if (!v) return; go({ action: 'post', kind: 'ok', text: v }, function () { $('noteIn').value = ''; $('note').classList.remove('on'); }); }
  $('notePost').addEventListener('click', postNote);
  $('noteIn').addEventListener('keydown', function (e) { if (e.key === 'Enter') postNote(); });

  // A plain post
  function post() { var v = $('sayIn').value.trim(); if (!v) return; go({ action: 'post', text: v }, function () { $('sayIn').value = ''; }); }
  $('sayPost').addEventListener('click', post);
  $('sayIn').addEventListener('keydown', function (e) { if (e.key === 'Enter') post(); });

  // Need help: two taps
  function disarm() { armed = false; clearTimeout(armTimer); $('help').classList.remove('armed'); if (state) render(state); }
  $('help').addEventListener('click', function () {
    if (state && state.me.help_since) return;
    if (!armed) {
      armed = true; $('help').classList.add('armed'); $('help').textContent = 'Tap again';
      $('alertText').textContent = 'Tap the red button once more to alert everyone in the group.';
      $('alertBtn').hidden = true; $('alert').classList.add('on');
      armTimer = setTimeout(disarm, 6000);
      return;
    }
    armed = false; clearTimeout(armTimer); $('help').classList.remove('armed');
    go({ action: 'help' }, function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
  });
  $('alertBtn').addEventListener('click', function () { go({ action: 'okay' }); });

  // Sign in and out
  var WHY = {
    name: 'We do not know that name yet. Ask David to add you.',
    short: 'Your sign-in words need to be a little longer (6 letters or more).',
    words: 'Those are not the sign-in words for that name. Try again, or ask David.',
    locked: 'Too many wrong tries. Ask David to unlock your name.'
  };
  function signin() {
    var name = $('siName').value.trim(), words = $('siCode').value.trim();
    if (!name || !words) { $('siMsg').textContent = 'Type your first name and your sign-in words.'; return; }
    if (busy) return; busy = true; $('siMsg').textContent = '';
    ask({ action: 'signin', name: name, words: words }).then(function (r) {
      busy = false;
      if (!r.ok) { $('siMsg').textContent = WHY[r.error] || 'That did not work. Please try again.'; return; }
      setPass(r.pass); $('siCode').value = ''; showSignin(false); render(r);
      if (r.first) say('Welcome. Those are now your sign-in words: keep them for your next phone.');
    }).catch(function () { busy = false; $('siMsg').textContent = 'Could not reach the group just now. Check your connection and try again.'; });
  }
  $('siGo').addEventListener('click', signin);
  $('siCode').addEventListener('keydown', function (e) { if (e.key === 'Enter') signin(); });
  $('out').addEventListener('click', function () { setPass(''); state = null; dirty = false; showSignin(true); });

  // Keep the page fresh while it is open
  function refresh() { if (getPass() && !busy && !armed && document.visibilityState === 'visible') go({ action: 'state' }); }
  setInterval(refresh, 30000);
  document.addEventListener('visibilitychange', refresh);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(findNudge).catch(function () {});
  keepPass(getPass());   // a phone that signed in before this was added gets its copy now
  if (getPass()) go({ action: 'state' }); else showSignin(true);
})();
