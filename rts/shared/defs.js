// Game rules shared by the server simulation and the browser client.

export const TICK_RATE = 20;
// Default game speed: game seconds per real second (the menu changes it in games against the computer).
export const GAME_SPEED = 1.5; // the original Age of Conquerors' standard speed
export const DT = 1 / TICK_RATE;
export const SNAP_EVERY = 2; // a snapshot every 2 ticks = 10 per second
export const MAX_POP = 200;
export const MAX_QUEUE = 15; // units or techs waiting at one building, as in AoE2

export const RES = ['food', 'wood', 'gold', 'stone'];
export const START_RES = { food: 200, wood: 200, gold: 100, stone: 150 };

export const AGES = ['Dark Age', 'Feudal Age', 'Castle Age', 'Imperial Age'];

export const PLAYER_COLORS = ['#2f6fe0', '#d23a32', '#e3b72a', '#3aa655', '#8e44c8', '#22b5c4', '#e8772a', '#8a8f99'];

// armor: [melee, pierce]
// Training times are in game seconds (1x speed), after the classic RTS reference values.
export const UNITS = {
  villager: {
    name: 'Villager', icon: '🧑‍🌾', hp: 25, speed: 0.8, atk: 3, range: 0.4, cd: 2,
    armor: [0, 0], los: 4, radius: 0.3, cost: { food: 50 }, time: 25, cls: ['villager'],
    carry: 10, desc: 'Gathers resources and constructs buildings.',
  },
  militia: {
    name: 'Militia', icon: '🗡️', hp: 40, speed: 0.9, atk: 4, range: 0.4, cd: 2,
    armor: [0, 1], los: 4, radius: 0.3, cost: { food: 60, gold: 20 }, time: 21, line: 'militia',
    cls: ['infantry'], desc: 'Basic Dark Age swordsman. Upgrade the line at the Barracks.',
  },
  men_at_arms: {
    name: 'Men-at-Arms', icon: '⚔️', hp: 45, speed: 0.9, atk: 6, range: 0.4, cd: 2,
    armor: [0, 1], los: 4, radius: 0.32, cost: { food: 60, gold: 20 }, time: 21, age: 1, line: 'militia',
    cls: ['infantry'], bonus: { building: 2 }, desc: 'Armoured swordsman. Good against infantry and buildings.',
  },
  long_swordsman: {
    name: 'Long Swordsman', icon: '⚔️', hp: 60, speed: 0.9, atk: 9, range: 0.4, cd: 2,
    armor: [1, 1], los: 4, radius: 0.32, cost: { food: 60, gold: 20 }, time: 21, age: 2, line: 'militia',
    cls: ['infantry'], bonus: { building: 3 }, desc: 'Castle Age swordsman in mail with a kite shield.',
  },
  two_handed_swordsman: {
    name: 'Two-Handed Swordsman', icon: '🤺', hp: 60, speed: 0.9, atk: 11, range: 0.45, cd: 2,
    armor: [1, 1], los: 5, radius: 0.32, cost: { food: 60, gold: 20 }, time: 21, age: 3, line: 'militia',
    cls: ['infantry'], bonus: { building: 4 }, desc: 'Imperial swordsman with a great two-handed sword.',
  },
  champion: {
    name: 'Champion', icon: '🏆', hp: 70, speed: 0.9, atk: 13, range: 0.45, cd: 2,
    armor: [1, 1], los: 5, radius: 0.33, cost: { food: 60, gold: 20 }, time: 21, age: 3, line: 'militia',
    cls: ['infantry'], bonus: { building: 4 }, desc: 'The finest swordsman, in full plate.',
  },
  spearman: {
    name: 'Spearman', icon: '🔱', hp: 45, speed: 1, atk: 3, range: 0.6, cd: 3,
    armor: [0, 0], los: 4, radius: 0.3, cost: { food: 35, wood: 25 }, time: 22, age: 1, line: 'spearman',
    cls: ['infantry', 'spear'], bonus: { cavalry: 15 }, desc: 'Cheap infantry that counters cavalry. Upgrade the line at the Barracks.',
  },
  pikeman: {
    name: 'Pikeman', icon: '🔱', hp: 55, speed: 1, atk: 4, range: 0.7, cd: 3,
    armor: [0, 0], los: 4, radius: 0.3, cost: { food: 35, wood: 25 }, time: 22, age: 2, line: 'spearman',
    cls: ['infantry', 'spear'], bonus: { cavalry: 22 }, desc: 'A long pike: deadly against cavalry.',
  },
  halberdier: {
    name: 'Halberdier', icon: '🪓', hp: 60, speed: 1, atk: 6, range: 0.7, cd: 3,
    armor: [0, 0], los: 4, radius: 0.31, cost: { food: 35, wood: 25 }, time: 22, age: 3, line: 'spearman',
    cls: ['infantry', 'spear'], bonus: { cavalry: 32 }, desc: 'The halberd: the best answer to knights.',
  },
  archer: {
    name: 'Archer', icon: '🏹', hp: 30, speed: 0.96, atk: 4, range: 4, cd: 2, accuracy: 0.8,
    armor: [0, 0], los: 6, radius: 0.3, cost: { wood: 25, gold: 45 }, time: 35, age: 1,
    cls: ['archer'], ranged: true, bonus: { spear: 3 }, line: 'archer', desc: 'Ranged unit. Strong against spearmen. Upgrade the line at the Archery Range.',
  },
  crossbowman: {
    name: 'Crossbowman', icon: '🎯', hp: 35, speed: 0.96, atk: 5, range: 5, cd: 2, accuracy: 0.85,
    armor: [0, 0], los: 7, radius: 0.3, cost: { wood: 25, gold: 45 }, time: 27, age: 2, line: 'archer',
    cls: ['archer'], ranged: true, bonus: { spear: 3 }, desc: 'Castle Age archer with a crossbow: longer range, harder hitting.',
  },
  arbalester: {
    name: 'Arbalester', icon: '🎯', hp: 40, speed: 0.96, atk: 6, range: 5, cd: 2, accuracy: 0.9,
    armor: [0, 0], los: 7, radius: 0.3, cost: { wood: 25, gold: 45 }, time: 27, age: 3, line: 'archer',
    cls: ['archer'], ranged: true, bonus: { spear: 3 }, desc: 'The best foot archer: a steel-bowed arbalest and a pavise.',
  },
  skirmisher: {
    name: 'Skirmisher', icon: '🪃', hp: 30, speed: 0.96, atk: 2, range: 4, cd: 3, accuracy: 0.9,
    armor: [0, 3], los: 6, radius: 0.3, cost: { food: 25, wood: 35 }, time: 22, age: 1,
    cls: ['archer'], ranged: true, bonus: { archer: 3, spear: 3 }, line: 'skirmisher',
    desc: 'Cheap javelin thrower with thick padding against arrows. Counters archers.',
  },
  elite_skirmisher: {
    name: 'Elite Skirmisher', icon: '🪃', hp: 35, speed: 0.96, atk: 3, range: 5, cd: 3, accuracy: 0.9,
    armor: [0, 4], los: 7, radius: 0.3, cost: { food: 25, wood: 35 }, time: 22, age: 2, line: 'skirmisher',
    cls: ['archer'], ranged: true, bonus: { archer: 4, spear: 3 },
    desc: 'Better armoured, longer-ranged skirmisher. Hard counter to archers.',
  },
  scout: {
    name: 'Scout Cavalry', icon: '🏇', hp: 45, speed: 1.2, atk: 3, range: 0.5, cd: 2,
    armor: [0, 2], los: 4, losPerAge: 2, radius: 0.45, cost: { food: 80 }, time: 30, age: 1,
    cls: ['cavalry'], passive: true,
    desc: 'Very fast rider with a wide view. Explores the map and never starts a fight on its own: right-click an enemy to attack.',
  },
  knight: {
    name: 'Knight', icon: '🐎', hp: 100, speed: 1.35, atk: 10, range: 0.5, cd: 1.8,
    armor: [2, 2], los: 4, radius: 0.48, cost: { food: 60, gold: 75 }, time: 30, age: 2,
    cls: ['cavalry'], desc: 'Fast, heavy cavalry. Hunts archers.',
  },
  war_elephant: {
    name: 'War Elephant', icon: '🐘', hp: 450, speed: 0.8, atk: 15, range: 0.7, cd: 2,
    armor: [1, 2], los: 4, radius: 0.7, cost: { food: 170, gold: 85 }, time: 25, age: 2, line: 'war_elephant',
    cls: ['cavalry', 'elephant'], bonus: { building: 30 }, trample: { r: 1.1, frac: 0.25 }, castle: true,
    desc: 'Castle unit. A slow, armoured war elephant with a howdah crew. Batters buildings and tramples the soldiers around its target.',
  },
  elite_war_elephant: {
    name: 'Elite War Elephant', icon: '🐘', hp: 600, speed: 0.8, atk: 20, range: 0.7, cd: 2,
    armor: [1, 3], los: 4, radius: 0.7, cost: { food: 170, gold: 85 }, time: 25, age: 3, line: 'war_elephant',
    cls: ['cavalry', 'elephant'], bonus: { building: 30 }, trample: { r: 1.1, frac: 0.25 }, castle: true,
    desc: 'Castle unit. Steel-plated war elephant: more hit points, attack and arrow armour.',
  },
  monk: {
    name: 'Monk', icon: '📿', hp: 30, speed: 0.7, atk: 0, range: 9, cd: 2,
    armor: [0, 0], los: 11, radius: 0.3, cost: { gold: 100 }, time: 51, age: 2,
    cls: ['monk'], monk: true,
    desc: 'Heals your units and converts enemy units to your side. Needs to rest between conversions.',
  },
  mangonel: {
    name: 'Mangonel', icon: '☄️', hp: 50, speed: 0.6, atk: 40, range: 7, minRange: 3, cd: 6,
    armor: [0, 6], los: 9, radius: 0.55, cost: { wood: 160, gold: 135 }, time: 46, age: 2,
    cls: ['siege'], ranged: true, splash: 1.1, bonus: { building: 35 },
    desc: 'Hurls a stone that crushes everything where it lands, your own units included. Deadly against massed archers. Cannot shoot units that come too close.',
  },
  ram: {
    name: 'Battering Ram', icon: '🐏', hp: 175, speed: 0.5, atk: 2, range: 0.5, cd: 5,
    armor: [0, 180], los: 3, radius: 0.55, cost: { wood: 160, gold: 75 }, time: 36, age: 2,
    cls: ['siege'], buildingsOnly: true, bonus: { building: 150 }, holds: 4,
    desc: 'Smashes buildings and shrugs off arrows, but melee units break it quickly. Cannot attack units. Up to 4 infantry can ride inside: each makes it faster and hit harder.',
  },
  scorpion: {
    name: 'Scorpion', icon: '🦂', hp: 40, speed: 0.65, atk: 12, range: 7, cd: 3.6,
    armor: [0, 7], los: 9, radius: 0.5, cost: { wood: 75, gold: 75 }, time: 30, age: 2,
    cls: ['siege'], ranged: true, pierce: true, bonus: { building: 3 },
    desc: 'Shoots heavy bolts that go through every enemy in their path. Strong against massed infantry; never hurts your own units.',
  },
  fishing_ship: {
    name: 'Fishing Ship', icon: '⛵', hp: 60, speed: 1.26, atk: 0, range: 0, cd: 2,
    armor: [0, 4], los: 5, radius: 0.5, cost: { wood: 75 }, time: 40,
    cls: ['ship'], naval: true, carry: 15, desc: 'Catches fish and brings it to a Dock.',
  },
};

