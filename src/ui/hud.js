// Everything drawn over the 3D room in HTML: start menu, instrument strip, procedures binder,
// malfunctions, outcome report, settings and saves, tooltip.
import { helpFor } from './help.js';
import { SCREENS } from './displays.js';
import { clock as clockAt, setSeason } from '../sim/grid.js';
import { PARTS, CREWS, CREDIT, RATES, wearOf, jobOn, blocker, startJob, costOf } from '../sim/maintenance.js';
import { season, SEASONS } from '../sim/weather.js';
import { PANELS, CONTROLS, METERS } from '../sim/catalog.js';
import { FAULTS } from '../sim/faults.js';
import { store } from './store.js';
import css from './hud.css';

const SPEEDS = [1, 2, 5, 10, 30, 60, 120];
const STARTS = [
  ['cold', 'Cold shutdown', 'Start everything from empty pipes.', /./],
  ['standby', 'Hot standby', 'At temperature and pressure, ready to go critical.', /critical|standby|reactor start/i],
  ['roll', 'Ready to roll the turbine', 'Reactor at low power, steam waiting.', /turbine|roll|synchron/i],
  ['full', 'Full power', 'Run it, or break it.', /full|load|power operation/i],
];
const REPORTS = {
  fuel: ['Fuel cladding has failed', v => `The thin metal tubes that hold the uranium pellets have split on about ${pct(v)} of the fuel, because it was not cooled well enough for the heat it was making. Radioactive gases are now in the reactor coolant.`],
  melt: ['The core is melting', v => `About ${pct(v)} of the fuel has melted. It lost its cooling water for long enough that its own decay heat destroyed it. This core cannot be repaired; keeping water on it limits what happens next.`],
  ctmt: ['The containment has failed', () => 'Pressure inside the containment building went beyond what the structure can hold. It is leaking, so radioactive material can now reach the outside.'],
  turb: ['The turbine is badly damaged', v => `Damage to the turbine-generator is about ${pct(v)}. Typical causes are water carried in with the steam, rubbing from uneven heating, running with high vibration, or closing the generator breaker out of step with the grid.`],
};
const pct = v => (v < 0.995 ? Math.max(1, Math.round(v * 100)) : 100) + '%';

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const k in props || {}) {
    const v = props[k];
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list' && k !== 'role') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return e;
}
const btn = (label, onclick, props = {}) => h('button', { type: 'button', onclick, ...props }, label);
const setText = (e, s) => { if (e.textContent !== s) e.textContent = s; };

