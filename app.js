// How's Everyone: the page's script. It holds no names or messages; everything comes from the engine.
(function () {
  var API = 'https://n8n-ja2h.srv1857775.hstgr.cloud/webhook/checkin-app';
  var KEY = 'checkin-pass';
  var $ = function (id) { return document.getElementById(id); };
  var state = null, busy = false, armed = false, armTimer = null;

  function getPass() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function setPass(v) { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch (e) {} }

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

    var done = today(me.last_checkin), well = $('well');
    well.classList.toggle('done', done);
    $('wellSmall').textContent = done ? 'Checked in \u2713' : 'Tap to check in';
    $('sub').textContent = done ? 'Thanks. Everyone can see you are fine.' : 'One tap lets everyone know you are fine today.';
    var last = $('last'); last.textContent = '';
    if (me.last_checkin) { last.appendChild(document.createTextNode('Last check-in: ')); last.appendChild(el('span', '', whenLong(me.last_checkin) + (done ? '. Tap again any time.' : ''))); }
    else last.appendChild(el('span', '', 'You have not checked in yet.'));
    if (celebrate) pop();

    var box = $('people'); box.textContent = '';
    s.people.forEach(function (p) {
      var ok = today(p.last_checkin), d = el('div', 'p' + (p.help_since ? ' sos' : ok ? ' ok' : ''));
      d.appendChild(el('div', 'av', p.help_since ? '!' : ok ? '\u2713' : (p.name || '?').charAt(0).toUpperCase()));
      d.appendChild(el('b', '', p.me ? 'You' : p.name));
      d.appendChild(el('i', '', p.help_since ? 'needs help' : lastSeen(p.last_checkin)));
      box.appendChild(d);
    });

    var feed = $('feed'); feed.textContent = '';
    if (!s.posts.length) feed.appendChild(el('li', 'empty', 'Nothing here yet. Say hello.'));
    s.posts.forEach(function (p) {
      var li = el('li', (p.kind === 'help' ? 'sos' : p.kind === 'ok' ? 'well-note' : '') + (p.mine && p.kind !== 'help' ? ' me' : ''));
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
  }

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

  function go(body, after) {
    if (busy) return; busy = true; say('');
    ask(body).then(function (r) {
      busy = false;
      if (r.ok) { showSignin(false); render(r, body.action === 'checkin'); if (after) after(r); return; }
      if (r.error === 'signin') { setPass(''); showSignin(true); return; }
      if (r.error !== 'empty') say('That did not work. Please try again.');
    }).catch(function () { busy = false; document.body.classList.remove('loading'); say('Could not reach the group just now. Check your connection and try again.'); });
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
  $('out').addEventListener('click', function () { setPass(''); state = null; showSignin(true); });

  // Keep the page fresh while it is open
  function refresh() { if (getPass() && !busy && !armed && document.visibilityState === 'visible') go({ action: 'state' }); }
  setInterval(refresh, 30000);
  document.addEventListener('visibilitychange', refresh);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  if (getPass()) go({ action: 'state' }); else showSignin(true);
})();