// Animals (Gaia). Sheep are herdable: they join whichever player's unit or building is
// nearest, and can be stolen. Boar fight back; deer run. Villagers hunt them with a bow,
// then gather food from the carcass.
Object.assign(UNITS, {
  sheep: {
    name: 'Sheep', icon: '🐑', hp: 4, speed: 0.7, atk: 0, range: 0, cd: 2, armor: [0, 0], los: 3, radius: 0.28,
    cost: {}, time: 0, cls: ['animal'], animal: 'herd', food: 100,
    desc: 'Herdable. Walk a unit near it to take it. Villagers butcher it for 100 food.',
  },
  boar: {
    name: 'Wild Boar', icon: '🐗', hp: 60, speed: 0.9, atk: 3, range: 0.4, cd: 2, armor: [0, 0], los: 4, radius: 0.36,
    cost: {}, time: 0, cls: ['animal'], animal: 'boar', food: 340,
    desc: 'Fights back when hunted. Hunt it with several villagers, or lure it to your Town Center. 340 food.',
  },
  deer: {
    name: 'Deer', icon: '🦌', hp: 5, speed: 0.9, atk: 0, range: 0, cd: 2, armor: [0, 0], los: 4, radius: 0.3,
    cost: {}, time: 0, cls: ['animal'], animal: 'deer', food: 140,
    desc: 'Runs when shot. 140 food.',
  },
});
// A villager hunting shoots a bow.
export const HUNT = { atk: 4, range: 3, cd: 1.5 };

