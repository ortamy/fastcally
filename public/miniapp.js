// Telegram is an optional UI bridge, not an authentication provider.
// We deliberately never parse, transmit or authorize by Telegram initData.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FastCallyMiniApp = api;
})(typeof window === 'object' ? window : globalThis, function () {
  function initialize({ webApp, document, onBack, confirmText, fallbackConfirm }) {
    const active = Boolean(webApp && typeof webApp.ready === 'function' &&
      typeof webApp.platform === 'string' && webApp.platform !== 'unknown');
    if (!active) return { active: false, setScreen() {}, impact() {}, openBrowser: () => false };
    const run = (fn) => { try { return fn(); } catch (_) { return undefined; } };
    const supported = version => run(() => webApp.isVersionAtLeast(version)) === true;
    let currentScreen = 'setup', confirmationPending = false;
    const setScreen = screen => {
      currentScreen = screen;
      const busy = screen !== 'setup';
      if (supported('6.1')) run(() => busy ? webApp.BackButton.show() : webApp.BackButton.hide());
      if (supported('6.2')) run(() => busy ? webApp.enableClosingConfirmation() : webApp.disableClosingConfirmation());
      if (supported('7.7')) run(() => busy ? webApp.disableVerticalSwipes() : webApp.enableVerticalSwipes());
    };
    const back = () => {
      if (currentScreen === 'setup' || confirmationPending) return;
      const selectedScreen = currentScreen;
      const finish = confirmed => {
        confirmationPending = false;
        if (confirmed && currentScreen === selectedScreen) onBack();
      };
      confirmationPending = true;
      if (supported('6.2') && typeof webApp.showConfirm === 'function') {
        try { webApp.showConfirm(confirmText(), finish); return; } catch (_) {}
      }
      finish(run(() => fallbackConfirm(confirmText())) === true);
    };
    document.documentElement.classList.add('telegram-miniapp');
    const applyTheme = () => { document.documentElement.dataset.telegramTheme = webApp.colorScheme === 'light' ? 'light' : 'dark'; };
    applyTheme();
    run(() => webApp.onEvent('themeChanged', applyTheme));
    if (supported('6.1')) {
      run(() => webApp.BackButton.onClick(back));
      run(() => webApp.setHeaderColor('bg_color'));
      run(() => webApp.setBackgroundColor('bg_color'));
    }
    if (supported('7.10')) run(() => webApp.setBottomBarColor('bg_color'));
    setScreen('setup');
    run(() => webApp.ready());
    run(() => webApp.expand());
    return {
      active: true,
      setScreen,
      impact() {
        if (supported('6.1')) run(() => webApp.HapticFeedback.impactOccurred('light'));
      },
      openBrowser(url) {
        if (!supported('6.1') || typeof webApp.openLink !== 'function') return false;
        try { webApp.openLink(url); return true; } catch (_) { return false; }
      }
    };
  }
  return { initialize };
});
