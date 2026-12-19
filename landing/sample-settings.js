// The embedded app can use its normal preference API without touching a real profile.
if (window !== window.parent && location.search === '?sample') {
  const values = new Map();
  Object.defineProperty(window, 'localStorage', {value:{
    getItem: key => values.get(key) ?? null,
    setItem: (key,value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  }});
  document.documentElement.classList.add('embedded');
}