export const BUILDINGS = {
  town_center: {
    name: 'Town Center', icon: '🏰', size: 4, hp: 2400, armor: [3, 8], los: 8, pop: 5,
    cost: { wood: 275, stone: 100 }, time: 150, drop: ['food', 'wood', 'gold', 'stone'],
    trains: ['villager'], research: ['feudal_age', 'castle_age', 'imperial_age', 'loom', 'wheelbarrow', 'hand_cart', 'town_watch', 'town_patrol'],
    attack: { atk: 5, range: 7, cd: 2 }, garrison: 15, age: 2,
    desc: 'Trains villagers, accepts all resources and advances your age. Ring the Town Bell (B) to shelter villagers inside: each one adds an arrow.',
  },
  house: {
    name: 'House', icon: '🏠', size: 2, hp: 550, armor: [1, 7], los: 2, pop: 5,
    cost: { wood: 25 }, time: 25, desc: 'Supports 5 population.',
  },
  mill: {
    name: 'Mill', icon: '🌾', size: 2, hp: 600, armor: [1, 7], los: 6,
    cost: { wood: 100 }, time: 35, drop: ['food'], research: ['horse_collar', 'heavy_plow', 'crop_rotation'], farmQueue: true,
    desc: 'Drop-off point for food. Queue farm reseeds here: each costs a farm\'s wood now, and an exhausted farm is replanted by its farmer automatically.',
  },
  lumber_camp: {
    name: 'Lumber Camp', icon: '🪓', size: 2, hp: 600, armor: [1, 7], los: 6,
    cost: { wood: 100 }, time: 35, drop: ['wood'], research: ['double_axe', 'bow_saw', 'two_man_saw'],
    desc: 'Drop-off point for wood.',
  },
  mining_camp: {
    name: 'Mining Camp', icon: '⛏️', size: 2, hp: 600, armor: [1, 7], los: 6,
    cost: { wood: 100 }, time: 35, drop: ['gold', 'stone'], research: ['gold_mining', 'stone_mining', 'gold_shaft_mining', 'stone_shaft_mining'],
    desc: 'Drop-off point for gold and stone.',
  },
  farm: {
    name: 'Farm', icon: '🌱', size: 3, hp: 300, armor: [0, 0], los: 2, farm: true, food: 250,
    cost: { wood: 60 }, time: 15, desc: 'A renewable field. One villager farms it.',
  },
  barracks: {
    name: 'Barracks', icon: '🛡️', size: 3, hp: 1200, armor: [1, 7], los: 5,
    cost: { wood: 175 }, time: 50, trains: ['militia', 'spearman'],
    research: ['men_at_arms_up', 'long_swordsman_up', 'two_handed_up', 'champion_up', 'pikeman_up', 'halberdier_up', 'supplies', 'squires', 'arson', 'gambesons'],
    desc: 'Trains infantry.',
  },
  archery_range: {
    name: 'Archery Range', icon: '🎯', size: 3, hp: 1200, armor: [1, 7], los: 5, age: 1,
    cost: { wood: 175 }, time: 50, trains: ['archer', 'skirmisher'],
    research: ['crossbowman_up', 'arbalester_up', 'elite_skirmisher_up', 'thumb_ring'],
    desc: 'Trains archers and skirmishers.',
  },
  stable: {
    name: 'Stable', icon: '🐴', size: 3, hp: 1200, armor: [1, 7], los: 5, age: 1,
    cost: { wood: 175 }, time: 50, trains: ['scout', 'knight'], desc: 'Trains cavalry.',
  },
  tower: {
    name: 'Watch Tower', icon: '🗼', size: 2, hp: 900, armor: [2, 7], los: 10, age: 1,
    cost: { wood: 50, stone: 125 }, time: 80, attack: { atk: 6, range: 8, cd: 2 }, garrison: 5,
    desc: 'Shoots arrows at nearby enemies. Units inside add an arrow each.',
  },
  dock: {
    name: 'Dock', icon: '⚓', size: 3, hp: 1800, armor: [1, 7], los: 6, dock: true,
    cost: { wood: 150 }, time: 35, drop: ['food'], trains: ['fishing_ship'], research: ['gillnets'],
    desc: 'Built on water at the shore. Trains Fishing Ships, which bring their catch here.',
  },
  blacksmith: {
    name: 'Blacksmith', icon: '⚒️', size: 3, hp: 1800, armor: [1, 7], los: 6, age: 1,
    cost: { wood: 150 }, time: 40, research: ['forging', 'iron_casting', 'blast_furnace', 'fletching', 'bodkin_arrow', 'bracer', 'scale_mail', 'chain_mail', 'plate_mail', 'scale_barding', 'barding', 'plate_barding', 'padded_archer_armor', 'leather_archer_armor', 'ring_archer_armor'],
    desc: 'Researches attack and armour upgrades for infantry, archers and cavalry.',
  },
  market: {
    name: 'Market', icon: '⚖️', size: 4, hp: 2100, armor: [1, 7], los: 6, age: 1, market: true,
    cost: { wood: 175 }, time: 60, research: ['guilds'],
    desc: 'Buy and sell food, wood and stone for gold, 100 at a time. Every trade moves the price.',
  },
  university: {
    name: 'University', icon: '📜', size: 3, hp: 2100, armor: [1, 7], los: 6, age: 2,
    cost: { wood: 200 }, time: 60, research: ['masonry', 'treadmill_crane', 'chemistry'],
    desc: 'Researches building and engineering technologies.',
  },
  castle: {
    name: 'Castle', icon: '🏯', size: 4, hp: 4800, armor: [8, 11], los: 11, age: 2,
    cost: { stone: 650 }, time: 200, attack: { atk: 11, range: 8, cd: 2, arrows: 5 }, garrison: 20,
    trains: ['war_elephant'], research: ['elite_war_elephant_up'],
    desc: 'A stone fortress. Looses a volley of arrows, more with units garrisoned inside.',
  },
  outpost: {
    name: 'Outpost', icon: '🔥', size: 1, hp: 500, armor: [0, 0], los: 10,
    cost: { wood: 25, stone: 5 }, time: 15, desc: 'A cheap lookout with a long line of sight. It cannot attack.',
  },
  palisade_wall: {
    name: 'Palisade Wall', icon: '🪵', size: 1, hp: 250, armor: [2, 5], los: 2, wall: true,
    cost: { wood: 3 }, time: 7, desc: 'Sharpened stakes that block the way. Drag to lay a line of wall (3 wood a segment).',
  },
  palisade_gate: {
    name: 'Palisade Gate', icon: '🚪', size: 1, hp: 400, armor: [2, 5], los: 3, wall: true, gate: true,
    cost: { wood: 30 }, time: 30, desc: 'A gap in your wall that your own units can walk through; enemies cannot.',
  },
  monastery: {
    name: 'Monastery', icon: '⛪', size: 3, hp: 2100, armor: [3, 7], los: 6, age: 2,
    cost: { wood: 175 }, time: 40, trains: ['monk'], desc: 'Trains monks.',
  },
  siege_workshop: {
    name: 'Siege Workshop', icon: '🛠️', size: 3, hp: 2100, armor: [1, 7], los: 6, age: 2,
    cost: { wood: 200 }, time: 40, trains: ['ram', 'mangonel', 'scorpion'], desc: 'Builds battering rams, mangonels and scorpions.',
  },
};