function clock(t) {
  const s = Math.floor(t + 8 * 3600), day = Math.floor(s / 86400), two = n => String(n).padStart(2, '0');
  return `${day ? `D${day + 1} ` : ''}${two(Math.floor(s / 3600) % 24)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

function ctlName(id) {
  return CONTROLS[id]?.label || METERS[id]?.label || PANELS.find(p => p.id === id)?.title || id;
}

export function createHud(game) {
  const { sim, room, audio, procedures } = game;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const narrow = window.matchMedia('(max-width: 719px)');
  document.head.append(h('style', null, css));

  // ------------------------------------------------------------ settings ---
  const settings = { volume: 0.6, srClicks: true, autoSlow: true, quality: 'high', guided: false, ...(store.get('settings') || {}) };
  const saveSettings = () => store.set('settings', settings);
  function applySettings() {
    audio?.setVolume?.(settings.volume);
    if (audio) audio.srClicks = settings.srClicks;
    const dpr = window.devicePixelRatio || 1;
    const pr = { low: 0.6, medium: 1, high: Math.min(dpr, 1.5) }[settings.quality] ?? 1;
    if (room.maxPR !== pr) { room.maxPR = pr; room.renderer.setPixelRatio(pr); room.resize(); }
  }

  // ------------------------------------------------------------- tooltip ---
  const tip = h('div', { id: 'tip', role: 'tooltip' });
  room.onHover = (info, at) => {
    if (!info || !at) { tip.style.display = 'none'; return; }
    tip.replaceChildren(h('b', null, info.label), ...(info.text ? [h('span', null, info.text)] : []), ...(info.help ? [h('p', null, info.help)] : []));
    tip.style.display = 'block';
    tip.style.left = Math.max(4, Math.min(at.x + 16, innerWidth - tip.offsetWidth - 4)) + 'px';
    tip.style.top = Math.max(4, at.y + 20 + tip.offsetHeight > innerHeight ? at.y - tip.offsetHeight - 10 : at.y + 20) + 'px';
  };

  // ------------------------------------------------------- instrument bar ---
  const timeEl = h('output', { class: 'clock', 'aria-label': 'Simulation clock' });
  const rateEl = h('span', { class: 'rate' });
  const pauseBtn = btn('Pause', () => togglePause(), { class: 'pause', title: 'Pause or run (space)' });
  const speedBtns = SPEEDS.map(s => btn(s + '×', () => setSpeed(s), { 'aria-label': `Time compression ${s} times` }));
  const readouts = [['Reactor', 'nis.pr', '%', 1], ['Output', 'gen.mw', 'MWe', 0], ['Demand', 'grid.ref', 'MW', 0], ['T avg', 'tavg', '°C', 1], ['Pressure', 'pzr.p', 'MPa', 2]]
    .map(([label, tag, unit, dec]) => {
      const v = h('b');
      return { tag, dec, v, el: h('div', { class: 'readout', title: helpFor('meter', tag) }, h('span', null, label), h('div', null, v, h('i', null, unit))) };
    });
  // the demand box opens the dispatch page
  const demand = readouts.find(r => r.tag === 'grid.ref').el;
  Object.assign(demand, { tabIndex: 0, title: helpFor('meter', 'grid.ref') + ' Click for the dispatch page (G).', onclick: () => toggleDrawer('grid'), onkeydown: e => { if (e.key === 'Enter') toggleDrawer('grid'); } });
  demand.setAttribute('role', 'button'); demand.classList.add('link');
  const alarmBtn = btn('', () => { alarmPress('ALM_ACK', 1, 2); }, { class: 'alarm', title: 'Acknowledge alarms' });
  const silenceBtn = btn('Silence', () => alarmPress('ALM_SIL'), { title: 'Silence the horn' });
  const resetBtn = btn('Reset', () => alarmPress('ALM_RESET', 3, 0), { title: 'Reset cleared alarms' });
  const procBtn = btn('Procedures', () => toggleDrawer('proc'), { class: 'first', title: 'Procedures binder (P or B)', 'aria-expanded': 'false' });
  const faultBtn = btn('Malfunctions', () => toggleDrawer('fault'), { title: 'Malfunctions (F)', 'aria-expanded': 'false' });
  const careBtn = btn('Repairs', () => toggleDrawer('care'), { title: 'Wear and repairs (M)', 'aria-expanded': 'false' });
  const panelBtn = btn('Panels', () => togglePanels(), { title: 'Jump to a panel (keys 1 to 7)', 'aria-expanded': 'false' });
  const menuBtn = btn('Menu', () => menu(), { title: 'Menu (Esc)' });
  const panelList = h('div', { class: 'panels plate-box', hidden: true },
    PANELS.map((p, i) => btn([h('kbd', null, String(i + 1)), p.title], () => { togglePanels(false); room.focus(p.id); })),
    btn([h('kbd', null, '0'), 'Operator seat'], () => { togglePanels(false); room.goSeat(); }));
  const tickerText = h('span');
  const tickerTime = h('time');
  const ticker = btn([tickerTime, tickerText], () => toggleDrawer('log'), { class: 'ticker', title: 'Event log', hidden: true });
  const bar = h('header', { class: 'bar', hidden: true },
    h('div', { class: 'grp time' }, h('div', { class: 'clockbox' }, timeEl, rateEl), pauseBtn,
      h('div', { class: 'speeds', role: 'group', 'aria-label': 'Time compression' }, speedBtns)),
    h('div', { class: 'grp values' }, readouts.map(r => r.el)),
    h('nav', { class: 'grp tools' }, alarmBtn, silenceBtn, resetBtn, procBtn, faultBtn, careBtn, panelBtn, menuBtn));
  const toast = h('div', { class: 'toast', role: 'status', hidden: true });
  const cards = h('div', { class: 'cards' });

  function setSpeed(s) { sim.speed = s; game.actual = s; game.paused = false; tick(); }
  function togglePause() { game.paused = !game.paused; tick(); }
  function alarmPress(id, from, to) {
    sim.press(id);
    // a stopped plant does not process buttons, so move the tiles here
    if (game.paused && from !== undefined) for (const k in sim.alarms) if (sim.alarms[k] === from) sim.alarms[k] = to;
    audio?.click?.('button');
    setTimeout(tick, 80);
  }
  function togglePanels(on = panelList.hidden) {
    panelList.hidden = !on;
    panelBtn.setAttribute('aria-expanded', String(on));
    if (on) panelList.querySelector('button').focus();
  }

  let toastTimer;
  function notice(msg) {
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
  }

  // ------------------------------------------------------------- drawers ---
  const drawerTitle = h('h2');
  const drawerBody = h('div', { class: 'body' });
  const drawer = h('aside', { class: 'drawer', hidden: true, role: 'dialog', 'aria-modal': 'false' },
    h('div', { class: 'head' }, drawerTitle, btn('Close', () => closeDrawer(), { class: 'close' })), drawerBody);
  let open = null;

  // keep the room's point of interest in the part of the window the drawer leaves free
  function viewShift() {
    const cam = room.camera, W = window.innerWidth, H = window.innerHeight;
    if (!open) cam.clearViewOffset();
    else if (narrow.matches) cam.setViewOffset(W, H, 0, Math.round(drawer.offsetHeight / 2), W, H);
    else cam.setViewOffset(W, H, Math.round(drawer.offsetWidth / 2), 0, W, H);
  }
  window.addEventListener('resize', viewShift);

  function toggleDrawer(kind) { open === kind ? closeDrawer() : openDrawer(kind); }
  function openDrawer(kind) {
    open = kind;
    togglePanels(false);
    drawer.hidden = false;
    drawer.dataset.kind = kind;
    procBtn.setAttribute('aria-expanded', String(kind === 'proc'));
    faultBtn.setAttribute('aria-expanded', String(kind === 'fault'));
    render();
    drawerBody.scrollTop = 0;
    if (kind === 'proc') scrollToCurrent();
    viewShift();
    drawer.querySelector('.close').focus({ preventScroll: true });
  }
  function closeDrawer() {
    if (!open) return;
    const was = open;
    open = null;
    drawer.hidden = true;
    showing = null;
    applyHighlight();
    procBtn.setAttribute('aria-expanded', 'false');
    faultBtn.setAttribute('aria-expanded', 'false');
    viewShift();
    ({ proc: procBtn, fault: faultBtn, log: ticker, grid: demand, care: careBtn })[was].focus({ preventScroll: true });
  }
  function render() {
    if (open === 'proc') renderProc();
    else if (open === 'fault') renderFaults();
    else if (open === 'log') renderLog();
    else if (open === 'grid') renderGrid();
    else if (open === 'care') renderCare();
  }

  // ---------------------------------------------------------- procedures ---
  let ticks = store.get('ticks') || {};
  let procId = store.get('proc') || null, showIndex = !procId, showing = null, stepEls = [], whyOpen = new Set();
  const proc = () => procedures.find(p => p.id === procId);
  const ticked = (p, i) => !!ticks[p.id]?.[i];
  const doneCount = p => p.steps.reduce((n, s, i) => n + (ticked(p, i) ? 1 : 0), 0);
  const current = p => p.steps.findIndex((s, i) => !ticked(p, i));
  function setTick(p, i, v) {
    const t = ticks[p.id] ||= {};
    if (v) t[i] = 1; else delete t[i];
    store.set('ticks', ticks);
  }
  function choose(id) {
    procId = id; showIndex = !id; showing = null; whyOpen = new Set();
    store.set('proc', id);
    render();
    drawerBody.scrollTop = 0;
    applyHighlight();
  }

  function renderProc() {
    setText(drawerTitle, 'Procedures');
    const p = proc();
    const guided = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings.guided,
      onchange: e => { settings.guided = e.target.checked; saveSettings(); applyHighlight(); } }), 'Guided: ring the next control');
    if (showIndex || !p) {
      const groups = new Map();
      for (const q of procedures) (groups.get(q.group) || groups.set(q.group, []).get(q.group)).push(q);
      drawerBody.replaceChildren(guided, ...[...groups].map(([g, list]) => h('section', null, h('h3', null, g || 'Procedures'),
        list.map(q => btn([h('span', { class: 'code' }, q.code), h('span', { class: 'name' }, q.title),
          h('span', { class: 'count' }, `${doneCount(q)}/${q.steps.length}`)], () => choose(q.id), { class: 'entry' + (q.id === procId ? ' last' : '') })))));
      return;
    }
    const n = doneCount(p), cur = current(p);
    stepEls = p.steps.map((s, i) => {
      const ids = [s.ctl || []].flat();
      return h('li', { class: (ticked(p, i) ? 'done' : '') + (i === cur ? ' current' : ''), 'aria-current': i === cur ? 'step' : undefined },
        h('label', null, h('input', { type: 'checkbox', checked: ticked(p, i), 'aria-label': `Step ${i + 1} done`,
          onchange: e => { setTick(p, i, e.target.checked); renderProc(); applyHighlight(); } }),
          h('span', { class: 'num' }, String(i + 1)), h('span', { class: 'text' }, s.text)),
        s.note ? h('p', { class: 'note' }, s.note) : null,
        h('div', { class: 'more' },
          ids.map(id => btn(ids.length > 1 ? 'Show ' + ctlName(id) : 'Show me', () => show(id), { class: 'show', title: ctlName(id) })),
          s.why ? h('details', { open: whyOpen.has(i), ontoggle: e => { e.target.open ? whyOpen.add(i) : whyOpen.delete(i); } },
            h('summary', null, 'Why'), h('p', null, s.why)) : null));
    });
    const i = procedures.indexOf(p), next = procedures[i + 1];
    drawerBody.replaceChildren(
      h('div', { class: 'procnav' }, btn('Index', () => choose(null)), guided),
      h('div', { class: 'titleblock' }, h('span', { class: 'code' }, p.code), h('h3', null, p.title),
        h('progress', { max: p.steps.length, value: n, 'aria-label': 'Progress' }), h('span', { class: 'count' }, `${n} of ${p.steps.length}`)),
      p.intro ? h('p', { class: 'intro' }, p.intro) : null,
      h('ol', { class: 'steps' }, stepEls),
      h('div', { class: 'procfoot' },
        cur < 0 && next ? btn(`Next: ${next.code} ${next.title}`, () => choose(next.id), { class: 'primary' }) : null,
        btn('Clear all ticks', () => { delete ticks[p.id]; store.set('ticks', ticks); renderProc(); applyHighlight(); })));
  }
  function scrollToCurrent() {
    const p = proc();
    if (!p || showIndex) return;
    const li = stepEls[current(p)];
    if (li) drawerBody.scrollTop = Math.max(0, li.offsetTop - drawerBody.clientHeight / 3);
  }

  function show(id) {
    if (!room.focus(id)) { notice(`${ctlName(id)} has no place in the room to show.`); return; }
    showing = { id, step: proc() && current(proc()) };
    applyHighlight();
  }

  // one outline at a time: a "Show me" wins, else guided mode cycles through the current step's items
  let lit = null;
  function applyHighlight() {
    const p = proc(), cur = p ? current(p) : -1;
    if (showing && showing.step !== cur) showing = null;
    let id = showing?.id ?? null;
    if (!id && settings.guided && game.started && cur >= 0) {
      const ids = [p.steps[cur].ctl || []].flat();
      if (ids.length) id = ids[Math.floor(performance.now() / 1600) % ids.length];
    }
    if (id !== lit) { lit = id; room.highlight(id); }
  }

  function checkProc() {
    const p = proc();
    if (!p || !game.started || game.paused) return;
    let moved = false;
    for (let i = current(p); i >= 0; i = current(p)) {
      let ok = false;
      try { ok = !!p.steps[i].done?.(sim); } catch (e) { console.warn('procedure step', p.id, i, e); }
      if (!ok) break;
      setTick(p, i, true);
      moved = true;
    }
    if (moved && open === 'proc' && !showIndex) {
      const focused = drawer.contains(document.activeElement);
      renderProc();
      scrollToCurrent();
      if (focused) drawer.querySelector('.close').focus({ preventScroll: true });
    }
  }

  // ---------------------------------------------------------- grid demand ---
  const money = v => (v < 0 ? '-$' : '$') + Math.abs(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
  function renderGrid() {
    setText(drawerTitle, 'Grid demand');
    const g = sim.s?.grid;
    if (!g) return drawerBody.replaceChildren(h('p', { class: 'intro' }, 'No link to the dispatcher.'));
    let page = drawerBody.querySelector('.grid');
    if (!page) {
      const chart = h('canvas', { width: 1024, height: 768, role: 'img', 'aria-label': 'Plan for the next day' });
      page = h('div', { class: 'grid' }, h('p', { class: 'speech', role: 'status' }), chart, h('p', { class: 'weather' }), h('dl'),
        btn('', () => { sim.set('T_DISP', sim.ctl.T_DISP ? 0 : 1); renderGrid(); }, { class: 'primary' }),
        h('label', { class: 'season' }, 'Season ', h('select', { id: 'season', onchange: e => { setSeason(sim.s.grid, e.target.value, sim.time); renderGrid(); } }, Object.keys(SEASONS).map(k => h('option', { value: k }, k[0].toUpperCase() + k.slice(1))))),
        h('p', { class: 'note' }, 'Remote dispatch moves the turbine load for you. You still look after the reactor: keep rods in AUTO and trim with boron. You are paid for what you deliver, less a charge when you are more than 25 MW off schedule. While off line you buy your own electricity.'));
      drawerBody.replaceChildren(page);
    }
    const say = !g.on ? `When you are synchronised we would like ${g.target} MW.` : g.start ? `Come up to ${g.target} MW at your own pace. The schedule starts when you get there.` : g.next ? `Go to ${g.next.mw} MW from ${clockAt(g.next.at)}, 5 MW per minute.` : Math.abs(g.target - g.ref) > 1 ? `Moving to ${g.target} MW. You should be passing ${Math.round(g.ref)} MW now.` : `Hold ${g.target} MW.`;
    setText(page.querySelector('.speech'), `“${g.ev ? g.ev.msg + '. ' : ''}${say}”`);
    SCREENS.grid.draw(page.querySelector('canvas').getContext('2d'), sim, 0);
    const w = g.now, pick = page.querySelector('select'), cur = g.wx ? season(g.wx, sim.time).toLowerCase() : 'winter';
    if (document.activeElement !== pick) pick.value = cur;
    if (w) setText(page.querySelector('.weather'), `${w.sky}, ${w.temp.toFixed(0)} °C, wind ${Math.round(w.wind * 3.6)} km/h. ${w.temp < 8 ? 'Heating is pushing demand up.' : w.temp > 24 ? 'Air conditioning is pushing demand up.' : 'Mild weather keeps demand down.'} ${g.wind + g.solar > 1800 ? 'Wind and solar are covering a lot of it, so you are asked for less.' : 'Wind and solar are giving little, so you are needed more.'}`);
    page.querySelector('dl').replaceChildren(...[['Difference from schedule', g.on ? `${Math.round(g.dev) || 0} MW` : 'off line'], ['Price now', `$${Math.round(g.price || 0)} per MWh`], ['Energy sold', `${Math.round(g.sold)} MWh`], ['On schedule', g.tOn ? `${Math.round(100 * g.tOk / g.tOn)}% of the time` : 'no time on line yet'], ['Account', money(g.cash)]].flatMap(([a, b]) => [h('dt', null, a), h('dd', null, b)]));
    setText(page.querySelector('button'), sim.ctl.T_DISP ? 'Take local control' : 'Switch to remote dispatch');
  }

  // --------------------------------------------------------- maintenance ---
  let care = null; // rows are built once and updated in place, so a click is never lost to a redraw
  function renderCare() {
    setText(drawerTitle, 'Maintenance');
    const u = sim.s?.mt, g = sim.s?.grid;
    if (!u || !g) return drawerBody.replaceChildren(h('p', { class: 'intro' }, 'Run the plant for a moment first.'));
    if (!care || !drawerBody.contains(care.el)) {
      care = { rows: {}, money: h('b'), crews: h('span'), spent: h('span') };
      const row = id => {
        const c = PARTS[id], r = care.rows[id] = { pct: h('b'), fill: h('i'), why: h('small', { class: 'why' }), btns: {} };
        for (const t in c.jobs) r.btns[t] = btn('', () => { const why = startJob(sim, id, t); if (why) notice(`${c.name}: ${why}.`); else audio?.click?.('button'); renderCare(); }, { title: `${t === 'service' ? 'Service: cheaper and quicker, but it does not come back as new' : 'Replace: back to new'}` });
        return h('div', { class: 'part' }, h('div', { class: 'ph' }, h('span', null, c.name), r.pct), h('div', { class: 'meter' }, r.fill), h('small', null, c.effect), h('div', { class: 'row' }, Object.values(r.btns)), h('div', { class: 'whyrow' }, r.why, c.kind === 'motor' || /^(DG|PORV)/.test(id) ? btn('Show switch', () => room.focus(id), { class: 'small' }) : ''));
      };
      const due = Object.keys(PARTS).filter(id => wearOf(sim, id) > 0.25).sort((a, b) => wearOf(sim, b) - wearOf(sim, a)), rest = Object.keys(PARTS).filter(id => !due.includes(id));
      const groups = [...(due.length ? [['Needs attention', due]] : []), ...[...new Set(rest.map(id => PARTS[id].group))].map(n => [n, rest.filter(id => PARTS[id].group === n)])];
      care.rate = h('select', { id: 'wear-rate', onchange: e => { sim.s.mt.rate = e.target.value; } }, [['off', 'No wear'], ['real', 'True to life (very slow)'], ['game', 'Normal'], ['hard', 'Harsh']].map(([v, t]) => h('option', { value: v }, t)));
      care.el = h('div', { class: 'care' }, h('p', { class: 'intro' }, 'Everything wears as you use it. Repairs take the equipment out of service, so swap to its partner first.'),
        h('p', { class: 'purse' }, 'Account ', care.money, care.crews, care.spent), h('label', { class: 'season' }, 'Wear ', care.rate),
        groups.map(([n, ids]) => h('fieldset', null, h('legend', null, n), ids.map(row))));
      drawerBody.replaceChildren(care.el);
    }
    setText(care.money, money(g.cash)); setText(care.crews, `${CREWS - u.jobs.length} of ${CREWS} crews free`); setText(care.spent, `${money(u.spent)} spent. Credit to ${money(-CREDIT)}`);
    if (document.activeElement !== care.rate) care.rate.value = u.rate in RATES ? u.rate : 'game';
    for (const id in PARTS) {
      const c = PARTS[id], r = care.rows[id], good = Math.round(100 * (1 - wearOf(sim, id))), job = jobOn(sim, id), whys = new Set();
      setText(r.pct, good + '%'); r.fill.style.width = good + '%'; r.fill.className = good < 45 ? 'bad' : good < 65 ? 'worn' : '';
      for (const t in c.jobs) { const cost = costOf(sim, id, t), hrs = c.jobs[t][1], why = blocker(sim, id, t), b = r.btns[t]; setText(b, `${t === 'service' ? 'Service' : 'Replace'} ${money(cost)} · ${hrs} h`); b.disabled = !!why; if (why) whys.add(why); }
      setText(r.why, job ? `Crew at work. Ready at ${clockAt(job.end)}, in ${((job.end - sim.time) / 3600).toFixed(1)} h.` : whys.size ? `Before work can start: ${[...whys][0]}.` : '');
    }
  }

  // -------------------------------------------------------- malfunctions ---
  function renderFaults() {
    setText(drawerTitle, 'Malfunctions');
    const groups = [...new Set(FAULTS.map(f => f.group))];
    const armed = game.random;
    drawerBody.replaceChildren(
      h('p', { class: 'intro' }, 'Each switch only breaks a piece of equipment. What follows comes from the plant.'),
      h('div', { class: 'procfoot' },
        armed ? btn('Cancel the random fault', () => { game.random = null; renderFaults(); })
          : btn('Random fault in the next 10 minutes', () => {
            const pool = FAULTS.filter(f => !sim.faults[f.id]);
            if (!pool.length) return;
            game.autosave();
            game.random = { id: pool[Math.random() * pool.length | 0].id, at: sim.time + 30 + Math.random() * 570 };
            renderFaults();
          }, { class: 'primary' }),
        btn('Clear all', () => { for (const f of FAULTS) sim.faults[f.id] = 0; game.random = null; renderFaults(); })),
      armed ? h('p', { class: 'armed', role: 'status' }, 'A fault is armed. It will strike within 10 minutes of plant time.') : '',
      ...groups.map(g => h('fieldset', null, h('legend', null, g), FAULTS.filter(f => f.group === g).map(f =>
        h('label', { class: 'fault' }, h('input', { type: 'checkbox', role: 'switch', checked: !!sim.faults[f.id], onchange: e => {
          if (e.target.checked) game.autosave();
          sim.faults[f.id] = e.target.checked ? 1 : 0;
        } }), h('span', null, h('b', null, f.name), h('small', null, f.desc)))))));
  }
  function faultsChanged() { if (open === 'fault') renderFaults(); }

  // ----------------------------------------------------------------- log ---
  let logSeen = null, shown = null;
  function renderLog() {
    setText(drawerTitle, 'Event log');
    const rows = sim.log.slice(-80).reverse();
    drawerBody.replaceChildren(rows.length ? h('ul', { class: 'log' }, rows.map(e => h('li', { class: 'p' + e.pri }, h('time', null, clock(e.t)), h('span', null, e.msg))))
      : h('p', { class: 'intro' }, 'Nothing has happened yet.'));
  }
  function watchLog() {
    const log = sim.log, last = log[log.length - 1] || null;
    if (last === logSeen && shown !== undefined) return;
    const from = log.lastIndexOf(logSeen) + 1;
    const fresh = logSeen && !from ? [] : log.slice(from);
    logSeen = last;
    const urgent = fresh.find(e => e.pri === 1);
    if (urgent && settings.autoSlow && sim.speed > 1) {
      sim.speed = 1;
      notice(`Time compression dropped to 1×: ${urgent.msg}`);
    }
    let pick = null;
    for (let i = log.length - 1; i >= 0 && !pick; i--) if (log[i].pri <= 2) pick = log[i];
    shown = pick || last;
    ticker.hidden = !shown;
    if (shown) { setText(tickerTime, clock(shown.t)); setText(tickerText, shown.msg); ticker.classList.toggle('urgent', shown.pri === 1); }
    if (open === 'log') renderLog();
  }

  // ------------------------------------------------------- outcome report ---
  let card = null, cardKinds = [];
  function closeCard() { card?.remove(); card = null; cardKinds = []; }
  function showCard(title, parts, kinds, extra) {
    card?.remove();
    const points = game.rewindPoints(kinds).slice(0, 4);
    const select = h('select', { 'aria-label': 'Rewind to' }, points.map((e, i) =>
      h('option', { value: String(i) }, `${clock(e.time)}  (${Math.max(0, Math.round((sim.time - e.time) / 60))} min ago)`)));
    card = h('section', { class: 'card', role: 'alertdialog', 'aria-label': title },
      h('h2', null, title), parts,
      points.length
        ? h('div', { class: 'rewind' }, h('label', null, 'Autosave ', select),
          btn('Rewind', () => { game.rewind(points[+select.value]); closeCard(); notice('Rewound. The plant is paused; press space or Run when ready.'); tick(); }, { class: 'primary' }))
        : h('p', { class: 'note' }, 'There is no autosave from before this happened. Use the menu to load a save or start again.'),
      extra ?? btn('Continue', () => closeCard()));
    cards.append(card);
  }
  function report(kind) {
    if (!cardKinds.includes(kind)) cardKinds.push(kind);
    const values = { fuel: sim.core?.failed, melt: sim.core?.melted, ctmt: 1, turb: sim.turb?.damaged };
    const led = sim.log.filter(e => e.pri === 1).slice(-5);
    showCard(REPORTS[cardKinds.at(-1)][0], [
      ...cardKinds.map(k => h('p', null, REPORTS[k][1](values[k]))),
      led.length ? h('div', null, h('h3', null, 'What led up to it'), h('ul', { class: 'log' }, led.map(e => h('li', null, h('time', null, clock(e.t)), h('span', null, e.msg))))) : null,
    ], cardKinds);
  }
  function crash(err) {
    cardKinds = [];
    showCard('The simulation stopped', [h('p', null, 'The plant model hit an error and has been paused. Rewind to an earlier autosave to carry on.'),
      h('p', { class: 'note' }, String(err?.message || err))], [], btn('Dismiss', () => closeCard()));
  }

  // ------------------------------------------------------------- dialogs ---
  function dialog(cls, label, onclose) {
    const d = h('dialog', { class: cls, 'aria-label': label });
    d.addEventListener('close', () => { d.remove(); onclose?.(); });
    document.body.append(d);
    return d;
  }
  const sheet = (title, ...kids) => {
    const d = dialog('sheet', title);
    d.append(h('div', { class: 'head' }, h('h2', null, title), btn('Close', () => d.close(), { class: 'close' })), h('div', { class: 'body' }, kids));
    d.showModal();
    return d;
  };

  // ---------------------------------------------------------------- menu ---
  let menuEl = null, driftFrom = 0;
  function menu() {
    if (menuEl) return;
    const inGame = game.started, wasPaused = game.paused;
    if (inGame) game.autosave();
    game.paused = true;
    closeDrawer();
    togglePanels(false);
    tip.style.display = 'none';
    if (audio) audio.muted = true;
    const auto = store.get('auto');
    driftFrom = performance.now() / 1000;
    const d = menuEl = dialog('menu', 'Unit 1 start menu', () => {
      menuEl = null;
      if (audio) audio.muted = false;
      if (game.started) { if (d.returnValue === 'resume') game.paused = wasPaused; room.goSeat(); }
      tick();
    });
    d.addEventListener('cancel', e => { e.preventDefault(); if (inGame) d.close('resume'); });
    const go = fn => { try { fn(); d.close(); } catch (e) { console.error(e); notice('Could not load: ' + e.message); } };
    const starts = STARTS.map(([kind, name, desc, match], n) => {
      let armed = false;
      const small = h('small', null, desc);
      return btn([h('span', { class: 'no' }, String(n + 1)), h('span', null, h('b', null, name), small)], e => {
        if (inGame && !armed) { armed = true; small.textContent = 'Press again to leave the current run and start here.'; e.currentTarget.classList.add('armed'); return; }
        go(() => {
          game.startNew(kind);
          if (settings.guided) {
            const p = procedures.find(q => match.test(`${q.title} ${q.group}`)) || procedures[0];
            if (p) { choose(p.id); openDrawer('proc'); }
          } else choose(null);
        });
      }, { class: 'start' });
    });
    const first = inGame ? btn('Resume', () => d.close('resume'), { class: 'primary wide' })
      : auto ? btn(['Continue', h('small', null, `Autosave at ${clock(auto.sim?.time || 0)} plant time`)], () => go(() => game.loadWrapper(auto)), { class: 'primary wide' }) : null;
    d.append(h('div', { class: 'title' }, h('h1', null, 'Unit 1'), h('p', null, 'Pressurized water reactor simulator')),
      h('div', { class: 'body' },
        first,
        h('h2', null, inGame ? 'Start again from' : 'Starting point'),
        h('div', { class: 'starts' }, starts),
        h('label', { class: 'check guided' }, h('input', { type: 'checkbox', checked: settings.guided, onchange: e => { settings.guided = e.target.checked; saveSettings(); } }),
          h('span', null, h('b', null, 'Guided startup'), ' Opens the procedure and rings the next control.')),
        h('div', { class: 'row' }, btn('Save and load', () => saves(go)), btn('Settings', () => preferences())),
        h('details', { class: 'help' }, h('summary', null, 'Controls'), h('dl', null, [
          ['Look around', 'Drag'], ['Walk', 'W A S D or arrows'], ['Zoom', 'Wheel or pinch'], ['Work a switch', 'Click. With three or more positions, click its right or left half'],
          ['Knobs', 'Drag up or down, or use the wheel'], ['Zoom to an instrument', 'Double-click or double-tap'], ['Panels, seat', '1 to 7, 0'],
          ['Pause', 'Space'], ['Procedures', 'P or B'], ['Malfunctions', 'F'], ['Grid demand', 'G'], ['Maintenance', 'M'], ['Menu', 'Esc'],
        ].map(([a, b]) => [h('dt', null, a), h('dd', null, b)])))),
      h('div', { class: 'foot' }, h('span', null, '2000 MWt, two-loop PWR'), h('span', null, 'Dwg U1-001 rev A')));
    d.showModal();
    (d.querySelector('.body > .primary') || starts[0]).focus({ preventScroll: true });
    d.scrollTop = 0;
  }

  // ------------------------------------------------------- saves, settings ---
  function saves(go) {
    const msg = h('p', { class: 'note', role: 'status' }, store.persistent ? '' : 'This browser is not keeping saves between visits. Use the text export below.');
    const list = h('div', { class: 'slots' });
    const done = d => { d.close(); };
    const d = sheet('Save and load');
    const load = w => { try { go(() => game.loadWrapper(w)); done(d); } catch (e) { msg.textContent = e.message; } };
    const fill = () => list.replaceChildren(...[1, 2, 3].map(n => {
      const s = store.get('slot' + n);
      return h('div', { class: 'slot' }, h('span', null, h('b', null, `Slot ${n}`), h('small', null, s ? `${clock(s.sim?.time || 0)} plant time, saved ${new Date(s.when).toLocaleString()}` : 'Empty')),
        btn('Save', () => { store.set('slot' + n, { ...game.snapshot(), when: Date.now() }); msg.textContent = store.persistent ? `Saved to slot ${n}.` : `Slot ${n} is kept only until this page closes.`; fill(); }, { disabled: !game.started }),
        btn('Load', () => load(s), { disabled: !s }));
    }));
    fill();
    const area = h('textarea', { rows: 4, spellcheck: false, 'aria-label': 'Save as text' });
    d.querySelector('.body').append(list, h('h3', null, 'As text'), area,
      h('div', { class: 'row' },
        btn('Export current', () => {
          area.value = JSON.stringify(game.snapshot());
          area.select();
          msg.textContent = 'Copy the selected text and keep it somewhere.';
          navigator.clipboard?.writeText(area.value).then(() => { msg.textContent = 'Copied to the clipboard.'; }, () => {});
        }, { disabled: !game.started }),
        btn('Import pasted text', () => {
          let w;
          try { w = JSON.parse(area.value); } catch { msg.textContent = 'That text is not a complete save.'; return; }
          load(w);
        })), msg);
  }

  function preferences() {
    const check = (key, label, after) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings[key],
      onchange: e => { settings[key] = e.target.checked; saveSettings(); after?.(); } }), label);
    sheet('Settings',
      h('label', { class: 'field' }, 'Volume', h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: settings.volume,
        oninput: e => { settings.volume = +e.target.value; saveSettings(); applySettings(); } })),
      check('srClicks', 'Source-range count-rate clicks', applySettings),
      check('autoSlow', 'Drop to 1× when something serious happens'),
      h('label', { class: 'field' }, 'Graphics quality', h('select', { onchange: e => { settings.quality = e.target.value; saveSettings(); applySettings(); viewShift(); } },
        ['low', 'medium', 'high'].map(q => h('option', { value: q, selected: settings.quality === q }, q[0].toUpperCase() + q.slice(1))))),
      h('p', { class: 'note' }, 'Units are SI: pressure in MPa absolute (containment in kPa gauge), temperature in °C, flow in kg/s, electrical output in MW.'));
  }

  // --------------------------------------------------------------- props ---
  function phone() {
    const mw = Math.max(0, Math.round(sim.tags['gen.mw'] || 0)), g = sim.s?.grid, want = g?.next?.mw ?? g?.target ?? 600;
    const ask = !g?.on ? `We have nothing from you yet. When you are ready to synchronize, we would like ${want} MW.`
      : `I show you at ${mw} MW against a schedule of ${Math.round(g.ref)}. ${g.ev ? g.ev.msg + '. ' : ''}${g.next ? `Go to ${want} MW from ${clockAt(g.next.at)}.` : `We want ${want} MW, no faster than 5 MW a minute.`}`;
    sheet('Plant phone', h('p', { class: 'who' }, 'Grid load dispatcher'), h('p', { class: 'speech' }, `“Unit 1, this is dispatch. ${ask}”`));
  }
  room.onProp = id => { tip.style.display = 'none'; if (id === 'phone') phone(); else if (id === 'binder') openDrawer('proc'); };

  // ---------------------------------------------------------------- keys ---
  // capture phase, so this runs before the room's own key handling
  window.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]')) { e.stopPropagation(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || !game.started) return;
    const t = e.target, typing = t.matches?.('textarea, select, input:not([type=checkbox])');
    if (e.code === 'Escape') {
      if (!panelList.hidden) { togglePanels(false); panelBtn.focus(); }
      else if (open) closeDrawer();
      else if (card) closeCard();
      else if (room.camera.position.distanceTo(room.seat.pos) > 0.05 || Math.abs(room.fov - room.seat.fov) > 1) return; // back to the seat first
      else menu();
      e.stopPropagation(); e.preventDefault();
      return;
    }
    if (typing) return;
    if (e.code === 'Space') {
      // a keyboard user on a button or checkbox expects space to work it
      if (t.matches?.('button:focus-visible, input:focus-visible, summary:focus-visible')) { e.stopPropagation(); return; }
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) togglePause();
    } else if (e.code === 'KeyM') { if (!e.repeat) toggleDrawer('care');
    } else if (e.code === 'KeyG') { if (!e.repeat) toggleDrawer('grid');
    } else if (e.code === 'KeyP' || e.code === 'KeyB') { if (!e.repeat) toggleDrawer('proc'); }
    else if (e.code === 'KeyF') { if (!e.repeat) toggleDrawer('fault'); }
  }, true);
  // space on a mouse-focused button must not also click it on release
  window.addEventListener('keyup', e => { if (e.code === 'Space' && game.started && !e.target.matches?.(':focus-visible, textarea')) e.preventDefault(); }, true);
  document.getElementById('view').addEventListener('pointerdown', () => togglePanels(false));

  // --------------------------------------------------------------- update ---
  function tick() {
    if (!game.started) return;
    if (open === 'grid') renderGrid();
    if (open === 'care') renderCare();
    watchLog();
    checkProc();
    applyHighlight();
    setText(timeEl, clock(sim.time));
    const speed = sim.speed || 1;
    const slow = !game.paused && speed > 1 && game.actual < 0.85 * speed;
    setText(rateEl, game.paused ? 'Paused' : slow ? `running at ${game.actual < 10 ? game.actual.toFixed(1) : Math.round(game.actual)}×` : 'Running');
    rateEl.classList.toggle('warn', game.paused || slow);
    setText(pauseBtn, game.paused ? 'Run' : 'Pause');
    pauseBtn.setAttribute('aria-pressed', String(game.paused));
    speedBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(SPEEDS[i] === speed)));
    for (const r of readouts) {
      const v = sim.tags[r.tag];
      setText(r.v, Number.isFinite(v) ? v.toFixed(r.dec) : '—');
    }
    let fresh = 0, standing = 0, cleared = 0;
    for (const id in sim.alarms) { const a = sim.alarms[id]; if (a === 1) fresh++; else if (a === 2) standing++; else if (a === 3) cleared++; }
    setText(alarmBtn, fresh ? `${fresh} new alarm${fresh > 1 ? 's' : ''}` : standing ? `${standing} alarm${standing > 1 ? 's' : ''} in` : 'No alarms');
    alarmBtn.classList.toggle('new', fresh > 0);
    alarmBtn.classList.toggle('on', !fresh && standing > 0);
    silenceBtn.hidden = !fresh;
    resetBtn.hidden = !cleared;
    document.documentElement.style.setProperty('--bar', bar.offsetHeight + 'px');
  }

  document.body.append(bar, ticker, panelList, drawer, cards, toast, tip);
  applySettings();

  return {
    menu, tick, notice, report, crash, faultsChanged,
    ticks: () => ticks,
    setTicks(t) { ticks = t; store.set('ticks', ticks); render(); },
    begin() { bar.hidden = false; tick(); room.goSeat(); },
    reset() { closeCard(); logSeen = sim.log[sim.log.length - 1] || null; shown = undefined; showing = null; lit = null; room.highlight(null); render(); },
    frame(now) {
      // slow look about the room behind the start menu
      if (menuEl && !game.started && !reduced.matches) {
        room.glide = null;
        room.yaw = 0.22 * Math.sin((now - driftFrom) * 0.11);
        room.pitch = room.seat.pitch + 0.025 * Math.sin((now - driftFrom) * 0.07);
      }
    },
  };
}
