// Research icons: one small heraldic tile per technology, in the style of the title crest.
//   node tools/techicons.mjs      -> public/icons/tech/<tech>.svg
// A coloured field by kind (economy green, military steel, ages crimson, university and monastery
// violet, market gold) inside a gold rim, with one bold pictogram in parchment and gold, outlined
// in ink so it reads at button size.
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public/icons/tech');
const FIELD = { eco: ['#3f7d43', '#1d3f22'], mil: ['#4a6d9a', '#1c2c47'], age: ['#b3352a', '#5c120b'], uni: ['#6c4a93', '#2c1a45'], gold: ['#a77a22', '#4d340a'] };
const INK = '#21160c', PAR = '#f6e9c8', GOLD = '#f0c35a', STEEL = '#d6dde6', WOOD = '#a36b35', FIRE = '#ff8a2a';
const ink = (w = 4) => `stroke="${INK}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;

// pictograms, drawn in a 128 x 128 box (keep inside 22..106)
const P = {
  // ages
  feudal_age: `<path d="M44 104V54h-6V40h8v6h8v-6h8v6h8v-6h8v14h-6v50z" fill="${PAR}" ${ink()}/><path d="M58 104V88a6 6 0 0112 0v16z" fill="${INK}"/><path d="M64 40V18" ${ink()}/><path d="M64 18h20l-5 6 5 6H64z" fill="${GOLD}" ${ink()}/>`,
  castle_age: `<path d="M24 104V58h-4V44h8v5h6v-5h8v5h6v-5h8v14h-2v10h20V58h-2V44h8v5h6v-5h8v5h6v-5h8v14h-4v46z" fill="${PAR}" ${ink()}/><path d="M56 104V90a8 8 0 0116 0v14z" fill="${INK}"/><path d="M64 68V30" ${ink()}/><path d="M64 30h18l-5 6 5 6H64z" fill="${GOLD}" ${ink()}/>`,
  imperial_age: `<path d="M28 88l-6-44 22 18 20-30 20 30 22-18-6 44z" fill="${GOLD}" ${ink()}/><rect x="26" y="88" width="76" height="14" rx="3" fill="${GOLD}" ${ink()}/><circle cx="22" cy="42" r="6" fill="#d2412c" ${ink()}/><circle cx="64" cy="28" r="7" fill="#3a63b8" ${ink()}/><circle cx="106" cy="42" r="6" fill="#d2412c" ${ink()}/><circle cx="64" cy="95" r="4" fill="#d2412c"/><circle cx="44" cy="95" r="3.5" fill="#3a63b8"/><circle cx="84" cy="95" r="3.5" fill="#3a63b8"/>`,
  // Town Center
  loom: `<circle cx="56" cy="70" r="30" fill="#c9573f" ${ink()}/><path d="M32 58c14 4 34 2 48-6M30 74c18 4 40 0 52-10M38 90c14 0 30-6 38-16" fill="none" stroke="#7a2416" stroke-width="3.5"/><path d="M80 44l24-24" ${ink(6)}/><path d="M80 44l24-24" stroke="${STEEL}" stroke-width="2.5"/><path d="M78 92c10 6 18 4 22-4" fill="none" stroke="#c9573f" stroke-width="4" stroke-linecap="round"/>`,
  wheelbarrow: `<path d="M24 58h56l-10 26H34z" fill="${WOOD}" ${ink()}/><path d="M80 58l20-12M70 84l22 6" ${ink(6)}/><path d="M80 58l20-12M70 84l22 6" stroke="${WOOD}" stroke-width="2.5"/><circle cx="46" cy="92" r="12" fill="${PAR}" ${ink()}/><circle cx="46" cy="92" r="3" fill="${INK}"/><path d="M36 58c4-10 18-12 26-4 6-6 16-4 18 4z" fill="${GOLD}" ${ink()}/>`,
  hand_cart: `<path d="M22 52h74v26H22z" fill="${WOOD}" ${ink()}/><path d="M96 56h12" ${ink(6)}/><path d="M30 52V40M88 52V40" ${ink()}/><circle cx="40" cy="88" r="14" fill="${PAR}" ${ink()}/><circle cx="80" cy="88" r="14" fill="${PAR}" ${ink()}/><path d="M40 76v24M28 88h24M80 76v24M68 88h24" stroke="${INK}" stroke-width="2.5"/><path d="M30 52c6-12 20-12 26-2 8-8 22-6 26 2z" fill="${GOLD}" ${ink()}/>`,
  town_watch: `<path d="M18 64c14-22 32-32 46-32s32 10 46 32c-14 22-32 32-46 32S32 86 18 64z" fill="${PAR}" ${ink()}/><circle cx="64" cy="64" r="18" fill="#3a63b8" ${ink()}/><circle cx="64" cy="64" r="8" fill="${INK}"/><circle cx="58" cy="58" r="4" fill="#fff"/>`,
  town_patrol: `<path d="M50 38h28l6 10v40l-6 10H50l-6-10V48z" fill="${GOLD}" ${ink()}/><path d="M52 50h24v36H52z" fill="${FIRE}" stroke="${INK}" stroke-width="3"/><path d="M64 82c-8-4-8-14 0-22 8 8 8 18 0 22z" fill="#fff2b0"/><path d="M56 38c0-12 16-12 16 0" fill="none" ${ink()}/><path d="M64 26v-6" ${ink()}/>`,
  // Mill
  horse_collar: `<path d="M64 22c-24 0-38 20-38 44 0 20 10 36 22 40l6-14c-8-4-12-14-12-26 0-16 10-28 22-28s22 12 22 28c0 12-4 22-12 26l6 14c12-4 22-20 22-40 0-24-14-44-38-44z" fill="${WOOD}" ${ink()}/><path d="M64 34c-16 0-26 14-26 32" fill="none" stroke="${GOLD}" stroke-width="4"/><circle cx="34" cy="64" r="4" fill="${GOLD}" ${ink()}/><circle cx="94" cy="64" r="4" fill="${GOLD}" ${ink()}/>`,
  heavy_plow: `<path d="M22 46h46" ${ink(7)}/><path d="M22 46h46" stroke="${WOOD}" stroke-width="3"/><path d="M60 40l14 14-14 40-14-12z" fill="${WOOD}" ${ink()}/><path d="M60 92l36-10 8 12-40 10z" fill="${STEEL}" ${ink()}/><path d="M24 98c12-4 22-4 30 0" fill="none" stroke="#5a3a18" stroke-width="5" stroke-linecap="round"/>`,
  crop_rotation: `<path d="M64 106V42" ${ink()}/>${[0, 1, 2, 3].map((i) => `<ellipse cx="${56}" cy="${48 + i * 12}" rx="7" ry="4" transform="rotate(-35 56 ${48 + i * 12})" fill="${GOLD}" ${ink(2.5)}/><ellipse cx="${72}" cy="${48 + i * 12}" rx="7" ry="4" transform="rotate(35 72 ${48 + i * 12})" fill="${GOLD}" ${ink(2.5)}/>`).join('')}<ellipse cx="64" cy="36" rx="5" ry="8" fill="${GOLD}" ${ink(2.5)}/><path d="M26 52a40 40 0 0118-24M102 76a40 40 0 01-18 24" fill="none" stroke="${PAR}" stroke-width="5" stroke-linecap="round"/><path d="M44 28l-2 10 10-2zM84 100l2-10-10 2z" fill="${PAR}"/>`,
  // Lumber Camp
  double_axe: `<path d="M62 22v86" ${ink(8)}/><path d="M62 22v86" stroke="${WOOD}" stroke-width="4"/><path d="M62 30c-18-6-30 2-34 18 4 14 16 22 34 16zM66 30c18-6 30 2 34 18-4 14-16 22-34 16z" fill="${STEEL}" ${ink()}/>`,
  bow_saw: `<path d="M26 82c8-36 28-54 60-56l14 4" fill="none" ${ink(8)}/><path d="M26 82c8-36 28-54 60-56l14 4" fill="none" stroke="${WOOD}" stroke-width="4"/><path d="M26 82l74-52" stroke="${STEEL}" stroke-width="5"/><path d="M30 86l70-50" stroke="${INK}" stroke-width="2" stroke-dasharray="3 3"/><path d="M20 80l12 12" ${ink(8)}/>`,
  two_man_saw: `<path d="M24 58h80l-6 16H30z" fill="${STEEL}" ${ink()}/><path d="M32 74l4 6 4-6 4 6 4-6 4 6 4-6 4 6 4-6 4 6 4-6 4 6 4-6 4 6 4-6" fill="none" stroke="${INK}" stroke-width="2.5"/><path d="M18 46v34M110 46v34" ${ink(9)}/><path d="M18 46v34M110 46v34" stroke="${WOOD}" stroke-width="5"/>`,
  // Mining Camp
  gold_mining: `<path d="M34 100l52-58" ${ink(8)}/><path d="M34 100l52-58" stroke="${WOOD}" stroke-width="4"/><path d="M62 30c18-4 34 4 40 18-12-6-26-8-38-2z" fill="${STEEL}" ${ink()}/><path d="M24 92l12-18 18 2 8 16-12 10H30z" fill="${GOLD}" ${ink()}/><path d="M38 80l6 6" stroke="#fff3c4" stroke-width="3"/>`,
  stone_mining: `<path d="M34 100l52-58" ${ink(8)}/><path d="M34 100l52-58" stroke="${WOOD}" stroke-width="4"/><path d="M62 30c18-4 34 4 40 18-12-6-26-8-38-2z" fill="${STEEL}" ${ink()}/><path d="M22 96l8-22 22-4 12 14-6 16H28z" fill="#b7b0a2" ${ink()}/><path d="M34 80l10 8M46 74l-2 12" stroke="#7d766a" stroke-width="3"/>`,
  gold_shaft_mining: `<path d="M30 104V40h68v64" fill="#3a2a18" ${ink()}/><path d="M24 40h80" ${ink(8)}/><path d="M24 40h80" stroke="${WOOD}" stroke-width="4"/><path d="M38 104V40M90 104V40" stroke="${WOOD}" stroke-width="6"/><path d="M64 46v26" stroke="${PAR}" stroke-width="2.5"/><path d="M50 72h28v16H50z" fill="${WOOD}" ${ink()}/><path d="M50 72l6-10 10 2 8-4 4 12z" fill="${GOLD}" ${ink(3)}/>`,
  stone_shaft_mining: `<path d="M30 104V40h68v64" fill="#3a2a18" ${ink()}/><path d="M24 40h80" ${ink(8)}/><path d="M24 40h80" stroke="${WOOD}" stroke-width="4"/><path d="M38 104V40M90 104V40" stroke="${WOOD}" stroke-width="6"/><path d="M64 46v26" stroke="${PAR}" stroke-width="2.5"/><path d="M50 72h28v16H50z" fill="${WOOD}" ${ink()}/><path d="M50 72l6-12 12 0 10 4v8z" fill="#b7b0a2" ${ink(3)}/>`,
  // Dock, Market
  gillnets: `<path d="M22 30h84v40c-20 10-64 10-84 0z" fill="none" stroke="${PAR}" stroke-width="3"/>${[34, 46, 58, 70, 82, 94].map((x) => `<path d="M${x} 30v44" stroke="${PAR}" stroke-width="2.5"/>`).join('')}${[42, 54, 66].map((y) => `<path d="M22 ${y}h84" stroke="${PAR}" stroke-width="2.5"/>`).join('')}<path d="M34 90c14-14 38-14 52 0-14 14-38 14-52 0z" fill="#8fc3d8" ${ink()}/><path d="M86 90l16-10v20z" fill="#8fc3d8" ${ink()}/><circle cx="44" cy="88" r="3" fill="${INK}"/>`,
  guilds: `<path d="M64 24v78M40 102h48" ${ink(6)}/><path d="M28 40h72" ${ink(5)}/><path d="M28 40l-12 30h24zM100 40l-12 30h24z" fill="none" stroke="${INK}" stroke-width="2.5"/><path d="M14 70h28c0 10-28 10-28 0zM86 70h28c0 10-28 10-28 0z" fill="${GOLD}" ${ink()}/><circle cx="64" cy="22" r="6" fill="${GOLD}" ${ink()}/>`,
  // Blacksmith
  forging: `<path d="M26 90h64l-8 10H34z" fill="#6f7782" ${ink()}/><path d="M30 74h60c4 0 8 4 8 8v8H22l4-10c0-4 2-6 4-6z" fill="#8b939e" ${ink()}/><path d="M56 64l28-38" ${ink(8)}/><path d="M56 64l28-38" stroke="${WOOD}" stroke-width="4"/><path d="M72 22l22 14-8 10-22-14z" fill="${STEEL}" ${ink()}/><path d="M48 70l-6-8M40 72l-8-2" stroke="${FIRE}" stroke-width="3" stroke-linecap="round"/>`,
  blast_furnace: `<path d="M34 104V54l30-24 30 24v50z" fill="#8b4a2a" ${ink()}/><path d="M48 104V76a16 16 0 0132 0v28z" fill="${INK}"/><path d="M64 102c-12-4-14-18-4-28 0 8 6 8 6 2 10 8 10 22-2 26z" fill="${FIRE}"/><path d="M64 98c-5-2-6-8-2-12 3 4 6 6 2 12z" fill="#fff2b0"/><path d="M54 30l-4-10M74 30l4-10" stroke="#c9c2b6" stroke-width="5" stroke-linecap="round"/>`,
  fletching: `<path d="M24 104l72-72" ${ink(7)}/><path d="M24 104l72-72" stroke="${WOOD}" stroke-width="3"/><path d="M96 32l-16 2 14 14z" fill="${STEEL}" ${ink()}/><path d="M30 98l-10-22 16 6zM30 98l22 10-6-16z" fill="#e2e8ef" ${ink(3)}/><path d="M38 90l-12-24 16 6zM38 90l24 12-6-16z" fill="#d2412c" ${ink(3)}/>`,
  bodkin_arrow: `<path d="M24 104l60-60" ${ink(7)}/><path d="M24 104l60-60" stroke="${WOOD}" stroke-width="3"/><path d="M80 48l26-26-6 30z" fill="${STEEL}" ${ink()}/><path d="M84 44l-8-4 10-10z" fill="#8b939e"/><path d="M30 98l-8-18 14 4zM30 98l18 8-4-14z" fill="#e2e8ef" ${ink(3)}/>`,
  bracer: `<path d="M38 30h52l-6 70H44z" fill="#8a5a2b" ${ink()}/><path d="M42 44h44M44 60h40M46 76h36" stroke="${GOLD}" stroke-width="4"/><circle cx="50" cy="44" r="3" fill="${INK}"/><circle cx="78" cy="44" r="3" fill="${INK}"/><circle cx="52" cy="76" r="3" fill="${INK}"/><circle cx="76" cy="76" r="3" fill="${INK}"/>`,
  chain_mail: `<path d="M44 26h40l20 16-8 14-8-6v54H40V50l-8 6-8-14z" fill="${STEEL}" ${ink()}/>${[40, 52, 64, 76, 88].map((y) => [48, 58, 68, 78].map((x) => `<circle cx="${x + (y % 24 ? 5 : 0)}" cy="${y}" r="4" fill="none" stroke="#6f7782" stroke-width="2"/>`).join('')).join('')}`,
  barding: `<path d="M38 104l4-30c-8-8-12-22-6-36l16-10 10 8 22-4c10 4 18 14 16 30l-8 22-16-4-6 24z" fill="#8b5a33" ${ink()}/><path d="M52 32l12 10 20-4c8 4 12 12 12 22H56z" fill="${STEEL}" ${ink()}/><circle cx="78" cy="52" r="4" fill="${INK}"/><path d="M60 46h28" stroke="${GOLD}" stroke-width="3"/>`,
  iron_casting: `<path d="M24 74h60l12-10h10v10l-14 10H24z" fill="#5d6670" ${ink()}/><path d="M38 84h36v16H38z" fill="#5d6670" ${ink()}/><path d="M30 104h52" ${ink(6)}/><path d="M30 50l20-12h36l-14 12z" fill="${FIRE}" ${ink()}/><path d="M40 46h34" stroke="#fff2b0" stroke-width="3" stroke-linecap="round"/><path d="M70 30l8-8M82 34l10-4" stroke="${FIRE}" stroke-width="3" stroke-linecap="round"/>`,
  scale_mail: `<path d="M44 26h40l20 16-8 14-8-6v54H40V50l-8 6-8-14z" fill="#b08a4a" ${ink()}/>${[44, 56, 68, 80, 92].map((y, r) => [48, 58, 68, 78].map((x) => `<path d="M${x + (r % 2 ? 5 : 0) - 5} ${y}a5 5 0 0010 0" fill="#d8b36a" stroke="${INK}" stroke-width="2"/>`).join('')).join('')}`,
  plate_mail: `<path d="M40 30c8-6 40-6 48 0l14 12-8 14-6-4c4 22 2 38-6 50H46c-8-12-10-28-6-50l-6 4-8-14z" fill="${STEEL}" ${ink()}/><path d="M64 34v70" stroke="#8b939e" stroke-width="3"/><path d="M46 52c10 6 26 6 36 0M46 72c10 6 26 6 36 0" fill="none" stroke="#8b939e" stroke-width="3"/><circle cx="52" cy="40" r="3" fill="${GOLD}"/><circle cx="76" cy="40" r="3" fill="${GOLD}"/>`,
  scale_barding: `<path d="M38 104l4-30c-8-8-12-22-6-36l16-10 10 8 22-4c10 4 18 14 16 30l-8 22-16-4-6 24z" fill="#8b5a33" ${ink()}/><path d="M56 34l20-4c8 4 14 12 14 24l-6 16-14-4z" fill="#b08a4a" ${ink(3)}/>${[[66, 44], [76, 44], [70, 54], [80, 54], [74, 64]].map(([x, y]) => `<path d="M${x - 5} ${y}a5 5 0 0010 0" fill="#d8b36a" stroke="${INK}" stroke-width="2"/>`).join('')}<circle cx="52" cy="50" r="3" fill="${INK}"/>`,
  plate_barding: `<path d="M38 104l4-30c-8-8-12-22-6-36l16-10 10 8 22-4c10 4 18 14 16 30l-8 22-16-4-6 24z" fill="#8b5a33" ${ink()}/><path d="M48 30l14 6 22-4c10 4 16 14 14 28l-6 16-16-4-4 10-20-8c-6-10-8-26-4-44z" fill="${STEEL}" ${ink(3)}/><path d="M54 42h12l-2 14h-8z" fill="${INK}"/><path d="M78 40l12 20" stroke="#8b939e" stroke-width="3"/><circle cx="84" cy="70" r="3" fill="${GOLD}"/>`,
  padded_archer_armor: `<path d="M42 26h44l18 18-10 12-6-6v52H40V50l-6 6-10-12z" fill="#c9b38a" ${ink()}/>${[46, 60, 74, 88].map((y) => `<path d="M42 ${y}h44" stroke="#8a7350" stroke-width="2.5"/>`).join('')}${[54, 64, 74].map((x) => `<path d="M${x} 32v70" stroke="#8a7350" stroke-width="2"/>`).join('')}<path d="M86 34l14-10" ${ink(5)}/>`,
  leather_archer_armor: `<path d="M42 26h44l18 18-10 12-6-6v52H40V50l-6 6-10-12z" fill="#8a5a2b" ${ink()}/><path d="M64 30v72" stroke="#5a3616" stroke-width="3"/>${[44, 58, 72, 86].map((y) => `<path d="M58 ${y}h12" stroke="${GOLD}" stroke-width="3"/>`).join('')}<path d="M40 70h48" stroke="#5a3616" stroke-width="6"/><rect x="58" y="66" width="12" height="8" fill="${GOLD}" ${ink(2)}/>`,
  ring_archer_armor: `<path d="M42 26h44l18 18-10 12-6-6v52H40V50l-6 6-10-12z" fill="#8a5a2b" ${ink()}/>${[40, 52, 64, 76, 88].map((y) => [48, 58, 68, 78].map((x) => `<circle cx="${x + (y % 24 ? 5 : 0)}" cy="${y}" r="4.5" fill="none" stroke="${STEEL}" stroke-width="2.5"/>`).join('')).join('')}`,
  // Archery Range, Barracks
  thumb_ring: `<circle cx="64" cy="70" r="26" fill="none" stroke="${INK}" stroke-width="16"/><circle cx="64" cy="70" r="26" fill="none" stroke="${GOLD}" stroke-width="10"/><path d="M58 40l12-16 10 14z" fill="#3a63b8" ${ink(3)}/>`,
  supplies: `<path d="M36 48c-6 16-8 36 2 54h52c10-18 8-38 2-54z" fill="#c8a06a" ${ink()}/><path d="M40 48c8-8 40-8 48 0" fill="none" ${ink(6)}/><path d="M48 38c4 6 28 6 32 0" fill="none" stroke="${WOOD}" stroke-width="4"/><path d="M46 70h36M48 86h32" stroke="#8a6438" stroke-width="3"/>`,
  squires: `<path d="M44 26h22v44l30 10c6 2 8 10 4 16H44z" fill="${WOOD}" ${ink()}/><path d="M44 92h56" stroke="${INK}" stroke-width="3"/><path d="M18 50h18M14 64h22M18 78h18" stroke="${PAR}" stroke-width="5" stroke-linecap="round"/><circle cx="100" cy="96" r="6" fill="${GOLD}" ${ink(3)}/>`,
  arson: `<path d="M50 104l10-52h8l10 52z" fill="${WOOD}" ${ink()}/><path d="M64 56c-18-6-20-24-6-38 0 10 8 12 8 2 16 12 16 30-2 36z" fill="${FIRE}" ${ink(3)}/><path d="M64 50c-8-4-8-12-2-18 2 6 8 8 2 18z" fill="#fff2b0"/><path d="M58 60h12" ${ink()}/>`,
  gambesons: `<path d="M42 26h44l18 18-10 12-6-6v52H40V50l-6 6-10-12z" fill="#d9c49a" ${ink()}/>${[44, 58, 72, 86].map((y) => `<path d="M42 ${y}h44" stroke="#9a7c4a" stroke-width="3"/>`).join('')}<path d="M64 30v70" stroke="#9a7c4a" stroke-width="3"/>`,
  // University
  masonry: `${[[24, 36], [64, 36], [44, 58], [84, 58], [24, 80], [64, 80]].map(([x, y]) => `<rect x="${x}" y="${y}" width="38" height="20" rx="2" fill="#c7b9a0" ${ink(3)}/>`).join('')}<rect x="104" y="58" width="2" height="20" fill="${INK}"/><path d="M22 58h20M22 80h0" stroke="${INK}" stroke-width="3"/>`,
  treadmill_crane: `<circle cx="42" cy="82" r="22" fill="none" ${ink(7)}/><circle cx="42" cy="82" r="22" fill="none" stroke="${WOOD}" stroke-width="3"/><path d="M42 60v44M20 82h44M27 67l30 30M57 67L27 97" stroke="${WOOD}" stroke-width="2.5"/><path d="M50 62l40-38" ${ink(7)}/><path d="M50 62l40-38" stroke="${WOOD}" stroke-width="3"/><path d="M90 24v44" stroke="${INK}" stroke-width="2.5"/><rect x="80" y="68" width="20" height="16" rx="2" fill="#c7b9a0" ${ink(3)}/>`,
  chemistry: `<path d="M54 24h20v24l22 40c4 8-2 16-10 16H42c-8 0-14-8-10-16l22-40z" fill="#e7f1f4" ${ink()}/><path d="M40 80h48l6 12c2 6-2 10-8 10H42c-6 0-10-4-8-10z" fill="#5fbf6a"/><circle cx="58" cy="88" r="4" fill="#bff0c4"/><circle cx="70" cy="80" r="3" fill="#bff0c4"/><path d="M50 24h28" ${ink()}/>`,
};
const KIND = {
  feudal_age: 'age', castle_age: 'age', imperial_age: 'age',
  loom: 'eco', wheelbarrow: 'eco', hand_cart: 'eco', town_watch: 'eco', town_patrol: 'eco', horse_collar: 'eco', heavy_plow: 'eco', crop_rotation: 'eco',
  double_axe: 'eco', bow_saw: 'eco', two_man_saw: 'eco', gold_mining: 'eco', stone_mining: 'eco', gold_shaft_mining: 'eco', stone_shaft_mining: 'eco', gillnets: 'eco',
  guilds: 'gold',
  forging: 'mil', blast_furnace: 'mil', fletching: 'mil', bodkin_arrow: 'mil', bracer: 'mil', chain_mail: 'mil', barding: 'mil', iron_casting: 'mil', scale_mail: 'mil', plate_mail: 'mil', scale_barding: 'mil', plate_barding: 'mil', padded_archer_armor: 'mil', leather_archer_armor: 'mil', ring_archer_armor: 'mil', thumb_ring: 'mil', supplies: 'mil', squires: 'mil', arson: 'mil', gambesons: 'mil',
  masonry: 'uni', treadmill_crane: 'uni', chemistry: 'uni',
};

export function iconSvg(tech) {
  const [a, b] = FIELD[KIND[tech]];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
<defs><radialGradient id="f" cx=".35" cy=".3" r=".9"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient>
<linearGradient id="r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe7a0"/><stop offset=".5" stop-color="#d9a53c"/><stop offset="1" stop-color="#8a5c12"/></linearGradient></defs>
<rect x="4" y="4" width="120" height="120" rx="16" fill="url(#f)"/>
<rect x="4" y="4" width="120" height="120" rx="16" fill="none" stroke="url(#r)" stroke-width="6"/>
<rect x="11" y="11" width="106" height="106" rx="11" fill="none" stroke="rgba(255,240,200,.28)" stroke-width="2"/>
<g>${P[tech]}</g>
</svg>
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const t of Object.keys(P)) fs.writeFileSync(path.join(OUT, `${t}.svg`), iconSvg(t));
  console.log(`${Object.keys(P).length} icons written to ${OUT}`);
}