// Classic (Age of Empires II style) hotkeys: a key is a letter from the name.
// Villagers: B opens the build page and the second key picks the building (B Z = lumber camp, B B = barracks).
// Every building has its own letter, so economic and military share one page (economic on top).
export const BUILD_MENU = {
  eco: [['house', 'H'], ['mill', 'M'], ['lumber_camp', 'Z'], ['mining_camp', 'G'], ['farm', 'F'],
    ['dock', 'D'], ['blacksmith', 'S'], ['market', 'R'], ['university', 'U'], ['town_center', 'N']],
  mil: [['barracks', 'B'], ['archery_range', 'A'], ['stable', 'L'], ['siege_workshop', 'K'], ['monastery', 'Y'],
    ['tower', 'T'], ['castle', 'C'], ['outpost', 'O'], ['palisade_wall', 'W'], ['palisade_gate', 'E']],
};
export const BUILD_KEY = 'B';
export const BUILD_LIST = [...BUILD_MENU.eco, ...BUILD_MENU.mil];
// Train hotkeys: C for a building's first unit, S for its second (shift = 5 at once).
export const TRAIN_KEYS = ['C', 'S', 'V', 'X'];
export const TECH_KEYS = {
  feudal_age: 'A', castle_age: 'A', imperial_age: 'A', loom: 'L', wheelbarrow: 'W', hand_cart: 'R', gillnets: 'G', town_watch: 'T', town_patrol: 'T', guilds: 'U', double_axe: 'D', bow_saw: 'B', two_man_saw: 'T', horse_collar: 'C', heavy_plow: 'P', crop_rotation: 'R', gold_mining: 'G', gold_shaft_mining: 'G', stone_mining: 'S', stone_shaft_mining: 'S',
  // Blacksmith: one key per line (only the next step of each line is on offer)
  forging: 'F', iron_casting: 'F', blast_furnace: 'F', fletching: 'T', bodkin_arrow: 'T', bracer: 'T',
  scale_mail: 'C', chain_mail: 'C', plate_mail: 'C', scale_barding: 'R', barding: 'R', plate_barding: 'R',
  padded_archer_armor: 'P', leather_archer_armor: 'P', ring_archer_armor: 'P',
  masonry: 'M', treadmill_crane: 'T', chemistry: 'C',
  men_at_arms_up: 'E', long_swordsman_up: 'E', two_handed_up: 'E', champion_up: 'E', pikeman_up: 'P', halberdier_up: 'P',
  supplies: 'U', squires: 'Q', arson: 'R', gambesons: 'G',
  crossbowman_up: 'E', arbalester_up: 'E', elite_skirmisher_up: 'P', thumb_ring: 'T',
  elite_war_elephant_up: 'E',
};

