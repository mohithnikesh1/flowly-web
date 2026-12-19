// A real Monday-to-Sunday strip in the browser’s local time. No account data needed.
export function accountWeek() {
  const today = new Date();
  const stamp = today.toDateString();
  const strip = document.getElementById('account-week');
  if (strip.dataset.date === stamp) return;
  strip.dataset.date = stamp;
  strip.replaceChildren();
  const weekday = new Intl.DateTimeFormat('en', {weekday:'long'});
  const date = new Intl.DateTimeFormat('en', {weekday:'long', month:'long', day:'numeric'});
  const active = (today.getDay() + 6) % 7;
  document.getElementById('account-day').textContent = weekday.format(today) + '?';
  for (let i = 0; i < 7; i++) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i - active);
    const item = document.createElement('li');
    const number = document.createElement('b');
    number.textContent = String(day.getDate());
    item.append(weekday.format(day).slice(0, 3), number);
    item.setAttribute('aria-label', date.format(day));
    if (i === active) item.setAttribute('aria-current','date');
    strip.append(item);
  }
  strip.parentElement.hidden = false;
}
