// HTML interface: resources, selection details, command buttons, minimap.

import { UNITS, BUILDINGS, RESOURCES, TECHS, AGES, BUILD_MENU, BUILD_KEY, BUILD_LIST, TRAIN_KEYS, TECH_KEYS, MAX_QUEUE, canAfford, costText, defOf, smithBonus, currentType, unitCost, ageRequirement, marketCommission } from '../shared/defs.js';

const $ = (id) => document.getElementById(id);
const RES_KEYS = ['food', 'wood', 'gold', 'stone'];

// What is missing to pay for a cost, e.g. "Need 40 more food and 15 more gold"; null if affordable.
export function lacking(res, cost) {
  const short = Object.entries(cost || {}).filter(([r, n]) => (res[r] || 0) < n).map(([r, n]) => `${Math.ceil(n - (res[r] || 0))} more ${r}`);
  return short.length ? 'Need ' + short.join(' and ') : null;
}

// A rendered picture for a unit (icons/units), a unit-line upgrade (icons/up) or a building
// (icons), falling back to the emoji if the file is missing.
const PICS = { unit: './icons/units/', up: './icons/up/', building: './icons/', tech: './icons/tech/' };
const EXT = { tech: 'svg' };
// a research's picture: the unit portrait for a line upgrade, else its drawn icon
const techPic = (t, emoji) => picture(TECHS[t]?.upgrade ? 'up' : 'tech', t, emoji);
function picture(kind, name, emoji) {
  if (!PICS[kind]) return emoji || '';
  return `<img class="pic" src="${PICS[kind]}${name}.${EXT[kind] || 'png'}" alt="${emoji || ''}" draggable="false" onerror="this.replaceWith(this.alt)">`;
}

const STANCE_BTNS = [
  ['agg', '🗡️', 'Q', 'Aggressive', 'Attack any enemy in sight and chase it a long way (up to 14 tiles) before coming back.'],
  ['def', '🛡️', 'W', 'Defensive', 'Attack enemies that come near, but chase no more than 6 tiles and return to the post.'],
  ['stand', '⚓', 'E', 'Stand ground', 'Never move on its own: fight only what comes within reach. Archers hold their spot instead of stepping back.'],
  ['none', '🕊️', 'R', 'No attack', 'Never start a fight or strike back, even when attacked. Direct orders still work.'],
];

export class HUD {
  constructor(game) {
    this.g = game;
    this.world = game.world;
    this.sig = '';
    this.infoSig = '';
    this.buttons = [];
    this.lastDom = 0;
    this.notices = [];
    $('hud').classList.remove('hidden');
    this.mm = $('minimap');
    this.mctx = this.mm.getContext('2d');
    this.buildMinimapBase();
    this.tooltip = $('tooltip');
    $('commands').addEventListener('mouseleave', () => this.hideTip());
  }

  // ---------- notifications ----------
  // how many finished buildings of a type you own (for the age requirements)
  finishedOwn(type) {
    const w = this.g.world;
    let n = 0;
    for (const e of w.ents.values()) if (e.kind === 'building' && e.o === w.you && e.t === type && e.b >= 100) n++;
    return n;
  }

  notify(text, kind = '') {
    const el = document.createElement('div');
    el.className = 'notice ' + kind;
    el.textContent = text;
    $('notices').appendChild(el);
    setTimeout(() => el.classList.add('fade'), 3200);
    setTimeout(() => el.remove(), 4000);
    while ($('notices').children.length > 4) $('notices').firstChild.remove();
  }

  // ---------- per-frame ----------
  update(now) {
    if (now - this.lastDom > 100) {
      this.lastDom = now;
      this.updateTop();
      this.updateInfo();
      this.updateCommands();
      this.updateScores();
    }
    if (now - (this.lastMM || 0) > 200) { this.lastMM = now; this.drawMinimap(); }
  }

  updateTop() {
    const me = this.world.me();
    RES_KEYS.forEach((k, i) => { $('r-' + k).textContent = me.res[i]; });
    const popEl = $('r-pop');
    popEl.textContent = `${me.pop}/${me.cap}`;
    popEl.parentElement.classList.toggle('warn', me.pop >= me.cap && me.cap < 200);
    $('age').textContent = AGES[me.age];
    this.updateAgeProgress(me);
    const secs = Math.floor(this.world.tick / 20);
    $('clock').textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  }