// What the Blacksmith adds to a unit of classes cls, for an owner with techs has(t): attack for
// infantry and cavalry, and melee / pierce armour for infantry, cavalry and foot archers.
export function smithBonus(cls, has) {
  let atk = 0, melee = 0, pierce = 0;
  const line = (techs, p3) => { for (const [i, t] of techs.entries()) if (has(t)) { melee += 1; pierce += i === 2 ? p3 : 1; } };
  if (cls.includes('infantry') || cls.includes('cavalry')) atk += (has('forging') ? 1 : 0) + (has('iron_casting') ? 1 : 0) + (has('blast_furnace') ? 2 : 0);
  if (cls.includes('infantry')) line(['scale_mail', 'chain_mail', 'plate_mail'], 2);
  if (cls.includes('cavalry')) line(['scale_barding', 'barding', 'plate_barding'], 2);
  if (cls.includes('archer')) line(['padded_archer_armor', 'leather_archer_armor', 'ring_archer_armor'], 2);
  return { atk, melee, pierce };
}

// Line of sight of a unit or building type for an owner in a given age, with the owner's
// technologies (has(tech)). Scout Cavalry, as in the original, sees 2 tiles farther in the Feudal
// Age and 2 more in the Castle Age; Town Watch and Town Patrol give every building +4 each.
export function losOf(type, age = 0, has = () => false) {
  const d = UNITS[type] || BUILDINGS[type];
  if (!d) return 4;
  let r = (d.los || 4) + (d.losPerAge ? d.losPerAge * Math.min(age, 2) : 0);
  if (BUILDINGS[type]) r += (has('town_watch') ? 4 : 0) + (has('town_patrol') ? 4 : 0);
  return r;
}
// The Market's commission on each trade: 30%, or 15% with Guilds
export const marketCommission = (has) => (has('guilds') ? 0.15 : 0.3);

// Advancing an age, as in the original: two finished buildings of the age you are in (houses,
// farms, walls and towers do not count), or for the Imperial Age a Castle on its own.
export const AGE_BUILDINGS = {
  1: ['barracks', 'mill', 'lumber_camp', 'mining_camp', 'dock'],
  2: ['archery_range', 'stable', 'blacksmith', 'market'],
  3: ['university', 'monastery', 'siege_workshop', 'castle'],
};
// count(type) -> how many finished buildings of that type the player has
export function ageRequirement(advance, count) {
  const list = AGE_BUILDINGS[advance] || [];
  const have = list.reduce((n, t) => n + count(t) * (t === 'castle' ? 2 : 1), 0);
  return { ok: have >= 2, have: Math.min(have, 2), list };
}

export const RESOURCES = {
  tree: { name: 'Tree', icon: '🌲', res: 'wood', amount: 100 },
  berry: { name: 'Berry Bush', icon: '🍇', res: 'food', amount: 125 },
  gold: { name: 'Gold Mine', icon: '<span class="gold-ic">🪙</span>', res: 'gold', amount: 800 },
  stone: { name: 'Stone Mine', icon: '🪨', res: 'stone', amount: 350 },
  carcass: { name: 'Carcass', icon: '🍖', res: 'food', amount: 100 },
  fish: { name: 'Fish', icon: '🐟', res: 'food', amount: 200, water: true },
};

// Gather rates per game second, as in the original Age of Empires II: The Conquerors (food is
// foraging berries; shepherds butcher sheep, hunters deer and boar). The game clock runs at the
// original's standard 1.5x speed, so gathering keeps the original's real-time pace too.
export const GATHER_RATE = { wood: 0.39, food: 0.31, farm: 0.33, shepherd: 0.33, hunt: 0.41, fish: 0.45, gold: 0.38, stone: 0.36 };
// Every worker gathers, builds and repairs this much faster than the base rates above and the
// building times (one villager at 1x would take time / WORK_SPEED).
export const WORK_SPEED = 1;
export const BUILD_RATE = WORK_SPEED; // seconds of build time contributed per second per villager

