// Pick the entry screen before paint. The Tauri wrapper only accepts index.html and app.html.
(() => {
  'use strict';
  const root = document.documentElement;
  const desktop = '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
  const installed = desktop || navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const params = new URLSearchParams(location.search);
  const auth = params.get('auth');
  if (installed) root.dataset.installed = '';
  if (desktop) root.dataset.desktop = '';
  // Both entry screens share one palette without changing the planner preference.
  const daylight = () => {
    root.dataset.theme = 'light';
    document.querySelector?.('meta[name="theme-color"]')?.setAttribute('content', '#fffdf7');
  };
  daylight();
  window.addEventListener?.('gp-theme-change', daylight);
  // Old desktop links to ?home=1 must also open sign-in or resume the planner.
  if (!desktop && params.get('home') === '1' && !auth) {
    root.dataset.home = '';
  } else if (installed || auth === 'login' || auth === 'signup') {
    root.dataset.account = auth === 'signup' ? 'signup' : 'login';
    document.title = (auth === 'signup' ? 'Sign up' : 'Log in') + ' · Flowly';
  }
})();