  // A bar in the middle of the top bar while one of your Town Centers advances the age.
  updateAgeProgress(me) {
    const el = $('ageprog');
    const tech = (me.researching || []).find((t) => TECHS[t]?.advance);
    let tc = null, idx = -1;
    if (tech) {
      for (const e of this.world.ents.values()) {
        if (e.kind !== 'building' || e.o !== this.world.you || !e.q) continue;
        const i = e.q.indexOf(tech);
        if (i >= 0) { tc = e; idx = i; break; }
      }
    }
    if (!tc) { el.classList.add('hidden'); return; }
    const td = TECHS[tech], name = AGES[td.advance];
    const pct = idx === 0 ? Math.max(0, Math.min(100, tc.p || 0)) : 0;
    const left = Math.ceil(td.time * (1 - pct / 100));
    el.classList.remove('hidden');
    el.classList.toggle('waiting', idx > 0);
    el.title = 'Click to show the Town Center';
    el.onclick = () => { this.g.select([tc.id]); this.g.centerOnSelection(); };
    el.querySelector('.fill').style.width = pct + '%';
    el.querySelector('span').textContent = idx > 0
      ? `${name}: waiting in the Town Center queue`
      : `Advancing to the ${name} · ${pct}% · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  }

  selection() { return this.g.selectedEnts(); }

  // ---------- the score, above the minimap ----------
  // Every player's live score (best first, yours marked), and a button to show the whole map:
  // in games against the computer only, since online it would show the opponent's army.
  updateScores() {
    const w = this.world, el = $('scores');
    const local = !!this.g.local;
    if (!this.scoreRows) {
      // built once: the rows below are redrawn as the scores change, the button is left alone
      el.innerHTML = `<div class="sc-head"><span>Score</span><button id="reveal" ${local ? '' : 'disabled'}></button></div><div class="sc-rows"></div>`;
      this.scoreRows = el.querySelector('.sc-rows');
      const btn = $('reveal');
      btn.onclick = () => this.toggleReveal();
    }
    const btn = $('reveal');
    const label = w.revealAll ? '🙈 Hide map' : '👁 Reveal map';
    if (btn.textContent !== label) {
      btn.textContent = label;
      btn.classList.toggle('on', w.revealAll);
      btn.title = local ? (w.revealAll ? 'Back to your own view of the map (V)' : 'Show the whole map: every unit and building (V)') : 'Only in games against the computer';
    }
    const rows = w.players.map((p, i) => ({ p, i })).sort((a, b) => (b.p.score || 0) - (a.p.score || 0));
    const sig = JSON.stringify(rows.map(({ p, i }) => [i, p.score, p.alive]));
    if (sig === this.scoreSig) return;
    this.scoreSig = sig;
    this.scoreRows.innerHTML = rows.map(({ p, i }) => `<div class="sc-row${i === w.you ? ' you' : ''}${p.alive === false ? ' out' : ''}">
        <i style="background:${p.color}"></i><span class="nm">${escapeHtml(p.name)}${i === w.you ? ' (you)' : ''}</span><b>${p.score || 0}</b></div>`).join('');
  }

  toggleReveal() {
    if (!this.g.local) { this.notify('The whole map can only be shown in games against the computer', 'warn'); return; }
    this.world.setReveal(!this.world.revealAll);
    this.updateScores();
  }

  // ---------- info panel ----------
  updateInfo() {
    const sel = this.selection();
    const el = $('info');
    if (!sel.length) {
      const sig = 'none';
      if (this.infoSig !== sig) {
        this.infoSig = sig;
        el.innerHTML = `<div class="hint">Left-click to select. Drag to box-select.<br>Right-click to move, gather, build or attack.<br><span class="dim">H town center · . idle villager · , idle army · F1 all hotkeys</span></div>`;
      }
      return;
    }
    if (sel.length === 1) {
      const e = sel[0];
      const def = defOf(e.t);
      const owner = e.o >= 0 ? this.world.players[e.o] : null;
      let stats = '';
      let extra = '';
      if (e.kind === 'unit') {
        // the same upgrade rules as the simulation (Sim.attackOf, rangeOf, armorBonus)
        const has = (t) => this.hasTech(e.o, t), cls = def.cls;
        const arch = cls.includes('archer') ? ['fletching', 'bodkin_arrow', 'bracer'].filter(has).length : 0;
        const sb = smithBonus(cls, has);
        const atk = def.atk + sb.atk + arch +
          ((def.splash || def.pierce) && has('chemistry') ? 1 : 0) + 8 * (e.g || 0);

        stats = `${def.atk ? `<span title="Attack">⚔ ${atk}</span>` : ''}<span title="Melee / pierce armor">🛡 ${def.armor[0] + sb.melee}/${def.armor[1] + sb.pierce + (def.line === 'militia' && has('gambesons') ? 1 : 0)}</span>${def.ranged || def.monk ? `<span title="Range">🎯 ${def.range + arch}</span>` : ''}<span title="Speed">👣 ${+(def.speed * (1 + 0.08 * (e.g || 0))).toFixed(2)}</span>`;
        if ((e.t === 'villager' || def.naval) && e.n > 0) extra = `<div class="carry">Carrying ${e.n} ${e.c}</div>`;
        if (def.monk) extra = e.fa ? `<div class="carry" title="A monk must rest after converting">🙏 Resting: ${e.fa}%</div>` : `<div class="carry">🙏 Ready to convert</div>`;
        if (def.holds) extra += `<div class="carry" title="Infantry riding inside: each adds speed and attack. Alt or right-click the ram with infantry to load them.">🛖 Inside: ${e.g || 0} / ${def.holds}</div>`;
        if (e.ex) extra += `<div class="carry">🧭 Exploring</div>`;
        else if (e.q && e.o === this.world.you) extra += `<div class="carry">🚩 ${e.q.length} flags to go</div>`;
        if (def.animal) {
          stats = def.atk ? `<span title="Attack">⚔ ${def.atk}</span>` : '';
          extra = `<div class="carry">🍖 ${def.food} food</div><div class="dim small">${def.desc}</div>`;
        }
      } else if (e.kind === 'building') {
        if (e.b < 100) extra = `<div class="prog"><div style="width:${e.b}%"></div><span>Building ${e.b}%</span></div>`;
        else if (e.q && e.q.length) {
          const has = (x) => this.world.players[e.o]?.techs?.includes(x);
          const items = e.q.map((t, i) => `<div class="qitem" data-idx="${i}" title="Click to cancel">${UNITS[t] ? picture('unit', currentType(t, has), UNITS[currentType(t, has)].icon) : techPic(t, TECHS[t]?.icon)}${i === 0 ? `<i style="height:${e.p}%"></i>` : ''}</div>`).join('');
          // what is being made now, as a labelled bar: the research or unit, its icon and how far along
          const cur = e.q[0], isTech = !UNITS[cur];
          const curName = isTech ? TECHS[cur]?.name : UNITS[currentType(cur, has)].name;
          const curPic = isTech ? techPic(cur, TECHS[cur]?.icon) : picture('unit', currentType(cur, has), UNITS[currentType(cur, has)].icon);
          const work = `<div class="working"><span class="wpic">${curPic}</span><div class="prog"><div style="width:${e.p}%"></div><span>${isTech ? 'Researching' : 'Training'} ${curName} · ${Math.floor(e.p)}%</span></div></div>`;
          extra = `${work}<div class="queue">${items}</div>${e.hs ? '<div class="warn-text">Need more houses!</div>' : ''}`;
        }
        if (BUILDINGS[e.t].farm && e.b >= 100) {
          extra += e.dd
            ? `<div class="warn-text">Exhausted. Right-click it with villagers, or press Reseed (${BUILDINGS.farm.cost.wood} wood).</div>`
            : `<div class="carry">Food left: ${e.f}</div>`;
        }
        if (BUILDINGS[e.t].farmQueue && e.b >= 100 && e.o === this.world.you) {
          // the queued reseeds as farm icons, as in AoE2; a click takes one off and refunds it
          const n = this.world.players[e.o]?.farmQueue || 0, shown = Math.min(n, 24);
          extra += `<div class="carry">Farms queued: ${n}</div>`;
          if (n) extra += `<div class="queue">${Array.from({ length: shown }, () => `<div class="qitem farmq" title="Click to unqueue (refund ${BUILDINGS.farm.cost.wood} wood)">🌱</div>`).join('')}${n > shown ? `<div class="qmore">+${n - shown}</div>` : ''}</div>`;
        }
        const pr = this.world.players[e.o]?.prices;
        if (BUILDINGS[e.t].market && e.b >= 100 && e.o === this.world.you && pr) {
          extra += `<div class="carry">Buy 100: 🍖 ${Math.round(pr[0] * 1.3)} · 🪵 ${Math.round(pr[1] * 1.3)} · 🪨 ${Math.round(pr[2] * 1.3)} gold</div>`;
          extra += `<div class="carry">Sell 100: 🍖 ${Math.round(pr[0] * 0.7)} · 🪵 ${Math.round(pr[1] * 0.7)} · 🪨 ${Math.round(pr[2] * 0.7)} gold</div>`;
        }
        if (BUILDINGS[e.t].attack) stats = `<span title="Attack">🏹 ${BUILDINGS[e.t].attack.atk}</span>${e.b >= 100 && BUILDINGS[e.t].garrison ? `<span title="Arrows per volley, plus one per unit inside">➶ ${(BUILDINGS[e.t].attack.arrows || 1) + (e.g || 0)}</span>` : ''}`;
        if (BUILDINGS[e.t].garrison && e.b >= 100) extra += `<div class="carry" title="Units sheltering inside">🛖 Inside: ${e.g || 0} / ${BUILDINGS[e.t].garrison}</div>`;
        if (BUILDINGS[e.t].pop) stats += `<span title="Population">🏠 +${BUILDINGS[e.t].pop}</span>`;
      } else {
        extra = `<div class="carry">${RESOURCES[e.t].res}: ${e.m}</div>`;
      }
      const mhp = e.kind !== 'resource' ? this.world.maxHp(e) : 1;
      const hp = e.kind !== 'resource' ? `<div class="hpbar"><div style="width:${Math.max(0, (e.h / (mhp || 1)) * 100)}%"></div><span>${e.h} / ${mhp}</span></div>` : '';
      const sig = JSON.stringify([e.id, e.h, e.n, e.b, e.q, e.p, e.hs, e.f, e.dd, e.m, e.g, e.fa, BUILDINGS[e.t]?.farmQueue && this.world.players[e.o]?.farmQueue, BUILDINGS[e.t]?.market && this.world.players[e.o]?.prices]);
      if (sig === this.infoSig) return;
      this.infoSig = sig;
      el.innerHTML = `<div class="single">
        <div class="portrait" style="border-color:${owner ? owner.color : '#aa9'}">${picture(e.kind === 'unit' ? 'unit' : e.kind === 'building' ? 'building' : '', e.t, def.icon)}</div>
        <div class="details">
          <div class="name">${def.name}${owner ? ` <span class="owner" style="color:${owner.color}">${escapeHtml(owner.name)}</span>` : ''}</div>
          ${hp}<div class="stats">${stats}</div>${extra}
        </div></div>`;
      el.querySelectorAll('.qitem:not(.farmq)').forEach((q) => q.addEventListener('click', () => this.g.send({ c: 'cancel', id: e.id, idx: +q.dataset.idx })));
      el.querySelectorAll('.qitem.farmq').forEach((q) => q.addEventListener('click', () => this.g.send({ c: 'farmq', id: e.id, n: -1 })));
      return;
    }
    const sig = 'multi' + sel.map((e) => e.id + ':' + e.h).join(',');
    if (sig === this.infoSig) return;
    this.infoSig = sig;
    const nU = sel.filter((e) => e.kind === 'unit').length, nB = sel.length - nU;
    el.innerHTML = `<div class="name multi-title">${nU ? `${nU} unit${nU > 1 ? 's' : ''}` : ''}${nU && nB ? ' · ' : ''}${nB ? `${nB} building${nB > 1 ? 's' : ''}` : ''}</div><div class="multi">${sel.slice(0, 40).map((e) => {
      const def = defOf(e.t);
      const f = e.h / this.world.maxHp(e);
      return `<div class="mini" data-id="${e.id}" title="${def.name}">${picture(e.kind === 'unit' ? 'unit' : '', e.t, def.icon)}<i style="width:${f * 100}%;background:${f > 0.5 ? '#6c6' : f > 0.25 ? '#dc4' : '#d44'}"></i></div>`;
    }).join('')}</div>`;
    el.querySelectorAll('.mini').forEach((m) => m.addEventListener('click', (ev) => {
      const id = +m.dataset.id;
      if (ev.shiftKey) this.g.select(this.g.selection.filter((x) => x !== id));
      else this.g.select([id]);
    }));
  }

  hasTech(owner, t) { return owner >= 0 && this.world.players[owner].techs.includes(t); }

  // ---------- command buttons ----------
  commandsFor(sel) {
    const me = this.world.me();
    const res = { food: me.res[0], wood: me.res[1], gold: me.res[2], stone: me.res[3] };
    const own = sel.filter((e) => e.o === this.world.you);
    const btns = [];
    if (!own.length) return btns;
    const units = own.filter((e) => e.kind === 'unit');
    if (units.length) {
      if (units.every((u) => UNITS[u.t].animal)) {
        btns.push({ icon: '✋', key: 'S', label: 'Stop', tip: 'Stop', run: () => this.g.send({ c: 'stop', ids: units.map((u) => u.id) }) });
        btns.push({ icon: '🔪', key: 'Delete', label: 'Slaughter', tip: 'Slaughter (leaves the meat to gather)', run: () => this.g.send({ c: 'delete', ids: units.map((u) => u.id) }), slot: 14 });
        return btns;
      }
      if (units.some((u) => u.t === 'villager')) {
        if (this.page) {
          const list = BUILD_LIST.map((x, i) => [...x, i]);
          for (const [type, key, slot] of list) {
            const d = BUILDINGS[type];
            const locked = me.age < (d.age || 0);
            btns.push({
              icon: d.icon, img: `./icons/${type}.png`, key, label: d.name, cost: d.cost, locked, disabled: locked || !canAfford(res, d.cost), why: lacking(res, d.cost),
              tip: `${d.name}${locked ? ` (requires ${AGES[d.age]})` : ''}`, desc: d.desc,
              run: () => { this.page = null; this.g.input.startPlacing(type); }, slot,
              grp: BUILD_MENU.eco.some(([t]) => t === type) ? 'Economy' : 'Military',
            });
          }
          btns.push({ icon: '↩', key: 'Escape', label: 'Back', tip: 'Back', corner: true, run: () => { this.page = null; }, slot: 20 }); // no room on the grid: Esc only
          return btns;
        }
        const bdesc = (pg) => BUILD_MENU[pg].map(([t, k]) => `${k} ${BUILDINGS[t].name.toLowerCase()}`).join(' · ');
        btns.push({ icon: '🔨', key: BUILD_KEY, label: 'Build', tip: 'Build', desc: `Economic: ${bdesc('eco')}. Military: ${bdesc('mil')}.`, run: () => { this.page = 'build'; } });
        btns.push({ icon: '✋', key: 'S', label: 'Stop', run: () => this.g.send({ c: 'stop', ids: units.map((u) => u.id) }), tip: 'Stop', slot: 13 });
      } else if (units.every((u) => !UNITS[u.t].atk)) {
        btns.push({ icon: '✋', key: 'S', label: 'Stop', tip: 'Stop', run: () => this.g.send({ c: 'stop', ids: units.map((u) => u.id) }) });
      } else {
        btns.push({ icon: '🧭', key: 'X', label: 'Explore', tip: 'Auto-explore', desc: 'Keep riding to unexplored land until the whole map is known, then come home. Best with a Scout.', run: () => { this.g.send({ c: 'explore', ids: units.map((u) => u.id) }); this.g.sound('ack'); } });
        btns.push({ icon: '⚔️', key: 'A', label: 'Attack-move', tip: 'Attack-move', desc: 'Move and fight anything on the way. Then click the ground.', run: () => this.g.input.startAttackMove() });
        btns.push({ icon: '✋', key: 'S', label: 'Stop', tip: 'Stop', run: () => this.g.send({ c: 'stop', ids: units.map((u) => u.id) }) });
        // stances: highlighted when every selected soldier holds it
        const fighters = units.filter((u) => UNITS[u.t].atk && u.t !== 'villager');
        if (fighters.length) {
          STANCE_BTNS.forEach(([s, icon, key, label, desc], i) => {
            const on = fighters.every((u) => (u.st || 'agg') === s);
            btns.push({ grp: 'Stance', icon, key, label, tip: `${label} stance${on ? ' (current)' : ''}`, desc, active: on, slot: 5 + i,
              run: () => { this.g.send({ c: 'stance', ids: fighters.map((u) => u.id), s }); this.g.sound('ack'); } });
          });
        }
      }
      const rams = units.filter((u) => u.g > 0);
      if (rams.length) btns.push({ icon: '🚪', key: 'U', label: 'Unload', tip: 'Unload the ram', desc: 'Let the infantry riding inside climb out.', run: () => rams.forEach((r) => this.g.send({ c: 'ungarrison', id: r.id })), slot: 11 });
      btns.push({ icon: '🗑️', key: 'Delete', label: 'Delete', tip: 'Delete selected units', run: () => this.g.send({ c: 'delete', ids: units.map((u) => u.id) }), slot: 14 });
      return btns;
    }
    const b = own[0];
    const d = BUILDINGS[b.t];
    if (b.b < 100) {
      btns.push({ icon: '✖', key: 'Escape', label: 'Cancel', tip: 'Cancel construction (full refund)', run: () => this.g.send({ c: 'cancel', id: b.id }), slot: 14 });
      return btns;
    }
    let ki = 0;
    const has = (tech) => me.techs.includes(tech);
    for (const t of d.trains || []) {
      // a line trains its latest upgrade
      const u = UNITS[currentType(t, has)], ucost = unitCost(currentType(t, has), has);
      const qfull = (b.q || []).length >= MAX_QUEUE;
      const uLocked = me.age < (UNITS[t].age || 0);
      btns.push({ grp: 'Train', icon: u.icon, img: `./icons/units/${currentType(t, has)}.png`, key: TRAIN_KEYS[ki++], label: u.name, cost: ucost, locked: uLocked, disabled: qfull || uLocked || !canAfford(res, ucost), why: qfull ? `The queue is full (${MAX_QUEUE} at a time)` : lacking(res, ucost), tip: `Train ${u.name}${uLocked ? ` (requires ${AGES[u.age]})` : ''}`, desc: u.desc + ' Shift-click (or Shift + key) to queue 5.', run: (ev) => this.g.send({ c: 'train', id: b.id, type: t, n: ev?.shiftKey ? 5 : 1 }), count: (b.q || []).filter((q) => q === t).length });
    }
    let ri = 0;
    for (const t of d.research || []) {
      const td = TECHS[t];
      if (me.techs.includes(t)) continue;
      // only the next age is offered at the Town Center
      if (td.advance && td.advance !== me.age + 1) continue;
      // a unit upgrade shows once the one before it is done
      if (td.req && !me.techs.includes(td.req)) continue;
      // research from a later age stays hidden until you reach it
      if (me.age < (td.age || 0)) continue;
      const busy = me.researching.includes(t);
      // an age needs two finished buildings of the current age (or a Castle for the Imperial Age)
      const need = td.advance ? ageRequirement(td.advance, (bt) => this.finishedOwn(bt)) : null;
      const blocked = need && !need.ok;
      const needWhy = blocked ? `Needs 2 finished ${AGES[me.age]} buildings (${need.list.map((bt) => BUILDINGS[bt].name).join(', ')}${td.advance === 3 ? ', or one Castle' : ''}): you have ${need.have}` : '';
      btns.push({ grp: td.advance ? 'Advance' : td.upgrade ? 'Upgrade' : 'Research', prog: busy && (b.q || [])[0] === t ? Math.floor(b.p || 0) : busy ? 0 : null,
        icon: td.icon, img: td.upgrade ? `./icons/up/${t}.png` : `./icons/tech/${t}.svg`, upgrade: !!td.upgrade, key: TECH_KEYS[t], label: td.name, cost: td.cost, disabled: busy || blocked || !canAfford(res, td.cost), why: busy ? `${td.name} is already being researched` : blocked ? needWhy : lacking(res, td.cost), tip: td.name + (busy ? ' (researching)' : ''), desc: td.desc, run: () => this.g.send({ c: 'research', id: b.id, tech: t }), slot: 5 + ri++ });
    }
    if (d.farmQueue) {
      // AoE2 farm queue: each reseed is paid now; an exhausted farm is replanted by its farmer
      const fc = BUILDINGS.farm.cost, n = me.farmQueue || 0;
      btns.push({ grp: 'Farms', icon: '🌱', key: 'F', label: 'Queue farm reseed', cost: fc, count: n, disabled: !canAfford(res, fc), why: lacking(res, fc),
        tip: 'Queue farm reseed', desc: `Pays ${costText(fc)} now; queue as many as your wood allows. Whichever farm runs out next is replanted automatically by its farmer. Shift-click (or Shift + F) to queue 5. Click a queued farm in the Mill's panel to take it off.`,
        run: (ev) => this.g.send({ c: 'farmq', id: b.id, n: ev?.shiftKey ? 5 : 1 }), slot: 10 });
      if (n > 0) btns.push({ grp: 'Farms', icon: '↩️', key: 'X', label: 'Unqueue farm reseed', tip: 'Unqueue farm reseed', desc: 'Takes one reseed off the queue and refunds its wood.', run: () => this.g.send({ c: 'farmq', id: b.id, n: -1 }), slot: 11 });
    }
    if (d.farm && b.dd) {
      const fc = BUILDINGS.farm.cost;
      btns.push({ grp: 'Farms', icon: '🌱', key: 'R', label: 'Reseed farm', cost: fc, disabled: !canAfford(res, fc), why: lacking(res, fc), tip: 'Reseed farm', desc: 'Replants this exhausted farm; the nearest idle villager comes to build it. You can also right-click it with villagers.', run: () => this.g.send({ c: 'reseed', id: b.id }), slot: 5 });
    }
    if (d.market && me.prices) {
      // AoE2 market: buy on the top row, sell below; prices move with every trade
      const RES = [['food', '🍖', 0, 'F'], ['wood', '🪵', 1, 'W'], ['stone', '🪨', 3, 'S']];
      RES.forEach(([r, icon, ri, key], i) => {
        const price = me.prices[i];
        const fee = marketCommission((t) => me.techs.includes(t));
        const buy = Math.round(price * (1 + fee)), sell = Math.round(price * (1 - fee));
        btns.push({ grp: 'Buy 100', icon, key, label: r[0].toUpperCase() + r.slice(1), cost: { gold: buy }, disabled: res.gold < buy, why: lacking(res, { gold: buy }), tip: `Buy 100 ${r} for ${buy} gold`, desc: 'Each purchase raises the price.', run: () => this.g.send({ c: 'trade', id: b.id, res: r, buy: true }), slot: 5 + i });
        btns.push({ grp: 'Sell 100', icon, key: 'Shift+' + key, label: r[0].toUpperCase() + r.slice(1), disabled: me.res[ri] < 100, why: `You need 100 ${r} to sell`, tip: `Sell 100 ${r} for ${sell} gold`, desc: 'Shift + key. Each sale lowers the price.', run: () => this.g.send({ c: 'trade', id: b.id, res: r, buy: false }), slot: 10 + i, sell: true });
      });
    }
    if (b.t === 'town_center') {
      btns.push(me.bell
        ? { icon: '🔕', key: 'B', label: 'All Clear', tip: 'All Clear', desc: 'Villagers leave shelter and go back to what they were doing.', run: () => this.g.send({ c: 'bell' }), slot: 10 }
        : { icon: '🔔', key: 'B', label: 'Town Bell', tip: 'Ring Town Bell', desc: 'All your villagers run into the nearest Town Center or Watch Tower. Each one inside adds an arrow. Press again for the all clear.', run: () => this.g.send({ c: 'bell' }), slot: 10 });
    }
    if (d.garrison && b.g > 0) {
      btns.push({ icon: '🚪', key: 'U', label: 'Ungarrison', tip: 'Ungarrison', desc: 'Send everyone inside back out.', run: () => this.g.send({ c: 'ungarrison', id: b.id }), slot: 11 });
    }
    btns.push({ icon: '🗑️', key: 'Delete', label: 'Delete', tip: 'Delete building', run: () => { if (this.g.confirmTwice('delete' + b.id, `Press again to delete the ${d.name}`)) this.g.send({ c: 'delete', ids: [b.id] }); }, slot: 14 });
    return btns;
  }

  updateCommands() {
    const sel = this.selection();
    const btns = this.commandsFor(sel);
    const me = this.world.me();
    const res = me ? { food: me.res[0], wood: me.res[1], gold: me.res[2], stone: me.res[3] } : {};
    for (const b of btns) b.short = b.cost ? Object.keys(b.cost).filter((k) => (res[k] ?? 0) < b.cost[k]) : [];
    const el = $('commands');
    const W = el.clientWidth - 32;
    const sig = btns.map((b) => [b.icon, b.key, b.label, b.disabled, b.locked, b.count, b.active, b.prog, b.short.join()].join('|')).join(';') + this.g.input.mode?.type + this.page + '|' + W;
    this.buttons = btns;
    if (sig === this.sig) return;
    this.sig = sig;
    // the buttons in labelled columns, one per group (Train, Research, Orders...), long groups split
    const groups = [];
    for (const b of btns) {
      if (b.corner) continue; // drawn in the corner, not in a column
      const name = b.grp || 'Orders';
      let g = groups.find((x) => x.name === name);
      if (!g) groups.push((g = { name, items: [] }));
      g.items.push(b);
    }
    // columns of segments (a heading and its buttons); small groups share a column, long ones split
    const layout = (rows) => {
      const cols = [];
      for (const g of groups) {
        for (let i = 0; i < g.items.length; i += rows) {
          const seg = { name: i ? '' : g.name, items: g.items.slice(i, i + rows) };
          const last = cols[cols.length - 1];
          const used = last ? last.reduce((n, sg) => n + sg.items.length, 0) + last.length - 1 : 0;
          if (last && !i && used + 1 + seg.items.length <= rows) last.push(seg);
          else cols.push([seg]);
        }
      }
      return cols;
    };
    let cols = layout(4), compact = false;
    if (cols.length * 150 > W) { cols = layout(5); compact = true; }
    el.classList.toggle('compact', compact);
    const ICON = { food: '🍖', wood: '🪵', gold: '🪙', stone: '🪨' };
    const keyText = (k) => (k === 'Delete' ? 'Del' : k === 'Escape' ? 'Esc' : k.replace('Shift+', '⇧'));
    const sub = (b) => {
      if (b.locked) { const m = /\(requires ([^)]+)\)/.exec(b.tip || ''); return m ? `<span class="short">Needs ${m[1]}</span>` : ''; }
      const parts = [];
      if (b.cost) parts.push(Object.entries(b.cost).map(([k, v]) => `<span class="${b.short.includes(k) ? 'short' : ''}">${ICON[k] || ''}${v}</span>`).join(' '));
      if (b.prog != null) return b.prog ? `Researching · ${b.prog}%` : 'Queued';
      else if (b.active) parts.push('current stance');
      else if (b.sell) parts.push(b.tip.replace(/^Sell 100 \w+ /, ''));
      return parts.join(' · ');
    };
    this.hideTip(); // its button is about to be replaced
    el.innerHTML = '';
    for (const segs of cols) {
      const col = document.createElement('div');
      col.className = 'col';
      for (const c of segs) {
      col.insertAdjacentHTML('beforeend', `<h4>${c.name || '&nbsp;'}</h4>`);
      for (const b of c.items) {
        const d = document.createElement('button');
        d.className = 'r' + (b.active ? ' on' : '') + (b.prog != null ? ' busy' : '') + (b.disabled ? ' disabled' : '') + (b.locked ? ' locked' : '');
        const s2 = sub(b);
        d.innerHTML = `<span class="pi">${b.img ? `<img src="${b.img}" alt="" draggable="false">` : b.icon}</span>` +
          `<span class="n"><span class="nm">${escapeHtml(b.grp === 'Advance' ? b.label.replace(/^Advance to (the )?/, '') : b.label)}</span>${s2 ? `<small>${s2}</small>` : ''}</span><span class="k">${keyText(b.key)}</span>` +
          (b.count ? `<span class="cnt">${b.count}</span>` : '') + (b.prog != null ? `<span class="bar" style="width:${b.prog}%"></span>` : '');
        const im = d.querySelector('.pi img'); // the rendered icon, or the emoji if it fails to load
        if (im) im.onerror = () => { im.parentNode.textContent = b.icon; };
        d.addEventListener('click', (ev) => this.press(b, ev));
        d.addEventListener('mouseenter', () => this.showTip(b, d));
        d.addEventListener('mouseleave', () => this.hideTip());
        col.appendChild(d);
      }
      }
      el.appendChild(col);
    }
    for (const b of btns.filter((x) => x.corner)) {
      const d = document.createElement('button');
      d.className = 'corner';
      d.innerHTML = `${b.icon} ${escapeHtml(b.label)} <span class="k">${keyText(b.key)}</span>`;
      d.addEventListener('click', (ev) => this.press(b, ev));
      el.appendChild(d);
    }
  }

  press(b, ev) {
    if (b.locked) { this.notify(b.tip, 'warn'); return; }
    if (b.disabled) { // say why: a full queue or a research under way is not a lack of resources
      if (b.why) { this.notify(b.why, 'warn'); this.g.sound?.('error'); }
      return;
    }
    this.g.sound?.('click');
    b.run(ev);
  }

  // returns true if a hotkey matched a button
  hotkey(key, ev) {
    const k = key.length === 1 ? key.toUpperCase() : key;
    this.buttons = this.commandsFor(this.selection());
    const b = (ev?.shiftKey && this.buttons.find((x) => x.key === 'Shift+' + k)) || this.buttons.find((x) => x.key === k);
    if (!b) return false;
    this.press(b, ev);
    return true;
  }

  showTip(b, el) {
    const r = el.getBoundingClientRect();
    const t = this.tooltip;
    t.innerHTML = `<b>${b.tip || b.label}</b> <span class="dim">[${b.key}]</span>${b.cost ? `<div class="cost">${costText(b.cost)}</div>` : ''}${b.desc ? `<div>${b.desc}</div>` : ''}`;
    t.style.display = 'block';
    t.style.left = Math.min(window.innerWidth - 270, r.left) + 'px';
    t.style.top = r.top - t.offsetHeight - 8 + 'px';
  }
  hideTip() { this.tooltip.style.display = 'none'; }

  // ---------- minimap ----------
  buildMinimapBase() {
    const S = this.world.size, map = this.world.map;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const x = c.getContext('2d');
    const img = x.createImageData(S, S);
    for (let tz = 0; tz < S; tz++) for (let tx = 0; tx < S; tx++) {
      const i = tz * S + tx;
      const h = map.heightAt(tx + 0.5, tz + 0.5);
      let col = map.tiles[i] ? [40, 92, 130] : map.ground === 'dry' ? [138 + h * 12, 124 + h * 10, 62] : [72 + h * 8, 118 + h * 10, 52];
      if (!map.tiles[i] && h < 0.45) col = [190, 175, 125];
      const o = this.mmIndex(tx, tz, S) * 4;
      img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    this.mmBase = c;
    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = this.fogCanvas.height = S;
    this.fogImg = this.fogCanvas.getContext('2d').createImageData(S, S);
  }

  // The minimap is drawn rotated to match the camera, so "up" is towards the enemy.
  mmFlip() { return this.g.s3d.cam.yaw < Math.PI; } // player 2 views from the other corner
  mmIndex(tx, tz, S) { return tz * S + tx; }
  mmAngle() { return this.mmFlip() ? Math.PI * 0.25 : -Math.PI * 0.75; }

  drawMinimap() {
    const ctx = this.mctx, W = this.mm.width, S = this.world.size, w = this.world;
    ctx.save();
    ctx.fillStyle = '#05070a';
    ctx.fillRect(0, 0, W, W);
    ctx.translate(W / 2, W / 2);
    ctx.rotate(this.mmAngle());
    const sc = W / S * Math.SQRT1_2;
    ctx.scale(sc, sc);
    ctx.translate(-S / 2, -S / 2);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.mmBase, 0, 0);
    // entities
    for (const e of w.ents.values()) {
      if (!w.isVisible(e)) continue;
      if (e.kind === 'resource') {
        ctx.fillStyle = e.t === 'tree' ? '#2b4f22' : e.t === 'gold' ? '#f2c440' : e.t === 'stone' ? '#c8c4bc' : e.t === 'carcass' ? '#b0402a' : '#c9476a';
        ctx.fillRect(e.tx, e.tz, 1, 1);
      } else if (e.kind === 'building') {
        ctx.fillStyle = w.players[e.o].color;
        ctx.fillRect(e.tx, e.tz, e.size, e.size);
      }
    }
    for (const e of w.ents.values()) {
      if (e.kind !== 'unit') continue;
      const p = w.isVisible(e) ? { x: e.rx, z: e.rz } : w.remembered(e);
      if (!p) continue;
      ctx.fillStyle = this.g.selection.includes(e.id) ? '#ffffff' : e.o >= 0 ? w.players[e.o].color : e.t === 'sheep' ? '#eee6d2' : '#8a5a34';
      ctx.fillRect(p.x - 0.8, p.z - 0.8, 1.6, 1.6);
    }
    // fog
    const d = this.fogImg.data, f = w.fog;
    for (let i = 0; i < f.length; i++) {
      d[i * 4] = 0; d[i * 4 + 1] = 0; d[i * 4 + 2] = 0;
      d[i * 4 + 3] = f[i] === 2 ? 0 : f[i] === 1 ? 110 : 255;
    }
    this.fogCanvas.getContext('2d').putImageData(this.fogImg, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.fogCanvas, 0, 0);
    // camera view
    const s3d = this.g.s3d;
    const ph = document.getElementById('bottom')?.offsetHeight || 170;
    const corners = [[0, 0], [window.innerWidth, 0], [window.innerWidth, window.innerHeight - ph], [0, window.innerHeight - ph]]
      .map(([x, y]) => s3d.screenToGround(x, y) || null);
    if (corners.every(Boolean)) {
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      corners.forEach((c, i) => (i ? ctx.lineTo(c.x, c.z) : ctx.moveTo(c.x, c.z)));
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  // minimap pixel -> world (inverse of the canvas transform used above)
  minimapToWorld(px, py) {
    const W = this.mm.width, S = this.world.size;
    const a = this.mmAngle();
    const sc = W / S * Math.SQRT1_2;
    let x = px - W / 2, y = py - W / 2;
    const c = Math.cos(-a), s = Math.sin(-a);
    const rx = x * c - y * s, ry = x * s + y * c;
    return [rx / sc + S / 2, ry / sc + S / 2];
  }

  showGameOver(won, players) {
    const el = $('gameover');
    el.innerHTML = `<div class="panel">
      <h1>${won ? 'Victory!' : 'Defeat'}</h1>
      <p>${won ? 'Your realm stands triumphant.' : 'Your realm has fallen.'}</p>
      ${players.filter((p) => p.yielded).map((p) => `<p class="yielded"><span style="color:${p.color}">${escapeHtml(p.name)}</span> resigned${p.yielded.say ? `: “${escapeHtml(p.yielded.say)}”` : '.'}</p>`).join('')}
      <table><tr><th>Player</th><th>Score</th><th>Gathered</th><th>Trained</th><th>Kills</th><th>Losses</th></tr>
      ${players.map((p) => `<tr><td style="color:${p.color}">${escapeHtml(p.name)}</td><td><b>${p.score || 0}</b></td><td>${Math.floor(p.stats.gathered || 0)}</td><td>${p.stats.trained || 0}</td><td>${p.stats.killed || 0}</td><td>${p.stats.lost || 0}</td></tr>`).join('')}
      </table>
      <div class="row"><button id="go-watch">Keep watching</button><button id="go-menu" class="primary">Main menu</button></div>
    </div>`;
    el.classList.remove('hidden');
    $('go-watch').onclick = () => el.classList.add('hidden');
    $('go-menu').onclick = () => location.reload();
  }
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