export const TECHS = {
  // Ages: each advance sets the player's age to `advance`; only the next one is offered.
  feudal_age: {
    name: 'Advance to Feudal Age', icon: '🏯', cost: { food: 500 }, time: 130, advance: 1,
    desc: 'Needs 2 finished Dark Age buildings (Barracks, Mill, Lumber Camp, Mining Camp, Dock). Unlocks Men-at-Arms, Spearmen, the Archery Range (Archers, Skirmishers), the Stable (Scout Cavalry), the Blacksmith, the Market and the Watch Tower.',
  },
  castle_age: {
    name: 'Advance to Castle Age', icon: '🏰', cost: { food: 800, gold: 200 }, time: 160, age: 1, advance: 2,
    desc: 'Needs 2 finished Feudal Age buildings (Archery Range, Stable, Blacksmith, Market). Unlocks the Knight, the Monastery (Monks), the Siege Workshop (Mangonel, Battering Ram), the University, the Castle and more Town Centers.',
  },
  imperial_age: {
    name: 'Advance to Imperial Age', icon: '👑', cost: { food: 1000, gold: 800 }, time: 190, age: 2, advance: 3,
    desc: 'Needs 2 finished Castle Age buildings (University, Monastery, Siege Workshop) or a Castle. Unlocks Blast Furnace, Bracer and Chemistry.',
  },
  loom: {
    name: 'Loom', icon: '🧶', cost: { gold: 50 }, time: 25,
    desc: 'Villagers +15 HP, +1 melee armour and +2 pierce armour.',
  },
  town_watch: {
    name: 'Town Watch', icon: '🔭', cost: { food: 75 }, time: 25, age: 1,
    desc: 'All your buildings see 4 tiles farther.',
  },
  town_patrol: {
    name: 'Town Patrol', icon: '🏮', cost: { food: 300, gold: 100 }, time: 40, age: 2, req: 'town_watch',
    desc: 'All your buildings see a further 4 tiles.',
  },
  guilds: {
    name: 'Guilds', icon: '📜', cost: { food: 300, gold: 200 }, time: 50, age: 2,
    desc: 'The Market takes half the commission: buying costs the price plus 15% and selling pays the price less 15% (was 30%).',
  },
  hand_cart: {
    name: 'Hand Cart', icon: '🛞', cost: { food: 300, wood: 200 }, time: 55, age: 2, req: 'wheelbarrow',
    desc: 'Villagers move a further 10% faster and carry 2 more.',
  },
  gillnets: {
    name: 'Gillnets', icon: '🎣', cost: { food: 150, wood: 200 }, time: 45, age: 2,
    desc: 'Fishing Ships work 15% faster.',
  },
  wheelbarrow: {
    name: 'Wheelbarrow', icon: '🛒', cost: { food: 175, wood: 50 }, time: 75,
    desc: 'Villagers move 10% faster and carry 3 more.',
  },
  // Lumber Camp: each makes woodcutters faster (they multiply)
  double_axe: {
    name: 'Double-Bit Axe', icon: '🪓', cost: { food: 100, wood: 50 }, time: 25, age: 1, rate: { wood: 0.2 },
    desc: 'A double-edged axe: villagers chop wood 20% faster. One of the most valuable early economic upgrades.',
  },
  bow_saw: {
    name: 'Bow Saw', icon: '🪚', cost: { food: 150, wood: 100 }, time: 50, age: 2, req: 'double_axe', rate: { wood: 0.2 },
    desc: 'More sophisticated cutting tools: villagers chop wood 20% faster.',
  },
  two_man_saw: {
    name: 'Two-Man Saw', icon: '🪵', cost: { food: 300, wood: 200 }, time: 100, age: 3, req: 'bow_saw', rate: { wood: 0.1 },
    desc: 'The final woodcutting improvement: villagers chop wood 10% faster. Does not need two villagers to work together.',
  },
  // Mill: each adds food to farms planted or reseeded afterwards
  horse_collar: {
    name: 'Horse Collar', icon: '🐴', cost: { food: 75, wood: 75 }, time: 20, age: 1, farmFood: 75,
    desc: 'Farms contain +75 food.',
  },
  heavy_plow: {
    name: 'Heavy Plow', icon: '⚒️', cost: { food: 125, wood: 125 }, time: 40, age: 2, req: 'horse_collar', farmFood: 125,
    desc: 'Farms contain +125 food; farmers carry +1 food.',
  },
  crop_rotation: {
    name: 'Crop Rotation', icon: '🌾', cost: { food: 250, wood: 250 }, time: 70, age: 3, req: 'heavy_plow', farmFood: 175,
    desc: 'Farms contain +175 food.',
  },
  // Mining Camp: a gold line and a stone line (Definitive Edition costs); nothing more in Imperial
  gold_mining: {
    name: 'Gold Mining', icon: '⛏️', cost: { food: 100, wood: 75 }, time: 30, age: 1, rate: { gold: 0.15 },
    desc: 'Improved mining tools: villagers mine gold 15% faster.',
  },
  stone_mining: {
    name: 'Stone Mining', icon: '🪨', cost: { food: 100, wood: 75 }, time: 30, age: 1, rate: { stone: 0.15 },
    desc: 'Improved stone extraction tools: villagers mine stone 15% faster.',
  },
  gold_shaft_mining: {
    name: 'Gold Shaft Mining', icon: '⚒️', cost: { food: 200, wood: 100 }, time: 75, age: 2, req: 'gold_mining', rate: { gold: 0.15 },
    desc: 'More advanced mining techniques: villagers mine gold a further 15% faster.',
  },
  stone_shaft_mining: {
    name: 'Stone Shaft Mining', icon: '🏔️', cost: { food: 200, wood: 100 }, time: 75, age: 2, req: 'stone_mining', rate: { stone: 0.15 },
    desc: 'Advanced quarrying techniques: villagers mine stone a further 15% faster.',
  },
  // Blacksmith, as in the original: five lines of three, one step per age (Feudal, Castle, Imperial)
  forging: {
    name: 'Forging', icon: '🔨', cost: { food: 150 }, time: 50, age: 1,
    desc: 'Infantry and cavalry get +1 attack.',
  },
  iron_casting: {
    name: 'Iron Casting', icon: '🔨', cost: { food: 220, gold: 120 }, time: 75, age: 2, req: 'forging',
    desc: 'Infantry and cavalry get a further +1 attack.',
  },
  blast_furnace: {
    name: 'Blast Furnace', icon: '🔥', cost: { food: 275, gold: 225 }, time: 100, age: 3, req: 'iron_casting',
    desc: 'Infantry and cavalry get a further +2 attack.',
  },
  fletching: {
    name: 'Fletching', icon: '🪶', cost: { food: 100, gold: 50 }, time: 30, age: 1,
    desc: 'Archers and towers get +1 attack and +1 range.',
  },
  bodkin_arrow: {
    name: 'Bodkin Arrow', icon: '🎯', cost: { food: 200, gold: 100 }, time: 35, age: 2, req: 'fletching',
    desc: 'Archers and towers get a further +1 attack and +1 range.',
  },
  scale_mail: {
    name: 'Scale Mail Armor', icon: '🛡️', cost: { food: 100 }, time: 40, age: 1,
    desc: 'Infantry get +1 armour against melee and +1 against arrows.',
  },
  chain_mail: {
    name: 'Chain Mail Armor', icon: '⛓️', cost: { food: 200, gold: 100 }, time: 55, age: 2, req: 'scale_mail',
    desc: 'Infantry get a further +1 armour against melee and +1 against arrows.',
  },
  plate_mail: {
    name: 'Plate Mail Armor', icon: '🛡️', cost: { food: 300, gold: 150 }, time: 70, age: 3, req: 'chain_mail',
    desc: 'Infantry get a further +1 armour against melee and +2 against arrows.',
  },
  scale_barding: {
    name: 'Scale Barding Armor', icon: '🐴', cost: { food: 150 }, time: 45, age: 1,
    desc: 'Cavalry get +1 armour against melee and +1 against arrows.',
  },
  barding: {
    name: 'Chain Barding Armor', icon: '🛡️', cost: { food: 250, gold: 150 }, time: 60, age: 2, req: 'scale_barding',
    desc: 'Cavalry get a further +1 armour against melee and +1 against arrows.',
  },
  plate_barding: {
    name: 'Plate Barding Armor', icon: '🐴', cost: { food: 350, gold: 200 }, time: 75, age: 3, req: 'barding',
    desc: 'Cavalry get a further +1 armour against melee and +2 against arrows.',
  },
  padded_archer_armor: {
    name: 'Padded Archer Armor', icon: '🧥', cost: { food: 100 }, time: 40, age: 1,
    desc: 'Archers and skirmishers get +1 armour against melee and +1 against arrows.',
  },
  leather_archer_armor: {
    name: 'Leather Archer Armor', icon: '🧥', cost: { food: 150, gold: 150 }, time: 55, age: 2, req: 'padded_archer_armor',
    desc: 'Archers and skirmishers get a further +1 armour against melee and +1 against arrows.',
  },
  ring_archer_armor: {
    name: 'Ring Archer Armor', icon: '🧥', cost: { food: 250, gold: 250 }, time: 70, age: 3, req: 'leather_archer_armor',
    desc: 'Archers and skirmishers get a further +1 armour against melee and +2 against arrows.',
  },
  // Barracks unit upgrades: each turns every unit of the line, in the field too, into the next one
  men_at_arms_up: {
    name: 'Men-at-Arms', icon: '⚔️', cost: { food: 100, gold: 40 }, time: 40, age: 1, upgrade: ['militia', 'men_at_arms'],
    desc: 'Upgrades Militia to Men-at-Arms: +2 attack, +5 hit points.',
  },
  long_swordsman_up: {
    name: 'Long Swordsman', icon: '⚔️', cost: { food: 200, gold: 65 }, time: 45, age: 2, upgrade: ['men_at_arms', 'long_swordsman'], req: 'men_at_arms_up',
    desc: 'Upgrades Men-at-Arms to Long Swordsmen: +3 attack, +15 hit points.',
  },
  two_handed_up: {
    name: 'Two-Handed Swordsman', icon: '🤺', cost: { food: 300, gold: 100 }, time: 75, age: 3, upgrade: ['long_swordsman', 'two_handed_swordsman'], req: 'long_swordsman_up',
    desc: 'Upgrades Long Swordsmen to Two-Handed Swordsmen: +3 attack, faster.',
  },
  champion_up: {
    name: 'Champion', icon: '🏆', cost: { food: 750, gold: 350 }, time: 100, age: 3, upgrade: ['two_handed_swordsman', 'champion'], req: 'two_handed_up',
    desc: 'Upgrades Two-Handed Swordsmen to Champions: +1 attack, +10 hit points, +1 melee armour.',
  },
  pikeman_up: {
    name: 'Pikeman', icon: '🔱', cost: { food: 215, gold: 90 }, time: 45, age: 2, upgrade: ['spearman', 'pikeman'],
    desc: 'Upgrades Spearmen to Pikemen: +10 hit points, much more damage against cavalry.',
  },
  halberdier_up: {
    name: 'Halberdier', icon: '🪓', cost: { food: 300, gold: 600 }, time: 50, age: 3, upgrade: ['pikeman', 'halberdier'], req: 'pikeman_up',
    desc: 'Upgrades Pikemen to Halberdiers: +2 attack, +5 hit points, even more against cavalry.',
  },
  // Archery Range unit upgrades
  crossbowman_up: {
    name: 'Crossbowman', icon: '🎯', cost: { food: 125, gold: 75 }, time: 35, age: 2, upgrade: ['archer', 'crossbowman'],
    desc: 'Upgrades Archers to Crossbowmen: +1 attack, +1 range, +5 hit points, faster to train.',
  },
  arbalester_up: {
    name: 'Arbalester', icon: '🎯', cost: { food: 350, gold: 300 }, time: 50, age: 3, upgrade: ['crossbowman', 'arbalester'], req: 'crossbowman_up',
    desc: 'Upgrades Crossbowmen to Arbalesters: +1 attack, +5 hit points, +1 pierce armour.',
  },
  elite_skirmisher_up: {
    name: 'Elite Skirmisher', icon: '🪃', cost: { wood: 230, gold: 130 }, time: 50, age: 2, upgrade: ['skirmisher', 'elite_skirmisher'],
    desc: 'Upgrades Skirmishers to Elite Skirmishers: +1 attack, +1 range, +5 hit points, +1 pierce armour.',
  },
  elite_war_elephant_up: {
    name: 'Elite War Elephant', icon: '🐘', cost: { food: 1100, gold: 900 }, time: 75, age: 3, upgrade: ['war_elephant', 'elite_war_elephant'],
    desc: 'Upgrades War Elephants to Elite War Elephants: 600 hit points, +5 attack, +1 pierce armour, steel armour.',
  },
  thumb_ring: {
    name: 'Thumb Ring', icon: '💍', cost: { food: 300, wood: 250 }, time: 45, age: 2,
    desc: 'Archer-line and skirmisher-line units shoot 15% faster and never miss.',
  },
  supplies: {
    name: 'Supplies', icon: '🥖', cost: { food: 150, gold: 100 }, time: 35, age: 1,
    desc: 'The swordsman line costs 15 less food.',
  },
  squires: {
    name: 'Squires', icon: '👢', cost: { food: 200 }, time: 40, age: 2,
    desc: 'Infantry move 10% faster.',
  },
  arson: {
    name: 'Arson', icon: '🔥', cost: { food: 150, gold: 50 }, time: 25, age: 2,
    desc: 'Infantry do +2 damage to buildings.',
  },
  gambesons: {
    name: 'Gambesons', icon: '🧥', cost: { food: 100, gold: 50 }, time: 40, age: 2,
    desc: 'The swordsman line gets +1 armour against arrows.',
  },
  masonry: {
    name: 'Masonry', icon: '🧱', cost: { wood: 175, stone: 150 }, time: 50, age: 2,
    desc: 'Buildings get +10% hit points and +1 armour against melee and arrows.',
  },
  treadmill_crane: {
    name: 'Treadmill Crane', icon: '🏗️', cost: { wood: 300, stone: 200 }, time: 40, age: 2,
    desc: 'Villagers construct buildings 20% faster.',
  },
  chemistry: {
    name: 'Chemistry', icon: '⚗️', cost: { food: 300, gold: 200 }, time: 100, age: 3,
    desc: 'Archers, towers, castles, town centers and mangonels get +1 attack.',
  },
  bracer: {
    name: 'Bracer', icon: '🏹', cost: { food: 300, gold: 200 }, time: 40, age: 3, req: 'bodkin_arrow',
    desc: 'Archers and towers get a further +1 attack and +1 range.',
  },
};

