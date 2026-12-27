// node test/sw.test.js
// Runs sw.js with a made-up phone around it: which line a nudge shows. Made-up names only.
const fs = require('fs'), path = require('path'), assert = require('assert');
let n = 0;
async function phone({ pass, answer, fail, slow }) {
  const shown = [], asked = [], on = {};
  const self = {
    addEventListener: (k, f) => { on[k] = f; }, skipWaiting() {}, clients: { claim() {} },
    registration: { showNotification: (title, o) => { shown.push(Object.assign({ title }, o)); return Promise.resolve(); } },
  };
  const caches = { open: async () => ({ match: async () => (pass ? { text: async () => pass } : undefined) }) };
  const fetch = (url, o) => {
    asked.push(JSON.parse(o.body));
    if (fail) return Promise.reject(new Error('offline'));
    if (slow) return new Promise((_, no) => o.signal.addEventListener('abort', () => no(new Error('aborted'))));
    return Promise.resolve({ ok: true, json: async () => answer });
  };
  const src = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8').replace('var WAIT_MS = 8000', 'var WAIT_MS = 50');
  new Function('self', 'caches', 'fetch', 'AbortController', 'setTimeout', 'clearTimeout', src)(self, caches, fetch, AbortController, setTimeout, clearTimeout);
  let done; on.push({ waitUntil: (p) => { done = p; } }); await done;
  return { shown, asked };
}
const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const people = (...help) => ['June', 'Dot', 'Fern'].map((name, i) => ({ name, me: i === 0, help_since: help.includes(name) ? '2026-12-27T12:00:00Z' : '', help_how: help.includes(name) ? 'asked' : '' }));
(async () => {
  await t('nobody needs help: my own reminder', async () => {
    const p = await phone({ pass: 'P', answer: { ok: true, people: people() } });
    assert.deepEqual(p.asked, [{ action: 'state', pass: 'P' }]);
    assert.deepEqual([p.shown.length, p.shown[0].title, p.shown[0].tag, p.shown[0].requireInteraction], [1, "How's Everyone", 'nudge', undefined]);
    assert.ok(p.shown[0].body.startsWith('Have you tapped Doing OK today?'));
  });
  await t('someone else needs help: their name, and it stays until tapped', async () => {
    const p = await phone({ pass: 'P', answer: { ok: true, people: people('Dot') } });
    assert.deepEqual([p.shown[0].title, p.shown[0].tag, p.shown[0].requireInteraction, p.shown[0].renotify], ['Dot is urgently asking for help', 'help1', true, true]);
    assert.equal(p.shown[0].body, 'This is likely an emergency. Please call or go to them now.');
  });
  await t('someone missed their check-in: since when, on this phone\'s clock', async () => {
    const ppl = people('Dot'); Object.assign(ppl[1], { help_how: 'missed', last_checkin: '2026-12-26T08:10:00' });
    const p = await phone({ pass: 'P', answer: { ok: true, people: ppl } });
    assert.equal(p.shown[0].title, "Dot hasn't checked in");
    assert.equal(p.shown[0].body, 'Not since Sat, 8:10 am. This may be an emergency. They asked to have this sent when this much time goes by. Please call or go to them now.');
    ppl[1].last_checkin = '';                                              // no time to show: the plain urgent line
    assert.equal((await phone({ pass: 'P', answer: { ok: true, people: ppl } })).shown[0].title, 'Dot is urgently asking for help');
  });
  await t('two people: one alert each', async () => assert.deepEqual((await phone({ pass: 'P', answer: { ok: true, people: people('Dot', 'Fern') } })).shown.map((x) => [x.title, x.tag]),
    [['Dot is urgently asking for help', 'help1'], ['Fern is urgently asking for help', 'help2']]));
  await t('only I need help: that is not an alert for me', async () => assert.equal((await phone({ pass: 'P', answer: { ok: true, people: people('June') } })).shown[0].tag, 'nudge'));
  await t('someone needs help and my own check-in is overdue: both lines, the alert first', async () => {
    const me = (hoursAgo) => ({ last_checkin: new Date(Date.now() - hoursAgo * 36e5).toISOString(), help_since: '', settings: { start: 24 } });
    const late = await phone({ pass: 'P', answer: { ok: true, me: me(25), people: people('Dot') } });
    assert.deepEqual(late.shown.map((x) => x.tag), ['help1', 'nudge']);
    const fine = await phone({ pass: 'P', answer: { ok: true, me: me(3), people: people('Dot') } });
    assert.deepEqual(fine.shown.map((x) => x.tag), ['help1']);
    const never = await phone({ pass: 'P', answer: { ok: true, me: { last_checkin: '', settings: { start: 24 } }, people: people('Dot') } });
    assert.deepEqual(never.shown.map((x) => x.tag), ['help1']);
  });
  await t('my own steps: each buzz says what the last step was', async () => {
    const at = async (n, help) => (await phone({ pass: 'P', answer: { ok: true, me: { steps_done: n, help_since: n === 5 ? 'x' : '' }, people: people(...(help || [])) } })).shown.map((x) => x.title);
    assert.deepEqual(await at(1), ["How's Everyone"]);
    assert.deepEqual(await at(2), ['You have not checked in']);
    assert.deepEqual(await at(3), ['The group has been told']);
    assert.deepEqual(await at(4), ['Your friends were just emailed']);
    assert.deepEqual(await at(5), ['You are now marked as Need help']);
    assert.deepEqual(await at(3, ['Dot']), ['Dot is urgently asking for help', 'The group has been told']);
  });
  for (const [name, o] of [['signed out', { pass: '' }], ['the pass is no longer good', { pass: 'P', answer: { ok: false, error: 'signin' } }],
    ['no connection', { pass: 'P', fail: true }], ['the engine is slow', { pass: 'P', slow: true }]]) {
    await t(name + ': still shows one plain line', async () => {
      const p = await phone(o);
      assert.deepEqual([p.shown.length, p.shown[0].tag, p.shown[0].body], [1, 'look', 'Please open the app and have a look.']);
    });
  }
  console.log(n + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
