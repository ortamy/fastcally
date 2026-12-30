const { test } = require('node:test');
const assert = require('node:assert/strict');
const { initialize } = require('../public/miniapp');
const { createServer } = require('../server');

function fixture(version = 8) {
  const calls = [], events = new Map(), classes = new Set();
  const document = { documentElement: { classList: { add: name => classes.add(name) }, dataset: {} } };
  let finish;
  const call = name => (...args) => calls.push([name, ...args]);
  const webApp = {
    platform: 'android', colorScheme: 'dark', isVersionAtLeast: value => Number(value) <= version,
    ready: call('ready'), expand: call('expand'), setHeaderColor: call('header'), setBackgroundColor: call('background'),
    setBottomBarColor: call('bottom'), enableClosingConfirmation: call('enableClosing'), disableClosingConfirmation: call('disableClosing'),
    enableVerticalSwipes: call('enableSwipes'), disableVerticalSwipes: call('disableSwipes'), openLink: call('openLink'),
    onEvent: (name, handler) => events.set(name, handler),
    BackButton: { show: call('showBack'), hide: call('hideBack'), onClick: handler => events.set('back', handler) },
    showConfirm: (message, callback) => { calls.push(['confirm', message]); finish = callback; },
    HapticFeedback: { impactOccurred: call('impact') }
  };
  Object.defineProperty(webApp, 'initData', { get() { throw new Error('must not read Telegram identity'); } });
  Object.defineProperty(webApp, 'initDataUnsafe', { get() { throw new Error('must not read Telegram identity'); } });
  const options = { webApp, document, onBack: call('ended'), confirmText: () => 'End?', fallbackConfirm: () => false };
  return { webApp, options, calls, classes, events, document, confirm: value => finish(value) };
}
test('ordinary browser or unavailable Telegram bridge stays unmodified', () => {
  const { options, classes, calls } = fixture();
  const noBridge = initialize({ ...options, webApp: undefined });
  assert.equal(noBridge.active, false);
  assert.equal(noBridge.openBrowser('https://example.test'), false);
  noBridge.setScreen('call');
  assert.equal(initialize({ ...options, webApp: { ready() {}, platform:'unknown' } }).active, false);
  assert.deepEqual([...classes], []);
  assert.deepEqual(calls, []);
});
test('native UI theme, view geometry and back/close protection follow call state', () => {
  const f = fixture();
  const bridge = initialize(f.options);
  assert.equal(bridge.active, true);
  assert.ok(f.classes.has('telegram-miniapp'));
  assert.equal(f.document.documentElement.dataset.telegramTheme, 'dark');
  f.webApp.colorScheme = 'light';
  f.events.get('themeChanged')();
  assert.equal(f.document.documentElement.dataset.telegramTheme, 'light');
  for (const action of ['ready','expand','header','hideBack','disableClosing','enableSwipes']) {
    assert.ok(f.calls.some(([name]) => name === action));
  }
  bridge.setScreen('waiting');
  assert.ok(f.calls.some(([name]) => name === 'enableClosing'));
  assert.ok(f.calls.some(([name]) => name === 'disableSwipes'));
  f.events.get('back')();
  f.events.get('back')(); // no overlapping native confirmation
  assert.equal(f.calls.filter(([name]) => name === 'confirm').length, 1);
  f.confirm(false);
  assert.equal(f.calls.filter(([name]) => name === 'ended').length, 0);
  f.events.get('back')();
  f.confirm(true);
  assert.equal(f.calls.filter(([name]) => name === 'ended').length, 1);
  bridge.setScreen('setup');
  assert.ok(f.calls.slice(-3).some(([name]) => name === 'disableClosing'));
  f.events.get('back')();
  assert.equal(f.calls.filter(([name]) => name === 'confirm').length, 2);
  bridge.impact();
  assert.equal(bridge.openBrowser('https://example.test/#join=test'), true);
  assert.deepEqual(f.calls.slice(-2), [['impact', 'light'], ['openLink', 'https://example.test/#join=test']]);
});
test('older Telegram versions degrade to browser controls without unavailable methods', () => {
  const f = fixture(6.1);
  const bridge = initialize(f.options);
  bridge.setScreen('call');
  f.events.get('back')();
  assert.equal(f.calls.filter(([name]) => ['enableClosing','disableSwipes','bottom','confirm','ended'].includes(name)).length, 0);
});
test('dedicated Telegram route exposes precisely scoped frame policy and official SDK; browser route remains isolated', async t => {
  const { httpServer, io } = createServer();
  await new Promise(r => httpServer.listen(0,'127.0.0.1',r));
  t.after(() => new Promise(r => io.close(r)));
  const url = 'http://127.0.0.1:' + httpServer.address().port;
  const browser = await fetch(url);
  assert.equal(browser.headers.get('x-frame-options'), 'DENY');
  assert.doesNotMatch(await browser.text(), /telegram\.org\/js/);
  for (const path of ['/miniapp','/miniapp/']) {
    const page = await fetch(url + path);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('x-frame-options'), null);
    assert.match(page.headers.get('content-security-policy'), /^frame-ancestors https:\/\/web\.telegram\.org;/);
    assert.equal(page.headers.get('permissions-policy'), 'camera=(self), microphone=(self)');
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    const html = await page.text();
    assert.match(html, /<script src="https:\/\/telegram\.org\/js\/telegram-web-app\.js\?65"><\/script>/);
    assert.ok(html.indexOf('telegram-web-app.js') < html.indexOf('lucide.min.js'));
    assert.match(html, /src="\/client\.js"/);
  }
});
