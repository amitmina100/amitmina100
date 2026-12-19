// The hotkey reference panel. Built from the same tables the HUD uses, so it always
// matches the keys shown on the command buttons.

import { BUILDINGS, UNITS, TECHS, BUILD_KEY, BUILD_LIST, TRAIN_KEYS, TECH_KEYS } from '../shared/defs.js';

const k = (...keys) => keys.map((x) => `<kbd>${x}</kbd>`).join(' ');

function sections() {
  const trainRows = [];
  for (const [type, b] of Object.entries(BUILDINGS)) {
    if (!b.trains) continue;
    trainRows.push([b.trains.map((u, i) => k(TRAIN_KEYS[i])).join(' / '), `${b.name}: ${b.trains.map((u) => UNITS[u].name).join(' / ')}`]);
  }
  const techRows = [];
  for (const [type, b] of Object.entries(BUILDINGS)) {
    for (const t of b.research || []) techRows.push([k(TECH_KEYS[t]), `${TECHS[t].name} <span class="dim">(${b.name})</span>`]);
  }
  return [
    { title: 'Villager', rows: [
      [k(BUILD_KEY), 'Build (economic and military buildings on one page)'],
      ...BUILD_LIST.map(([t, key]) => [k(BUILD_KEY, key), BUILDINGS[t].name]),
      [k('Esc'), 'Back out of a build page'],
      [k('S'), 'Stop'],
      [k('Shift') + ' + click', 'Keep placing the same building'],
    ] },
    { title: 'Training', rows: [
      ...trainRows,
      [k('Shift') + ' + key', 'Queue 5 at once (also Shift-click)'],
    ] },
    { title: 'Research', rows: techRows },
    { title: 'Market', rows: [
      [k('F') + ' / ' + k('W') + ' / ' + k('S'), 'Buy 100 food / wood / stone'],
      [k('Shift') + ' + ' + k('F') + ' / ' + k('W') + ' / ' + k('S'), 'Sell 100 food / wood / stone'],
    ] },
    { title: 'Defence', rows: [
      [k('B'), 'Ring the Town Bell (Town Center selected); again for the all clear'],
      [k('U'), 'Ungarrison: send everyone out of the selected building'],
      [k('Alt') + ' + right-click', 'Garrison selected units in a Town Center or Watch Tower'],
    ] },
    { title: 'Army', rows: [
      [k('A'), 'Attack-move, then click the ground'],
      [k('Shift') + ' + right-click', 'Add a waypoint flag: the unit follows the flags in order'],
      [k('X'), 'Auto-explore (Scout): keeps scouting unexplored land'],
      [k('S'), 'Stop'],
      [k('Q') + ' ' + k('W') + ' ' + k('E') + ' ' + k('R'), 'Stance: aggressive, defensive, stand ground, no attack'],
      [k('Del'), 'Delete selected'],
    ] },
    { title: 'Selection', rows: [
      [k('H'), 'Town center (again to cycle)'],
      [k('V'), 'Reveal the whole map, or hide it again (games against the computer)'],
      [k('Ctrl') + ' + building key', 'Select that building, again for the next one (' + k('Ctrl', 'B') + ' barracks, ' + k('Ctrl', 'A') + ' archery range, ' + k('Ctrl', 'M') + ' mill, …)'],
      [k('.'), 'Next idle villager'],
      [k(','), 'Next idle military unit'],
      [k('Ctrl', '1–9'), 'Set a control group'],
      [k('1–9'), 'Select group (twice to jump there)'],
      ['Double-click', 'All units of that type on screen'],
      [k('Ctrl') + ' + click', 'Same as double-click'],
      [k('Shift') + ' + click', 'Add to or remove from the selection'],
    ] },
    { title: 'Camera & game', rows: [
      ['Screen edges', 'Scroll the map'],
      [k('←', '↑', '→', '↓'), 'Scroll the map'],
      ['Middle-drag', 'Pan'],
      ['Mouse wheel', 'Zoom'],
      [k('Space'), 'Centre on selection'],
      [k('F1'), 'This hotkey list'],
      [k('Esc') + ' / ' + k('F10'), 'Menu'],
      [k('F11'), 'Full screen (or the ⛶ button, top right)'],
      [k('F9'), 'Villager debug view: jobs, reserved spots, paths, drop-off queues, stuck timers (games against the computer)'],
      ['🖱 button', 'Keep the mouse in the game, so it cannot slide onto another monitor (Esc releases it)'],
    ] },
  ];
}

export function renderHotkeys(el) {
  el.innerHTML = sections().map((s) => `<section><h3>${s.title}</h3><table>${
    s.rows.map(([keys, what]) => `<tr><td class="keys">${keys}</td><td>${what}</td></tr>`).join('')
  }</table></section>`).join('');
}
