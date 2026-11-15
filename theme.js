/* Appearance: System (default), Light or Dark. Loaded in <head> so the right theme is applied before the first paint.
   The choice is a per-device preference stored locally; nothing is sent anywhere. */
(function () {
  'use strict';
  var KEY = 'gp-theme';
  var root = document.documentElement;
  var memory = null; // used when storage is blocked
  function stored() { if (memory) return memory; try { var v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'system'; } catch (e) { return 'system'; } }
  function systemDark() { try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { return false; } }
  // The theme actually shown: 'light' or 'dark'.
  function resolved() { var choice = stored(); return choice === 'system' ? (systemDark() ? 'dark' : 'light') : choice; }
  function apply() {
    var choice = stored();
    if (choice === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', choice);
    var dark = resolved() === 'dark';
    var meta = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < meta.length; i++) {
      // With an explicit choice both tags show that theme's bar colour; with System each keeps its own media query.
      if (choice !== 'system') meta[i].setAttribute('content', dark ? '#161618' : '#f7f7f9');
      else meta[i].setAttribute('content', meta[i].getAttribute('media') && meta[i].getAttribute('media').indexOf('dark') >= 0 ? '#161618' : '#f7f7f9');
    }
    try { window.dispatchEvent(new CustomEvent('gp-theme-change', { detail: { choice: choice, theme: resolved() } })); } catch (e) { /* old browsers */ }
  }
  function set(choice) {
    try { if (choice === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, choice); memory = null; } catch (e) { memory = choice; /* storage blocked: remembered for this visit */ }
    apply();
  }
  apply();
  try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { if (stored() === 'system') apply(); }); } catch (e) { /* old browsers */ }
  window.PlannerTheme = { get: stored, resolved: resolved, set: set };
})();