export function typeKind(type) {
  if (UNITS[type]) return 'unit';
  if (BUILDINGS[type]) return 'building';
  return 'resource';
}

export function defOf(type) {
  return UNITS[type] || BUILDINGS[type] || RESOURCES[type];
}

export function canAfford(res, cost) {
  for (const k in cost) if ((res[k] || 0) < cost[k]) return false;
  return true;
}

export function costText(cost) {
  const icons = { food: '🍖', wood: '🪵', gold: '<span class="gold-ic">🪙</span>', stone: '🪨' };
  return Object.entries(cost).map(([k, v]) => `${icons[k]} ${v} ${k}`).join(' · ');
}

// ---------- unit lines (Militia -> ... -> Champion, Spearman -> Pikeman -> Halberdier) ----------
// UPGRADE_OF[type] = { tech, to }: the research that turns `type` into the next unit of its line.
export const UPGRADE_OF = {};
for (const [tech, td] of Object.entries(TECHS)) if (td.upgrade) UPGRADE_OF[td.upgrade[0]] = { tech, to: td.upgrade[1] };
const BASE_OF = {};
for (const [t, u] of Object.entries(UNITS)) if (u.line) BASE_OF[t] = u.line;
// the unit a building trains for a line, given which techs the player has (has: tech => bool)
export function currentType(type, has) {
  let t = BASE_OF[type] || type;
  for (let u = UPGRADE_OF[t]; u && has(u.tech); u = UPGRADE_OF[t]) t = u.to;
  return t;
}
export function baseType(type) { return BASE_OF[type] || type; }
// what a unit costs to train, after Supplies
export function unitCost(type, has) {
  const c = { ...UNITS[type].cost };
  if (UNITS[type].line === 'militia' && has('supplies')) c.food -= 15;
  return c;
}
