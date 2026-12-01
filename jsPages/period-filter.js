// period-filter.js
// The month / year filter used on Analytics, as a reusable control: a filter
// button ("This month") opening a menu with a Monthly / Yearly switch,
// "This month" (or "This year"), then each year's months (or the years).
// Used by the Dashboard's Visitors per Trail and Hazard Trends cards.
//
//   const filter = createPeriodFilter(holder, {
//     timeZone: () => 'Asia/Manila',   // calendar months are taken here
//     firstYear: () => 2024,           // earliest year offered
//     storageKey: 'peakpath-…',        // optional: remember the choice
//     label: 'Visitors per Trail',     // for screen readers
//     onChange: (period) => {}
//   });
//   filter.period  -> { kind: 'month' | 'year', year, month, name, current,
//                       label, phrase, previousPhrase, monthKeys, contains(date) }

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const ymOf = (date, timeZone) => {
  const [year, month] = date.toLocaleDateString('en-CA', { timeZone }).split('-').map(Number);
  return { year, month };
};
const monthKey = (year, month) => `m${year}_${String(month).padStart(2, '0')}`;

/* A period object for a calendar month (month 1–12) or a whole year
   (month null), judged in `timeZone`. */
export function makePeriod(kind, year, month, timeZone = 'Asia/Manila') {
  const now = ymOf(new Date(), timeZone);
  if (kind === 'year') {
    const current = year === now.year;
    const lastMonth = current ? now.month : 12;
    return {
      kind, year, month: null, name: String(year), current,
      label: current ? 'This year' : `Year ${year}`,
      phrase: current ? 'this year' : `in ${year}`,
      previousPhrase: current ? 'last year' : String(year - 1),
      // Months that have begun: a year that is still running stops at now.
      monthKeys: Array.from({ length: lastMonth }, (unused, i) => monthKey(year, i + 1)),
      contains: (date) => ymOf(date, timeZone).year === year,
      containsPrevious: (date) => ymOf(date, timeZone).year === year - 1
    };
  }
  const name = `${MONTH_NAMES[month - 1]} ${year}`;
  const current = year === now.year && month === now.month;
  const prev = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const same = (date, y, m) => { const d = ymOf(date, timeZone); return d.year === y && d.month === m; };
  return {
    kind: 'month', year, month, name, current,
    label: current ? 'This month' : name,
    phrase: current ? 'this month' : `in ${name}`,
    previousPhrase: current ? 'last month' : `${MONTH_NAMES[prev.month - 1]} ${prev.year}`,
    monthKeys: [monthKey(year, month)],
    contains: (date) => same(date, year, month),
    containsPrevious: (date) => same(date, prev.year, prev.month)
  };
}

const STYLES = `
.period-filter { position: relative; display: inline-flex; }
.period-filter-btn { display: inline-flex; align-items: center; gap: 7px; border: 1px solid var(--border); border-radius: 9px; background: var(--card-bg, #fff); color: var(--text-secondary); font: inherit; font-size: 11.5px; font-weight: 600; padding: 7px 11px; cursor: pointer; white-space: nowrap; }
.period-filter-btn .fa-filter { color: var(--accent-dark, #1f6b39); }
.period-filter-btn:hover,
.period-filter-btn[aria-expanded="true"] { background: var(--accent-light, #e3f2e6); color: var(--accent-dark, #1f6b39); }
.period-caret { font-size: 9px; transition: transform .15s; }
.period-filter-btn[aria-expanded="true"] .period-caret { transform: rotate(180deg); }
.period-menu { position: fixed; z-index: 3000; width: 264px; max-height: 360px; overflow-y: auto; padding: 10px; border: 1px solid var(--border); border-radius: 12px; background: var(--card-bg, #fff); box-shadow: 0 10px 28px rgba(0, 0, 0, .14); }
.period-menu[hidden] { display: none; }
.period-menu button { border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--text-secondary); font: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer; }
.period-menu button:hover:not(:disabled) { background: var(--accent-light, #e3f2e6); color: var(--accent-dark, #1f6b39); }
.period-menu button[aria-pressed="true"] { background: var(--accent-light, #e3f2e6); color: var(--accent-dark, #1f6b39); border-color: var(--accent, #2f8f4e); }
.period-menu button:disabled { opacity: .35; cursor: default; }
.period-this-month { width: 100%; padding: 8px 10px; text-align: left; }
.period-year { margin: 10px 2px 6px; color: var(--text-muted, #8a948c); font-size: 10.5px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
.period-months { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
.period-months button { padding: 6px 0; }
.period-years { grid-template-columns: repeat(3, 1fr); }
.period-mode { display: flex; margin-bottom: 8px; border: 1px solid var(--border); border-radius: 9px; overflow: hidden; }
.period-mode button { flex: 1; padding: 7px 0; border-radius: 0; }
.period-mode button[aria-pressed="true"] { border-color: transparent; }
`;
let styled = false;

