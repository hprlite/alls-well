// How's Everyone: the page's script. It holds no names or messages; everything comes from the engine.
(function () {
  var API = 'https://n8n-ja2h.srv1857775.hstgr.cloud/webhook/checkin-app';
  var KEY = 'checkin-pass';
  var $ = function (id) { return document.getElementById(id); };
  var state = null, armed = false, armTimer = null, helpFailed = false;
  var GROUP = 'checkin-group';   // which group this phone was last showing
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

  function getGroup() { try { return Number(localStorage.getItem(GROUP)) || 0; } catch (e) { return state ? state.group : 0; } }
  function setGroup(v) { try { localStorage.setItem(GROUP, String(v || 0)); } catch (e) {} }

  function ask(body) {
    body.pass = getPass();
    if (body.group == null) body.group = getGroup();
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 20000);   // no answer in 20 seconds counts as not reached
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('The engine answered ' + r.status); return r.json(); })
      .then(function (r) { clearTimeout(timer); return r; }, function (e) { clearTimeout(timer); throw e; });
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
  // For an emergency: always the day and the time.
  function dayTime(iso) { var d = new Date(iso); return isNaN(d) ? '' : (sameDay(d, new Date()) ? 'today' : d.toLocaleDateString([], { weekday: 'long' })) + ' at ' + clock(d); }
  function today(iso) { return !!iso && sameDay(new Date(iso), new Date()); }

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function render(s, celebrate) {
    state = s;
    s.groups = s.groups || []; s.alerts = s.alerts || [];
    var me = s.me, many = s.groups.length > 1, here = groupHere(s), none = !here;
    setGroup(s.group);
    drawTabs(s, many);
    $('gname').textContent = many || none ? '' : here.name;
    $('noGroup').hidden = !none; $('mine').hidden = none; $('groupPart').hidden = none; $('sub').hidden = none;
    $('help').hidden = none;       // with no group there is nobody for it to reach
    $('feedHead').textContent = here && here.name ? here.name : 'The group';
    var hour = new Date().getHours();
    $('hello').textContent = (hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening') + ', ' + me.name;
    $('who').textContent = 'Signed in as ' + me.name + '.';

    // Standby everywhere: all five steps off. On standby in one group only, the button stays: the other groups still count on it.
    var standby = (me.settings && me.settings.on || []).length > 0 && !me.settings.on.some(Boolean);
    var done = today(me.last_checkin), well = $('well');
    // On standby (all five steps off): no Doing OK button, and a few plain lines in its place.
    well.hidden = standby; $('last').hidden = standby; $('standby').hidden = !standby;
    if (standby) $('note').classList.remove('on');
    well.classList.toggle('done', done);
    $('wellSmall').textContent = done ? 'Checked in \u2713' : 'Tap to check in';
    $('sub').textContent = standby ? 'You are here for the group.' : done ? 'Thanks. Everyone can see you are fine.' : 'One tap lets everyone know you are fine today.';
    if (many && !standby) $('sub').textContent += done ? '' : ' It counts for all your groups.';
    if (here && here.standby && !standby) $('sub').textContent += ' You are on standby in ' + here.name + '.';
    var last = $('last'); last.textContent = '';
    if (me.last_checkin) { last.appendChild(document.createTextNode('Last check-in: ')); last.appendChild(el('span', '', whenLong(me.last_checkin) + (done ? '. Tap again any time.' : ''))); }
    else last.appendChild(el('span', '', 'You have not checked in yet.'));
    if (celebrate) pop();

    var box = $('people'); box.textContent = '';
    s.people.forEach(function (p) {
      var idle = !!p.standby && !p.help_since;
      var ok = (p.private ? p.recent : today(p.last_checkin)) && !idle, gone = (!!p.away || idle) && !p.help_since;
      var d = el('div', 'p' + (p.help_since ? ' sos' : gone ? ' away' : ok ? ' ok' : ''));
      d.appendChild(el('div', 'av', p.help_since ? '!' : ok ? '\u2713' : (p.name || '?').charAt(0).toUpperCase()));
      d.appendChild(el('b', '', p.me ? 'You' : p.name));
      d.appendChild(el('i', '', p.help_since ? 'needs help' : idle ? 'on standby' : gone ? 'away'
        : p.private ? (p.recent ? 'within ' : 'over ') + p.private + ' hours' : lastSeen(p.last_checkin)));
      // Private Check-Ins: only "within the last N hours". Otherwise an automatic check-in says so, and left or back if they chose that.
      if (p.private && !idle && !gone) d.title = p.recent ? 'Checked in within the last ' + p.private + ' hours' : 'Last checked in more than ' + p.private + ' hours ago';
      if (p.by_phone && !p.help_since && !idle && !gone) d.appendChild(el('i', '', p.where === 'left' ? 'left home' : p.where === 'back' ? 'back home' : 'automatic'));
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

    // Help: mine, or someone else's, in whichever of my groups (s.alerts covers them all)
    var others = s.alerts.filter(function (a) { return a.how === 'asked' || a.how === 'missed'; });
    var alertBox = $('alert'), help = $('help');
    if (me.help_since) {
      helpFailed = false;
      $('alertText').textContent = none ? 'You are marked as needing help.' : 'Everyone in ' + (many ? 'your groups' : 'the group') + ' can see that you need help.';
      $('alertBtn').hidden = false; alertBox.classList.add('on'); help.textContent = 'Alert sent';
    } else if (!armed) {
      help.textContent = 'Need help';
      if (helpFailed) { /* leave the words that say the alert did not go out */ }
      else if (others.length) {
        $('alertText').textContent = others.map(function (a) { return a.name + (many && a.group && a.group !== here.name ? ' (' + a.group + ')' : ''); }).join(' and ')
          + (others.length > 1 ? ' need' : ' needs') + ' help. Please check on them.';
        // Need help shows everything: the last tap, and what their phone last said by itself.
        others.forEach(function (a) {
          var t = a.trail; if (!t || !t.at) return;
          $('alertText').textContent += ' ' + a.name + (t.tap ? ' last tapped Doing OK ' + dayTime(t.tap) + ', and their' : '\u2019s') + ' phone last '
            + (t.kind === 'left' ? 'left home ' : t.kind === 'back' ? 'came back home ' : 'checked in by itself ') + dayTime(t.at) + '.';
        });
        $('alertBtn').hidden = true; alertBox.classList.add('on');
      } else alertBox.classList.remove('on');
    }

    drawPlace(me, others);
    if (!dirty) fillSettings(me);
    drawAuto(me);
    drawPlan();
    drawGroupSets(s);
    drawPeople(s);
    drawGroups(s);
  }

  // ---- Groups: the row of names, and my own switches for each ----
  function groupHere(s) { return (s.groups || []).filter(function (g) { return g.id === s.group; })[0] || null; }
  // Rebuild a box only when what it shows has changed: a tap that lands while a box is being rebuilt is lost.
  var drawn = {};
  function sameAs(id, what) { var k = JSON.stringify(what); if (drawn[id] === k) return true; drawn[id] = k; return false; }
  function drawTabs(s, many) {
    var t = $('tabs'), at = t.scrollLeft; t.hidden = !many;
    if (sameAs('tabs', s.groups.map(function (g) { return [g.id, g.name, g.help, g.id === s.group]; }))) return;
    t.textContent = '';
    if (!many) return;
    s.groups.forEach(function (g) {
      var b = el('button', '', g.name); b.type = 'button'; b.setAttribute('aria-pressed', String(g.id === s.group));
      if (g.help) { b.appendChild(el('span', 'dot')); b.setAttribute('aria-label', g.name + ', someone needs help'); }
      b.addEventListener('click', function () { if (state && g.id !== state.group) showGroup(g.id); });
      t.appendChild(b);
    });
    t.scrollLeft = at;
  }
  function showGroup(id) { note('peopleMsg', ''); go({ action: 'state', group: id }); }
  var SWITCHES = [
    ['standby', 'On standby in this group', 'If I miss a check-in, this group is not told. The red Need help button still reaches them.'],
    ['buzz3', 'Buzz me when the group is told', 'A buzz on my phone when a post says someone here has not checked in.'],
    ['buzz4', 'Buzz me when friends are emailed', 'A buzz on my phone at the next step, when everyone is emailed about them.']
  ];
  var setBoxes = {};
  var mainTyped = false;   // a refresh must not wipe a main name being typed
  function saveMain() {
    var v = $('mainName').value.trim(); if (!v) { note('groupSetMsg', 'Type a name first.', true); return; }
    note('groupSetMsg', 'Saving\u2026');
    go({ action: 'name_set', group: 0, new_name: v }, function () { mainTyped = false; note('groupSetMsg', 'Saved. My main name is ' + v + '.'); setTimeout(refresh, 300); },
      function () { note('groupSetMsg', 'That did not save. Please try again.', true); });
  }
  $('mainName').addEventListener('input', function () { mainTyped = true; });
  $('mainName').addEventListener('keydown', function (e) { if (e.key === 'Enter') saveMain(); });
  $('mainNameGo').addEventListener('click', saveMain);
  function drawGroupSets(s) {
    $('groupSets').hidden = !s.groups.length;
    $('groupSetsHead').textContent = s.groups.length > 1 ? 'My groups' : 'My group';
    if (document.activeElement !== $('mainName') && !mainTyped) $('mainName').value = s.me.main_name || '';
    var list = $('groupSetList');
    if (sameAs('groupSets', s.groups.map(function (g) { return [g.id, g.name, g.my_name]; }))) {
      // The same groups: only set the switches, and not while a tap on one is still on its way.
      if (!waiting.some(function (w) { return w.args[0].action === 'group_set'; })) s.groups.forEach(function (g) { SWITCHES.forEach(function (w) { setBoxes[g.id][w[0]].checked = !!g[w[0]]; }); });
      return;
    }
    list.textContent = ''; setBoxes = {};
    s.groups.forEach(function (g) {
      var card = el('div', 'gset'), boxes = setBoxes[g.id] = {};
      card.appendChild(el('h3', '', g.name));
      var nl = el('div', 'line'), nb = el('button', 'ghost', 'Save'), ni = el('input'), nr = el('div', 'rename'), nw = el('div');
      nl.style.display = 'block'; nw.appendChild(el('b', '', 'My name in this group')); nl.appendChild(nw);
      ni.type = 'text'; ni.maxLength = 40; ni.value = g.my_name || ''; ni.autocomplete = 'off'; ni.setAttribute('aria-label', 'My name in ' + g.name); nb.type = 'button';
      var saveName = function () {
        var v = ni.value.trim(); if (!v) { note('groupSetMsg', 'Type a name first.', true); return; }
        note('groupSetMsg', 'Saving\u2026');
        go({ action: 'name_set', group: g.id, new_name: v }, function () { note('groupSetMsg', 'Saved. ' + g.name + ' now sees me as ' + v + '.'); setTimeout(refresh, 300); },
          function () { note('groupSetMsg', 'That did not save. Please try again.', true); });
      };
      nb.addEventListener('click', saveName); ni.addEventListener('keydown', function (e) { if (e.key === 'Enter') saveName(); });
      nr.appendChild(ni); nr.appendChild(nb); nl.appendChild(nr); card.appendChild(nl);
      SWITCHES.forEach(function (w) {
        var line = el('div', 'line'), words = el('div'), lab = el('label', 'sw'), i = el('input');
        words.appendChild(el('b', '', w[1])); words.appendChild(el('p', 'small', w[2]));
        i.type = 'checkbox'; i.checked = !!g[w[0]]; i.setAttribute('aria-label', w[1] + ': ' + g.name); boxes[w[0]] = i;
        i.addEventListener('change', function () {
          note('groupSetMsg', 'Saving\u2026');
          go({ action: 'group_set', group: g.id, standby: boxes.standby.checked, buzz3: boxes.buzz3.checked, buzz4: boxes.buzz4.checked },
            function () { note('groupSetMsg', 'Saved.'); },
            function () { if (state) drawGroupSets(state); note('groupSetMsg', 'That did not save. Please try again.', true); });
        });
        lab.appendChild(i); lab.appendChild(el('span')); line.appendChild(words); line.appendChild(lab); card.appendChild(line);
      });
      card.appendChild(el('p', 'small', 'If someone needs help, my phone always buzzes.'));
      list.appendChild(card);
    });
  }

  // ---- My settings: my email, the wait, the five steps, away ----
  var STEP_WORDS = ['A nudge on my phone', 'An email to me', 'A post in the group', 'An email to the others', 'Marked as Need help'];
  // Step 4 overnight means step 5 too (Dave, 12/28). own5: what step 5 goes back to when step 4's is unticked.
  var own5 = false;
  function drawNight() { var on = $('night4').checked; $('night5').checked = on || own5; $('night5').disabled = on; }
  $('night4').addEventListener('change', drawNight);
  $('night5').addEventListener('change', function () { own5 = $('night5').checked; });
  function box(n) { return document.querySelector('input[data-t="' + n + '"]'); }
  function fillSettings(me) {
    var st = me.settings || {}, on = st.on || [], wait = st.wait || [];
    $('em').value = me.email || '';
    $('h0').value = String(st.start || 24);
    for (var n = 1; n <= 5; n++) {
      box(n).checked = on[n - 1] !== false;
      if (n > 1) $('h' + n).value = String(wait[n - 1] == null ? 3 : wait[n - 1]);
    }
    $('night4').checked = (st.night || []).indexOf(4) >= 0;
    own5 = !$('night4').checked && (st.night || []).indexOf(5) >= 0; drawNight();
    $('nudgesOff').checked = !!st.nudges_off;
    $('away').checked = !!st.away_until;
    $('awayRow').hidden = !st.away_until;
    $('back').value = st.away_until || inDays(7);
    $('testBox').hidden = !me.admin;
    if (me.admin) $('testTo').value = me.test_mail_to || '';
    $('priv').value = String(st.private || 0); $('until').value = String(st.until || 3); $('sayWhere').value = st.say === 'where' ? 'where' : 'plain';
    drawPrivate();
    $('fam').value = st.family || '';
    var famCount = st.family ? st.family.split(',').length : 0;
    $('famNote').textContent = famCount && (me.family_on || 0) < famCount
      ? 'Saved. Email is not switched on for ' + (me.family_on ? 'some of these addresses' : 'these addresses') + ' yet, so for now they are skipped.'
      : 'Only emailed if I am marked as Need help. They do not need the app. The others never see these.';
    $('emNote').textContent = me.email && !me.mail_on
      ? 'Saved. Email is not switched on for this address yet, so the email steps are skipped for now.'
      : 'What I sign in with, and where my reminders go. Only the organizer of my group can see it.';
    var more = state && state.groups.length > 1;
    $('what3').textContent = more ? 'A post in each of my groups, except where I am on standby.' : 'A post in the group. It also buzzes the phones of friends who want to know this early.';
    $('what4').textContent = more ? 'An email to everyone in my groups, except where I am on standby, asking someone to check on me.' : 'An email to everyone else in the group, asking someone to check on me.';
    drawNudge();
  }

  // ---- Private Check-Ins, and the automatic check-in ----
  function drawPrivate() {
    var on = $('priv').value !== '0', where = $('sayWhere').value === 'where', cap = Number($('h0').value);
    $('untilRow').hidden = !on;
    $('privNote').textContent = on ? 'The others see \u201cwithin ' + Math.min(cap, Number($('priv').value)) + ' hours\u201d, never the time, or whether I left or came back.'
      + (Number($('priv').value) > cap ? ' (It can\u2019t be longer than my own ' + cap + ' hours above.)' : '') + ' If I need help, everyone sees everything. A message I post still shows its own time.'
      : 'Off: the others see when I last checked in.';
    $('whereNote').hidden = !(where && !on);
  }
  // My personal link. The engine shows its secret once, when it is made; this page keeps it only until it is closed.
  var autoLink = '';
  function drawAuto(me) {
    var a = me.auto; $('autoBox').hidden = !(a && a.ok);
    if (!a || !a.ok) return;
    if (!a.on) autoLink = '';
    $('autoNew').textContent = a.on ? 'Make a new link' : 'Make my link';
    $('autoOff').hidden = !a.on; $('autoLinks').hidden = !autoLink; drawFind(a);
    $('autoState').textContent = autoLink ? 'Copy both now: they are shown only this once. Anyone who has them can check me in, so keep them to myself.'
      : a.on ? 'My link is on. It is shown only when it is made. Making a new one stops the old one.' : 'Off. Make my link, then set up my phone with it.';
    ['left', 'back'].forEach(function (w) { $(w + 'Link').value = autoLink ? API + '?k=' + autoLink + '&say=' + w : ''; });
    var list = $('autoLog'), log = a.log || []; $('autoLogBox').hidden = !log.length;
    if (sameAs('autoLog', log)) return;
    list.textContent = '';
    log.forEach(function (x) {
      list.appendChild(el('li', '', (x.kind === 'left' ? 'Left home ' : x.kind === 'back' ? 'Back home ' : 'Checked in ') + dayTime(x.at) + (x.wait ? ' (counts after 20 minutes, unless I am back)' : x.ok ? '' : ' (did not count)')));
    });
  }
  // The text that finds me on Need help. The phone does the work; this shows the link, who may text, and every ask.
  function drawFind(a) {
    $('findBox').hidden = false;
    var who = a.finders || [];
    $('findWho').textContent = who.length ? 'Who it should answer: ' + who.join(', ') + '. If that changes, I change it in my phone\u2019s automation too.' : 'Nobody in my groups can use it yet: it is for organizers.';
    $('findLinks').hidden = !autoLink;
    $('findLink').value = autoLink ? API + '?k=' + autoLink + '&say=here' : '';
    $('findState').textContent = autoLink ? 'Copy this now: it is shown only this once.' : a.on
      ? 'It uses my link. If my phone already checks me in when I leave home, copy the link from that automation and change its last word, left, to here. Otherwise tap Make a new link, above.'
      : 'First tap Make my link, above. The Find me link then shows here.';
    $('findTest').hidden = !a.on;
    $('findTest').textContent = a.testing ? 'Testing now. Tap for 10 more minutes' : 'Test it now (10 minutes)';
    var list = $('findLog'), asks = a.asks || [];
    $('findLogBox').hidden = !asks.length;
    if (sameAs('findLog', asks)) return;
    list.textContent = '';
    asks.forEach(function (x) {
      list.appendChild(el('li', '', dayTime(x.at) + ': ' + (x.how === 'no' ? 'told no, nothing was sent' : x.how === 'test'
        ? (x.got ? 'the test worked. The spot arrived and was thrown away' : 'a test, but no spot came') : x.got ? 'I needed help, and it sent where I was' : 'I needed help, but no spot came')));
    });
  }
  function newLink() {
    note('autoMsg', 'Making it\u2026');
    go({ action: 'auto_new' }, function (r) { autoLink = r.auto_link || ''; drawAuto(r.me); note('autoMsg', autoLink ? '' : 'That did not work. Please try again.', !autoLink); },
      function (why) { note('autoMsg', why === 'notyet' ? 'Automatic check-ins are not switched on for you yet.' : 'That did not work. Please try again.', true); });
  }
  var sureLink = 0;   // a new link stops the old one, so it takes a second tap
  $('autoNew').addEventListener('click', function () {
    if (state && state.me.auto.on && Date.now() - sureLink > 6000) { sureLink = Date.now(); note('autoMsg', 'The old link will stop working on my phone. Tap again to make a new one.'); return; }
    sureLink = 0; newLink();
  });
  $('autoOff').addEventListener('click', function () {
    go({ action: 'auto_off' }, function () { note('autoMsg', 'Automatic check-ins are off. My phone can no longer check me in by itself.'); }, function () { note('autoMsg', 'That did not work. Please try again.', true); });
  });
  $('findTest').addEventListener('click', function () {
    go({ action: 'find_test' }, function () { note('findMsg', 'For 10 minutes my phone is told yes. The spot it sends is thrown away, and nobody is told. The result shows below.'); },
      function () { note('findMsg', 'That did not work. Please try again.', true); });
  });
  ['left', 'back', 'find'].forEach(function (w) {
    $(w + 'Copy').addEventListener('click', function () {
      var i = $(w + 'Link'), done = function () { note(w === 'find' ? 'findMsg' : 'autoMsg', 'Copied the \u201c' + (w === 'left' ? 'leaving home' : w === 'back' ? 'coming home' : 'Find me') + '\u201d link.'); };
      var byHand = function () { i.focus(); i.select(); note(w === 'find' ? 'findMsg' : 'autoMsg', 'Press and hold the link to copy it.'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(i.value).then(done, byHand); else byHand();
    });
  });

  // ---- Where I am, on Need help ----
  // The alert goes first and never waits for this. While I am marked Need help and the app is open, the phone's spot is sent, then
  // again as I move, at most every 30 seconds. With the phone locked or the app closed, it stops: a web page can't do more.
  var PLACE = 'checkin-place', placeWatch = null, placeSent = 0, placeAt = '', CAN_PLACE = 'geolocation' in navigator;
  function placeOn() { try { return localStorage.getItem(PLACE) === 'on'; } catch (e) { return false; } }
  function setPlace(on) { try { if (on) localStorage.setItem(PLACE, 'on'); else localStorage.removeItem(PLACE); } catch (e) {} }
  function stopPlace() { if (placeWatch !== null) navigator.geolocation.clearWatch(placeWatch); placeWatch = null; placeSent = 0; placeAt = ''; }
  function startPlace() {
    if (placeWatch !== null || !CAN_PLACE) return;
    note('placeMsg', 'Finding where you are\u2026');
    placeWatch = navigator.geolocation.watchPosition(function (g) {
      if (!state || !state.me.help_since || Date.now() - placeSent < 30000) return;
      placeSent = Date.now();
      ask({ action: 'where', lat: g.coords.latitude, lon: g.coords.longitude, acc: g.coords.accuracy }).then(function (r) {
        if (!r.ok) { placeSent = 0; return; }
        placeAt = new Date().toISOString(); placeSaid();
      }).catch(function () { placeSent = 0; });
    }, function (e) {
      if (placeAt && e.code !== 1) return;    // it worked before and lost the signal for a moment
      var no = e.code === 1; stopPlace(); $('placeGo').hidden = false;
      note('placeMsg', no ? 'This phone said no to sharing where you are. Tell the others in a post, or call.' : 'This phone could not find where you are. Try again near a window or outside.', true);
    }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
    $('placeGo').hidden = true;
  }
  function placeSaid() { note('placeMsg', 'The others can see where you are (' + clock(new Date(placeAt)) + '). Keep this app open and it follows you.'); }
  function drawPlace(me, others) {
    $('placeMe').hidden = !me.help_since;
    if (!me.help_since) { if (placeWatch !== null) stopPlace(); note('placeMsg', ''); }
    else { $('placeGo').hidden = placeWatch !== null || !CAN_PLACE; if (placeOn()) startPlace(); }
    var ask = me.help_since ? [] : others.filter(function (a) { return a.can_text; }).map(function (a) { return a.name; });
    $('alertFind').hidden = !ask.length;
    $('alertFind').textContent = ask.length ? 'To find ' + ask.join(' or ') + ': text \u201cWhere are you now?\u201d from your phone. Their phone answers here. Text again for a newer spot.' : '';
    var spots = me.help_since ? [] : others.filter(function (a) { return a.place && a.place.map; }), box = $('alertMap');
    if (sameAs('alertMap', spots.map(function (a) { return [a.name, a.place.map, a.place.at]; }))) return;
    box.textContent = '';
    spots.forEach(function (a) {
      var l = el('a', 'map', 'Map: where ' + a.name + '\u2019s phone was ' + dayTime(a.place.at));
      l.href = a.place.map; l.target = '_blank'; l.rel = 'noopener'; box.appendChild(l);
    });
  }
  $('placeGo').addEventListener('click', startPlace);
  $('placeSet').checked = placeOn();
  $('placeLine').hidden = !CAN_PLACE;
  $('placeSet').addEventListener('change', function () {
    if (!$('placeSet').checked) { setPlace(false); note('placeSetMsg', 'Off for this phone.'); return; }
    note('placeSetMsg', 'Asking this phone\u2026');
    navigator.geolocation.getCurrentPosition(function (g) {
      setPlace(true); note('placeSetMsg', 'On for this phone. It found itself, give or take ' + Math.max(10, Math.round(g.coords.accuracy * 3.281 / 10) * 10) + ' feet. Nothing was sent.');
    }, function (e) {
      $('placeSet').checked = false; setPlace(false);
      note('placeSetMsg', e.code === 1 ? 'This phone said no. To change that, open the phone\u2019s Settings, then Privacy, then Location Services.' : 'This phone could not find itself just now. Please try again.', true);
    }, { enableHighAccuracy: true, timeout: 20000 });
  });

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
    return { start: Number($('h0').value), on: on, wait: wait, away_until: $('away').checked ? $('back').value : '', nudges_off: $('nudgesOff').checked, family: $('fam').value,
      private: Number($('priv').value), until: Number($('until').value), say: $('sayWhere').value, night: $('night4').checked ? [4, 5] : $('night5').checked ? [5] : [] };
  }
  // Anything due in the quiet hours (9 pm to 7 am) waits until 7 am.
  function hold(d) {
    var h = d.getHours(), out = new Date(d);
    if (h >= 21) { out.setDate(out.getDate() + 1); out.setHours(7, 0, 0, 0); }
    else if (h < 7) { out.setHours(7, 0, 0, 0); }
    return out;
  }
  // When each step would go, by the same rules as the engine's watch (watch.js in life-board): each waits its hours after the one
  // before, and until 7 am at night. A step let go overnight goes on time, but only after the step before it has gone.
  function planTimes(base, f, usable) {
    var out = [], at = base.getTime() + f.start * 36e5, hours = f.start;
    for (var i = 0; i < 5; i++) {
      if (!usable[i]) continue;
      at += f.wait[i] * 36e5; hours += f.wait[i];
      if (f.night.indexOf(i + 1) < 0) at = hold(new Date(at)).getTime();
      out[i] = { hours: hours, at: new Date(at), late: at > base.getTime() + hours * 36e5 };
    }
    return out;
  }
  function sayWhen(d) {
    var now = new Date(), days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
    var day = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    return day + ' at ' + clock(d);
  }
  // The plain-words line: when each step would happen, from my last tap.
  function nightWords(f) {
    var n = f.night.filter(function (x) { return f.on[x - 1]; });
    return n.length ? ', except step' + (n.length > 1 ? 's 4 and 5' : ' ' + n[0]) + ', which can go overnight if the step before has already gone' : '';
  }
  function drawPlan() {
    var list = $('plan'); list.textContent = '';
    var f = readSettingsForm(), last = state && state.me.last_checkin ? new Date(state.me.last_checkin) : null;
    var base = last && !isNaN(last) ? last : new Date();
    var inGroup = !!(state && state.groups.length), told = inGroup && state.groups.some(function (g) { return !g.standby; });   // is there a group to tell?
    var hasMail = !!$('em').value.trim(), any = false, away = $('away').checked;
    var usable = [f.on[0] && nudgeOn() && !f.nudges_off, f.on[1] && hasMail, f.on[2] && told, f.on[3] && told, f.on[4]];
    if (!inGroup) usable = [false, false, false, false, false];
    var plan = planTimes(base, f, usable), late = false;
    for (var i = 0; i < 5; i++) {
      document.getElementById('t' + (i + 1)).classList.toggle('off', !usable[i]);
      if (!usable[i] || away) continue;
      // The total I set (hours since my last check-in), then the clock time it really comes to. A star: the night made it later.
      var li = el('li', '', STEP_WORDS[i] + ': '); li.appendChild(el('b', 'hrs', plan[i].hours + ' hours' + (plan[i].late ? '*' : '')));
      li.appendChild(document.createTextNode(', ' + sayWhen(plan[i].at)));
      list.appendChild(li); any = true; late = late || plan[i].late;
    }
    $('planStar').hidden = !late;
    $('quietNote').textContent = 'Nothing goes out between 9 pm and 7 am. It waits for morning' + nightWords(f)
      + '. Tapping Doing OK at any point stops it all and starts the clock again.';
    var allOff = !f.on.some(Boolean);
    $('standbyNote').hidden = !allOff;
    $('planHead').textContent = allOff ? 'All five are off: I am on standby.' : away ? "While I'm away, nothing happens."
      : !inGroup ? 'I am not in a group right now, so nothing happens if I miss a check-in.'
      : !any ? 'None of the switched-on steps can happen yet, so nothing happens if I miss a check-in.'
      : last ? 'From my last check-in (' + sayWhen(base) + '), if there is not another:' : 'If I tapped Doing OK right now and then not again:';
  }
  // Save and Cancel sit in a bar fixed to the bottom of the screen, only while there is something to save (Dave, 12/28).
  var barTimer = null;
  function saveBar(mode) {   // 'edit', 'busy', 'done' or '' (hidden)
    clearTimeout(barTimer);
    $('saveBar').hidden = !mode; $('saveBtns').hidden = mode !== 'edit';
    document.body.classList.toggle('saving', !!mode);
    if (mode === 'done') barTimer = setTimeout(function () { saveBar(''); }, 1800);
  }
  $('cancel').addEventListener('click', function () { dirty = false; saveBar(''); if (state) { fillSettings(state.me); drawPlan(); } });
  function changed() { dirty = true; $('saved').textContent = ''; saveBar('edit'); $('awayRow').hidden = !$('away').checked; drawPrivate(); drawPlan(); }
  ['em', 'fam', 'h0', 'h2', 'h3', 'h4', 'h5', 'away', 'back', 'testTo', 'nudgesOff', 'priv', 'until', 'sayWhere', 'night4', 'night5'].forEach(function (id) { $(id).addEventListener('input', changed); $(id).addEventListener('change', changed); });
  for (var t = 1; t <= 5; t++) box(t).addEventListener('change', changed);
  function note(id, text, bad) { var n = $(id); n.textContent = text || ''; n.classList.toggle('bad', !!bad); }
  $('save').addEventListener('click', function () {
    if ($('away').checked && !$('back').value) { note('saved', 'Pick the day you are back.', true); return; }
    var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    var body = { action: 'settings', email: $('em').value.trim(), settings: readSettingsForm(), tz: tz };
    if (state && state.me.admin) body.test_mail_to = $('testTo').value;
    note('saved', 'Saving\u2026'); saveBar('busy');
    dirty = false;
    go(body, function () { if (!dirty) { note('saved', 'Saved.'); saveBar('done'); } }, function (why) {
      dirty = true; saveBar('edit');
      note('saved', why === 'email' ? 'Please check your email address. You need one: it is what you sign in with.'
        : why === 'taken' ? 'Someone else already uses that email address.'
        : why === 'family' ? 'Check the family addresses: up to five, with a comma or a space between them.' : 'That did not save. Please try again.', true);
    });
  });

  // ---- The People box: an organizer sees it, for the group on the screen ----
  var sure = '';   // which button is waiting for its second tap
  function drawPeople(s) {
    var here = groupHere(s), show = !!(here && here.organizer), boxEl = $('peopleBox'); boxEl.hidden = !show;
    if (!show) return;
    if (naming && naming.group !== here.id) naming = null;
    if (naming && $('nameIn') && $('nameIn').isConnected) return;   // a refresh must not wipe a name being typed
    if (sameAs('people', [here, s.people, sure, naming])) return;
    $('peopleHead').textContent = 'People in ' + here.name;
    var list = $('peopleList'); list.textContent = '';
    s.people.forEach(function (p) {
      if (naming && naming.id === p.id) { list.appendChild(nameRow(here, p)); $('nameIn').focus(); return; }
      var row = el('div', 'person'), who = el('div', '', p.me ? p.name + ' (you)' : p.name), btns = el('div', 'btns');
      if (p.email) who.appendChild(el('span', '', p.email));
      var bits = [p.locked ? 'locked out' : p.signed_in ? 'signed in' : "added, hasn't signed in yet"];
      if (p.organizer) bits.unshift('organizer');
      bits.push(p.phones ? 'nudges on (' + p.phones + (p.phones > 1 ? ' phones)' : ' phone)') : 'no phone with nudges on');
      if (p.nudges_off) bits.push('own reminders off');
      if (p.standby) bits.push('on standby');
      if (p.away) bits.push('away');
      who.appendChild(el('span', '', bits.join(' \u00b7 ')));
      row.appendChild(who);
      if (p.id > 0) {
        var ren = el('button', 'ghost', 'Rename'); ren.type = 'button';
        ren.addEventListener('click', function () { note('peopleMsg', ''); closeName({ id: p.id, group: here.id }); });
        btns.appendChild(ren);
      }
      if (!p.me && p.id > 0) {
        if (p.signed_in || p.locked) btns.appendChild(twoTap('reset' + p.id, 'Reset sign-in words', { action: 'people_reset', id: p.id }, 'peopleMsg', p.name + ' can now sign in with new words.'));
        btns.appendChild(twoTap('org' + p.id, p.organizer ? 'Stop as organizer' : 'Make organizer', { action: 'people_organizer', id: p.id, organizer: !p.organizer }, 'peopleMsg',
          p.organizer ? p.name + ' is no longer an organizer.' : p.name + ' is now an organizer too.'));
        btns.appendChild(twoTap('remove' + p.id, 'Remove', { action: 'people_remove', id: p.id }, 'peopleMsg', p.name + ' was removed from ' + here.name + '.'));
      }
      row.appendChild(btns); list.appendChild(row);
    });
  }
  // What this group calls someone: only here, never in their other groups.
  var naming = null;
  function closeName(next) { naming = next || null; $('peopleList').textContent = ''; drawn.people = ''; if (state) drawPeople(state); }
  function nameRow(here, p) {
    var row = el('div', 'person'), f = el('div', 'rename'), i = el('input'), b = el('button', 'ghost', 'Save'), c = el('button', 'ghost', 'Cancel');
    i.id = 'nameIn'; i.type = 'text'; i.maxLength = 40; i.value = p.name; b.type = c.type = 'button';
    i.setAttribute('aria-label', 'What ' + here.name + ' calls ' + p.name);
    var save = function () {
      var v = i.value.trim(); if (!v) return;
      go({ action: 'name_set', group: here.id, id: p.id, new_name: v }, function () { closeName(); note('peopleMsg', p.name + ' is now ' + v + ' in ' + here.name + '.'); },
        function () { note('peopleMsg', 'That did not work. Please try again.', true); });
    };
    b.addEventListener('click', save); c.addEventListener('click', function () { closeName(); });
    i.addEventListener('keydown', function (e) { if (e.key === 'Enter') save(); if (e.key === 'Escape') closeName(); });
    f.appendChild(i); f.appendChild(b); f.appendChild(c); row.appendChild(f); return row;
  }
  function redraw() { if (state) { drawPeople(state); drawGroups(state); } }
  function twoTap(key, label, body, msgId, done) {
    var b = el('button', 'ghost' + (sure === key ? ' sure' : ''), sure === key ? 'Tap again to confirm' : label); b.type = 'button';
    b.addEventListener('click', function () {
      if (sure !== key) { sure = key; redraw(); setTimeout(function () { if (sure === key) { sure = ''; redraw(); } }, 6000); return; }
      sure = ''; note(msgId, '');
      go(body, function () { note(msgId, done); }, function (why) {
        note(msgId, why === 'owner' ? 'David runs the app, so only he can change his sign-in words.' : 'That did not work. Please try again.', true); redraw(); });
    });
    return b;
  }
  function addPerson() {
    var name = $('addName').value.trim(), email = $('addEmail').value.trim();
    if (!name || !email) { note('peopleMsg', 'Type their first name and their email address.', true); return; }
    note('peopleMsg', '');
    go({ action: 'people_add', new_name: name, email: email }, function () {
      $('addName').value = ''; $('addEmail').value = '';
      note('peopleMsg', name + ' was added with ' + email + '. Check that address: it is what they sign in with. If it is wrong, remove them and add them again.');
      setTimeout(function () { go({ action: 'state' }); }, 1500);   // picks up the new row, so its buttons appear
    }, function (why) {
      note('peopleMsg', why === 'taken' ? 'Someone with that email address is already in this group.' : why === 'email' ? 'That email address does not look right.' : 'That did not work. Please try again.', true);
    });
  }

  // ---- The Groups box: only the admin (Dave) sees it ----
  var renaming = 0;   // the group whose name is being typed: a refresh must not wipe it
  function drawGroups(s) {
    $('groupsBox').hidden = !s.all_groups;
    if (!s.all_groups || (renaming && $('renameIn'))) return;
    if (sameAs('groups', [s.all_groups, sure, renaming])) return;
    var list = $('groupList'); list.textContent = '';
    s.all_groups.forEach(function (g) {
      var row = el('div', 'person');
      if (renaming === g.id) {
        var f = el('div', 'rename'), i = el('input'), b = el('button', 'ghost', 'Save'); i.id = 'renameIn'; i.type = 'text'; i.maxLength = 40; i.value = g.name; b.type = 'button';
        i.setAttribute('aria-label', 'New name for ' + g.name);
        var save = function () {
          var v = i.value.trim(); if (!v) return;
          go({ action: 'group_rename', id: g.id, group_name: v }, function () { closeRename(); note('groupMsg', 'Renamed.'); }, function () { note('groupMsg', 'That did not work. Please try again.', true); });
        };
        b.addEventListener('click', save); i.addEventListener('keydown', function (e) { if (e.key === 'Enter') save(); if (e.key === 'Escape') closeRename(); });
        f.appendChild(i); f.appendChild(b); row.appendChild(f); list.appendChild(row); i.focus(); return;
      }
      var who = el('div', '', g.name), btns = el('div', 'btns');
      who.appendChild(el('span', '', (g.closed ? 'closed \u00b7 ' : '') + g.people + (g.people === 1 ? ' person' : ' people')));
      row.appendChild(who);
      if (g.id > 0) {
        var ren = el('button', 'ghost', 'Rename'); ren.type = 'button';
        ren.addEventListener('click', function () { closeRename(); renaming = g.id; note('groupMsg', ''); if (state) drawGroups(state); });
        btns.appendChild(ren);
        btns.appendChild(twoTap('close' + g.id, g.closed ? 'Open again' : 'Close', { action: 'group_close', id: g.id, closed: !g.closed }, 'groupMsg',
          g.closed ? g.name + ' is open again.' : g.name + ' is closed. Nothing was deleted, and you can open it again.'));
      }
      row.appendChild(btns); list.appendChild(row);
    });
  }
  function closeRename() { renaming = 0; $('groupList').textContent = ''; drawn.groups = ''; if (state) drawGroups(state); }
  function startGroup() {
    var g = $('newGroup').value.trim();
    if (!g) { note('groupMsg', 'Give the group a name.', true); return; }
    note('groupMsg', '');
    var had = state.groups.map(function (x) { return x.id; });
    go({ action: 'group_start', group_name: g }, function () {
      $('newGroup').value = '';
      note('groupMsg', g + ' was started, and you are its organizer.');
      // Then show it, so the People box above is the new group's, not the last one's.
      setTimeout(function () {
        go({ action: 'state' }, function (r) {
          var top = Math.max.apply(null, r.groups.map(function (x) { return x.id; }));
          if (r.groups.some(function (x) { return x.id === top; }) && had.indexOf(top) < 0) setTimeout(function () { showGroup(top); }, 0);   // after this answer is done with
        });
      }, 1500);
    }, function () { note('groupMsg', 'That did not work. Please try again.', true); });
  }
  $('groupGo').addEventListener('click', startGroup);
  $('newGroup').addEventListener('keydown', function (e) { if (e.key === 'Enter') startGroup(); });
  $('standbyGo').addEventListener('click', function () { $('set').open = true; $('t1').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('addGo').addEventListener('click', addPerson);
  $('addEmail').addEventListener('keydown', function (e) { if (e.key === 'Enter') addPerson(); });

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

  // One request at a time. A tap never waits behind, or gets lost to, the quiet 30-second refresh: it goes at
  // once and the refresh's answer is ignored. A tap during another tap waits its turn; the very same tap twice counts once.
  var run = null, waiting = [];
  function go(body, after, failed) {
    var quiet = body.action === 'state', same = JSON.stringify(body);
    if (run && !run.quiet) {
      if (run.same !== same && !waiting.some(function (w) { return w.same === same; })) waiting.push({ same: same, args: [body, after, failed] });
      return;
    }
    var mine = run = { quiet: quiet, same: same }; say('');
    var next = function () { run = null; var w = waiting.shift(); if (w) go.apply(null, w.args); };
    ask(body).then(function (r) {
      if (run !== mine) return;
      if (r.ok) {
        // A switch for a group that is not on the screen: take what is mine from the answer and keep showing this group.
        if ((body.action === 'group_set' || body.action === 'name_set') && state && r.group !== state.group) r = Object.assign({}, r, { group: state.group, people: state.people, posts: state.posts });
        showSignin(false); render(r, body.action === 'checkin'); if (after) after(r);
      } else if (r.error === 'signin') { waiting = []; setPass(''); showSignin(true); }
      else if (failed) failed(r.error);
      else if (r.error !== 'empty') say('That did not work. Please try again.');
      next();
    }).catch(function (e) {
      if (run !== mine) return;
      document.body.classList.remove('loading'); if (failed) failed('net');
      say('Could not reach the group just now. Check your connection and try again.');
      next();
    });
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
      armed = true; helpFailed = false; $('help').classList.add('armed'); $('help').textContent = 'Tap again';
      $('alertText').textContent = 'Tap the red button once more to alert everyone in ' + (state && state.groups.length > 1 ? 'all your groups.' : 'the group.');
      $('alertBtn').hidden = true; $('alert').classList.add('on');
      armTimer = setTimeout(disarm, 6000);
      return;
    }
    armed = false; clearTimeout(armTimer); $('help').classList.remove('armed');
    $('help').textContent = 'Sending\u2026';
    go({ action: 'help' }, function () { window.scrollTo({ top: 0, behavior: 'smooth' }); }, function () {
      // Loud, and it stays: nobody should think help is coming when the alert never left the phone.
      helpFailed = true; $('help').textContent = 'Need help';
      $('alertText').textContent = 'Your alert may NOT have gone out. Please call someone now, or tap Need help again.';
      $('alertBtn').hidden = true; $('alert').classList.add('on'); window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
  $('alertBtn').addEventListener('click', function () { go({ action: 'okay' }); });

  // Sign in and out
  var WHY = {
    name: 'We do not know that email address yet. Ask the person who runs your group to add it.',
    short: 'Your sign-in words need to be a little longer (6 letters or more).',
    words: 'Those are not the sign-in words for that address. Try again, or ask the person who added you.',
    locked: 'Too many wrong tries. Ask the person who added you to reset your sign-in words.'
  };
  var signing = false;
  function signin() {
    var email = $('siEmail').value.trim(), words = $('siCode').value.trim();
    if (!email || !words) { $('siMsg').textContent = 'Type your email address and your sign-in words.'; return; }
    if (email.indexOf('@') < 1) { $('siMsg').textContent = 'That does not look like an email address. You sign in with your email address now, not your first name.'; return; }
    if (signing) return; signing = true; $('siMsg').textContent = '';
    ask({ action: 'signin', email: email, words: words }).then(function (r) {
      signing = false;
      if (!r.ok) { $('siMsg').textContent = WHY[r.error] || 'That did not work. Please try again.'; return; }
      setPass(r.pass); $('siCode').value = ''; showSignin(false); render(r);
      if (r.first) say('Welcome. Those are now your sign-in words: keep them for your next phone.');
    }).catch(function () { signing = false; $('siMsg').textContent = 'Could not reach the group just now. Check your connection and try again.'; });
  }
  $('siGo').addEventListener('click', signin);
  $('siCode').addEventListener('keydown', function (e) { if (e.key === 'Enter') signin(); });
  $('out').addEventListener('click', function () { setPass(''); setGroup(0); run = null; waiting = []; state = null; dirty = false; saveBar(''); stopPlace(); helpFailed = false; showSignin(true); });

  // Keep the page fresh while it is open
  function refresh() { if (getPass() && !run && !armed && document.visibilityState === 'visible') go({ action: 'state' }); }
  setInterval(refresh, 30000);
  document.addEventListener('visibilitychange', refresh);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(findNudge).catch(function () {});
  keepPass(getPass());   // a phone that signed in before this was added gets its copy now
  if (getPass()) go({ action: 'state' }); else showSignin(true);
})();