export function createPeriodFilter(holder, { timeZone = () => 'Asia/Manila', firstYear = () => null, storageKey = '', label = 'Period', onChange = () => {} } = {}) {
  if (!styled) {
    document.head.appendChild(Object.assign(document.createElement('style'), { textContent: STYLES }));
    styled = true;
  }
  const tz = () => timeZone() || 'Asia/Manila';
  const nowYM = () => ymOf(new Date(), tz());

  // The saved choice (if any, and not in the future), else this month.
  let period = (() => {
    try {
      const saved = storageKey && JSON.parse(localStorage.getItem(storageKey) || 'null');
      const now = nowYM();
      if (saved?.kind === 'year' && saved.year <= now.year) return makePeriod('year', saved.year, null, tz());
      if (saved?.kind === 'month' && saved.month >= 1 && saved.month <= 12
        && (saved.year < now.year || (saved.year === now.year && saved.month <= now.month))) {
        return makePeriod('month', saved.year, saved.month, tz());
      }
    } catch { /* storage blocked or unreadable */ }
    const { year, month } = nowYM();
    return makePeriod('month', year, month, tz());
  })();

  holder.classList.add('period-filter');
  holder.innerHTML = `
    <button type="button" class="period-filter-btn" aria-haspopup="dialog" aria-expanded="false" aria-label="${label} period">
      <i class="fa-solid fa-filter" aria-hidden="true"></i>
      <span class="period-filter-label"></span>
      <i class="fa-solid fa-chevron-down period-caret" aria-hidden="true"></i>
    </button>`;
  const button = holder.querySelector('.period-filter-btn');
  const labelEl = holder.querySelector('.period-filter-label');
  // The menu lives on <body> so a card's overflow never clips it.
  const menu = document.createElement('div');
  menu.className = 'period-menu';
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', `${label} period`);
  menu.hidden = true;
  document.body.appendChild(menu);

  const showLabel = () => {
    labelEl.textContent = period.label;
    button.title = `Filter by month or year · showing ${period.name}`;
  };
  showLabel();

  let mode = period.kind;
  const build = () => {
    const now = nowYM();
    const first = Math.min(now.year, firstYear() || now.year);
    const pressed = (y, m) => String(period.kind === 'month' && period.year === y && period.month === m);
    const yearPressed = (y) => String(period.kind === 'year' && period.year === y);
    let html = `<div class="period-mode" role="group" aria-label="View by">
      <button type="button" data-mode="month" aria-pressed="${mode === 'month'}"><i class="fa-solid fa-calendar-days" aria-hidden="true"></i> Monthly</button>
      <button type="button" data-mode="year" aria-pressed="${mode === 'year'}"><i class="fa-solid fa-calendar" aria-hidden="true"></i> Yearly</button>
    </div>`;
    if (mode === 'year') {
      html += `<button type="button" class="period-this-month" data-kind="year" data-year="${now.year}" aria-pressed="${yearPressed(now.year)}">
        <i class="fa-solid fa-calendar-day" aria-hidden="true"></i> This year (${now.year})</button>
        <div class="period-year">Whole year</div><div class="period-months period-years" role="group" aria-label="Years">`;
      for (let y = now.year; y >= first; y -= 1) {
        html += `<button type="button" data-kind="year" data-year="${y}" aria-pressed="${yearPressed(y)}">${y}</button>`;
      }
      menu.innerHTML = `${html}</div>`;
      return;
    }
    html += `<button type="button" class="period-this-month" data-kind="month" data-year="${now.year}" data-month="${now.month}" aria-pressed="${pressed(now.year, now.month)}">
      <i class="fa-solid fa-calendar-day" aria-hidden="true"></i> This month (${MONTH_NAMES[now.month - 1]} ${now.year})</button>`;
    for (let y = now.year; y >= first; y -= 1) {
      html += `<div class="period-year">${y}</div><div class="period-months" role="group" aria-label="${y}">`;
      for (let m = 1; m <= 12; m += 1) {
        const future = y === now.year && m > now.month;
        html += `<button type="button" data-kind="month" data-year="${y}" data-month="${m}" aria-pressed="${pressed(y, m)}"
          aria-label="${MONTH_NAMES[m - 1]} ${y}"${future ? ' disabled' : ''}>${MONTH_NAMES[m - 1].slice(0, 3)}</button>`;
      }
      html += '</div>';
    }
    menu.innerHTML = html;
  };

  // Under the button, right edges lined up, kept inside the window.
  const place = () => {
    const box = button.getBoundingClientRect();
    const width = menu.offsetWidth;
    const left = Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8));
    const below = box.bottom + 6;
    const top = below + menu.offsetHeight > window.innerHeight - 8 ? Math.max(8, box.top - menu.offsetHeight - 6) : below;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  };

  const setOpen = (open) => {
    if (open) { mode = period.kind; build(); }
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      place();
      (menu.querySelector('[aria-pressed="true"]:not([data-mode])') || menu.querySelector('button'))?.focus();
    }
  };

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    setOpen(menu.hidden);
  });
  menu.addEventListener('click', (event) => {
    // The menu is redrawn on a mode switch, so the clicked button may be
    // detached by the time the page sees the click: keep it in here.
    event.stopPropagation();
    const modeButton = event.target.closest('button[data-mode]');
    if (modeButton) {
      if (modeButton.dataset.mode !== mode) {
        mode = modeButton.dataset.mode;
        build();
        place();
        menu.querySelector(`[data-mode="${mode}"]`)?.focus();
      }
      return;
    }
    const choice = event.target.closest('button[data-kind]');
    if (!choice || choice.disabled) return;
    period = choice.dataset.kind === 'year'
      ? makePeriod('year', Number(choice.dataset.year), null, tz())
      : makePeriod('month', Number(choice.dataset.year), Number(choice.dataset.month), tz());
    try {
      if (storageKey) localStorage.setItem(storageKey, JSON.stringify({ kind: period.kind, year: period.year, month: period.month }));
    } catch { /* not remembered */ }
    showLabel();
    setOpen(false);
    button.focus();
    onChange(period);
  });
  document.addEventListener('click', () => { if (!menu.hidden) setOpen(false); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) { setOpen(false); button.focus(); }
  });
  window.addEventListener('resize', () => { if (!menu.hidden) setOpen(false); });
  window.addEventListener('scroll', (event) => { if (!menu.hidden && !menu.contains(event.target)) setOpen(false); }, true);

  return {
    get period() {
      // "This month" rolls over at midnight on the 1st without a reload.
      if (period.current) {
        const now = nowYM();
        if (period.kind === 'month' && (now.year !== period.year || now.month !== period.month)) period = makePeriod('month', now.year, now.month, tz());
        if (period.kind === 'year' && now.year !== period.year) period = makePeriod('year', now.year, null, tz());
        showLabel();
      }
      return period;
    }
  };
}
