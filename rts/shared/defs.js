// Game rules shared by the server simulation and the browser client.

export const TICK_RATE = 20;
export const DT = 1 / TICK_RATE;
export const SNAP_EVERY = 2; // a snapshot every 2 ticks = 10 per second
export const MAX_POP = 200;
export const MAX_QUEUE = 5;

export const RES = ['food', 'wood', 'gold', 'stone'];
export const START_RES = { food: 200, wood: 200, gold: 100, stone: 150 };

export const AGES = ['Dark Age', 'Feudal Age', 'Castle Age', 'Imperial Age'];

export const PLAYER_COLORS = ['#2f6fe0', '#d23a32', '#e3b72a', '#3aa655'];

// armor: [melee, pierce]
// Training times are in game seconds (1x speed), after the classic RTS reference values.
export const UNITS = {
  villager: {
    name: 'Villager', icon: '🧑‍🌾', hp: 25, speed: 2.4, atk: 3, range: 0.4, cd: 1.5,
    armor: [0, 0], los: 6, radius: 0.3, cost: { food: 50 }, time: 25, cls: ['villager'],
    carry: 10, desc: 'Gathers resources and constructs buildings.',
  },
  militia: {
    name: 'Militia', icon: '🗡️', hp: 40, speed: 2.1, atk: 4, range: 0.4, cd: 1.6,
    armor: [0, 1], los: 6, radius: 0.3, cost: { food: 60, gold: 20 }, time: 21,
    cls: ['infantry'], bonus: { building: 2 }, desc: 'Basic Dark Age swordsman.',
  },
  men_at_arms: {
    name: 'Men-at-Arms', icon: '⚔️', hp: 45, speed: 2.1, atk: 6, range: 0.4, cd: 1.5,
    armor: [0, 1], los: 6, radius: 0.32, cost: { food: 60, gold: 20 }, time: 21, age: 1,
    cls: ['infantry'], bonus: { building: 4 }, desc: 'Armoured swordsman. Good against infantry and buildings.',
  },
  spearman: {
    name: 'Spearman', icon: '🔱', hp: 45, speed: 2.3, atk: 4, range: 0.6, cd: 1.6,
    armor: [0, 0], los: 6, radius: 0.3, cost: { food: 35, wood: 25 }, time: 22, age: 1,
    cls: ['infantry', 'spear'], bonus: { cavalry: 14 }, desc: 'Cheap infantry that counters cavalry.',
  },
  archer: {
    name: 'Archer', icon: '🏹', hp: 30, speed: 2.2, atk: 5, range: 6, cd: 1.8,
    armor: [0, 0], los: 8, radius: 0.3, cost: { wood: 25, gold: 45 }, time: 35, age: 1,
    cls: ['archer'], ranged: true, bonus: { infantry: 1 }, desc: 'Ranged unit. Strong against infantry.',
  },
  skirmisher: {
    name: 'Skirmisher', icon: '🪃', hp: 30, speed: 2.3, atk: 2, range: 4, cd: 2.2,
    armor: [0, 3], los: 7, radius: 0.3, cost: { food: 25, wood: 35 }, time: 22, age: 1,
    cls: ['archer'], ranged: true, bonus: { archer: 3, spear: 3 },
    desc: 'Cheap javelin thrower with thick padding against arrows. Counters archers.',
  },
  scout: {
    name: 'Scout Cavalry', icon: '🏇', hp: 45, speed: 4.2, atk: 3, range: 0.5, cd: 2,
    armor: [0, 2], los: 10, radius: 0.45, cost: { food: 80 }, time: 30, age: 1,
    cls: ['cavalry'], desc: 'Very fast rider with a wide view. Explores the map; weak in battle.',
  },
  knight: {
    name: 'Knight', icon: '🐎', hp: 110, speed: 3.4, atk: 10, range: 0.5, cd: 1.6,
    armor: [2, 2], los: 7, radius: 0.48, cost: { food: 60, gold: 75 }, time: 30, age: 2,
    cls: ['cavalry'], bonus: { archer: 4 }, desc: 'Fast, heavy cavalry. Hunts archers.',
  },
  monk: {
    name: 'Monk', icon: '📿', hp: 30, speed: 1.9, atk: 0, range: 7, cd: 2,
    armor: [0, 0], los: 9, radius: 0.3, cost: { gold: 100 }, time: 51, age: 2,
    cls: ['monk'], monk: true,
    desc: 'Heals your units and converts enemy units to your side. Needs to rest between conversions.',
  },
  mangonel: {
    name: 'Mangonel', icon: '☄️', hp: 50, speed: 1.4, atk: 16, range: 7, minRange: 3, cd: 6,
    armor: [0, 6], los: 9, radius: 0.55, cost: { wood: 160, gold: 135 }, time: 46, age: 2,
    cls: ['siege'], ranged: true, splash: 1.1, bonus: { building: 20 },
    desc: 'Hurls a stone that hits everything where it lands. Cannot shoot units that come too close.',
  },
  ram: {
    name: 'Battering Ram', icon: '🐏', hp: 175, speed: 1.3, atk: 2, range: 0.5, cd: 5,
    armor: [0, 50], los: 5, radius: 0.55, cost: { wood: 160, gold: 75 }, time: 36, age: 2,
    cls: ['siege'], buildingsOnly: true, bonus: { building: 125 },
    desc: 'Smashes buildings and shrugs off arrows. Cannot attack units.',
  },
  fishing_ship: {
    name: 'Fishing Ship', icon: '⛵', hp: 60, speed: 2.8, atk: 0, range: 0, cd: 2,
    armor: [0, 4], los: 6, radius: 0.5, cost: { wood: 75 }, time: 40,
    cls: ['ship'], naval: true, carry: 15, desc: 'Catches fish and brings it to a Dock.',
  },
};

// Animals (Gaia). Sheep are herdable: they join whichever player's unit or building is
// nearest, and can be stolen. Boar fight back; deer run. Villagers hunt them with a bow,
// then gather food from the carcass.
Object.assign(UNITS, {
  sheep: {
    name: 'Sheep', icon: '🐑', hp: 4, speed: 0.9, atk: 0, range: 0, cd: 2, armor: [0, 0], los: 3, radius: 0.28,
    cost: {}, time: 0, cls: ['animal'], animal: 'herd', food: 100,
    desc: 'Herdable. Walk a unit near it to take it. Villagers butcher it for 100 food.',
  },
  boar: {
    name: 'Wild Boar', icon: '🐗', hp: 60, speed: 2.2, atk: 3, range: 0.4, cd: 2, armor: [0, 0], los: 4, radius: 0.36,
    cost: {}, time: 0, cls: ['animal'], animal: 'boar', food: 300,
    desc: 'Fights back when hunted. Hunt it with several villagers, or lure it to your Town Center. 300 food.',
  },
  deer: {
    name: 'Deer', icon: '🦌', hp: 5, speed: 2.6, atk: 0, range: 0, cd: 2, armor: [0, 0], los: 4, radius: 0.3,
    cost: {}, time: 0, cls: ['animal'], animal: 'deer', food: 140,
    desc: 'Runs when shot. 140 food.',
  },
});
// A villager hunting shoots a bow.
export const HUNT = { atk: 4, range: 3, cd: 1.5 };

export const BUILDINGS = {
  town_center: {
    name: 'Town Center', icon: '🏰', size: 4, hp: 2400, armor: [3, 8], los: 9, pop: 5,
    cost: { wood: 275, stone: 100 }, time: 120, drop: ['food', 'wood', 'gold', 'stone'],
    trains: ['villager'], research: ['feudal_age', 'castle_age', 'imperial_age', 'wheelbarrow'],
    attack: { atk: 5, range: 7, cd: 2 }, garrison: 15, buildable: false,
    desc: 'Trains villagers, accepts all resources and advances your age. Ring the Town Bell (B) to shelter villagers inside: each one adds an arrow.',
  },
  house: {
    name: 'House', icon: '🏠', size: 2, hp: 550, armor: [1, 7], los: 3, pop: 5,
    cost: { wood: 25 }, time: 25, desc: 'Supports 5 population.',
  },
  mill: {
    name: 'Mill', icon: '🌾', size: 2, hp: 600, armor: [1, 7], los: 4,
    cost: { wood: 100 }, time: 35, drop: ['food'], research: ['crop_rotation'],
    desc: 'Drop-off point for food.',
  },
  lumber_camp: {
    name: 'Lumber Camp', icon: '🪓', size: 2, hp: 600, armor: [1, 7], los: 4,
    cost: { wood: 100 }, time: 35, drop: ['wood'], research: ['double_axe'],
    desc: 'Drop-off point for wood.',
  },
  mining_camp: {
    name: 'Mining Camp', icon: '⛏️', size: 2, hp: 600, armor: [1, 7], los: 4,
    cost: { wood: 100 }, time: 35, drop: ['gold', 'stone'], research: ['gold_mining'],
    desc: 'Drop-off point for gold and stone.',
  },
  farm: {
    name: 'Farm', icon: '🌱', size: 3, hp: 300, armor: [0, 0], los: 2, farm: true, food: 250,
    cost: { wood: 60 }, time: 15, desc: 'A renewable field. One villager farms it.',
  },
  barracks: {
    name: 'Barracks', icon: '🛡️', size: 3, hp: 1200, armor: [1, 7], los: 5,
    cost: { wood: 175 }, time: 50, trains: ['militia', 'men_at_arms', 'spearman'], research: ['forging', 'chain_mail', 'blast_furnace'],
    desc: 'Trains infantry.',
  },
  archery_range: {
    name: 'Archery Range', icon: '🎯', size: 3, hp: 1200, armor: [1, 7], los: 5, age: 1,
    cost: { wood: 175 }, time: 30, trains: ['archer', 'skirmisher'], research: ['fletching', 'bodkin_arrow', 'bracer'],
    desc: 'Trains archers and skirmishers.',
  },
  stable: {
    name: 'Stable', icon: '🐴', size: 3, hp: 1200, armor: [1, 7], los: 5, age: 1,
    cost: { wood: 175 }, time: 30, trains: ['scout', 'knight'], research: ['barding'], desc: 'Trains cavalry.',
  },
  tower: {
    name: 'Watch Tower', icon: '🗼', size: 2, hp: 900, armor: [2, 7], los: 10, age: 1,
    cost: { wood: 50, stone: 125 }, time: 40, attack: { atk: 6, range: 8, cd: 2 }, garrison: 5,
    desc: 'Shoots arrows at nearby enemies. Units inside add an arrow each.',
  },
  dock: {
    name: 'Dock', icon: '⚓', size: 3, hp: 1800, armor: [1, 7], los: 6, dock: true,
    cost: { wood: 150 }, time: 35, drop: ['food'], trains: ['fishing_ship'],
    desc: 'Built on water at the shore. Trains Fishing Ships, which bring their catch here.',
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
    cost: { wood: 200 }, time: 40, trains: ['mangonel', 'ram'], desc: 'Builds mangonels and battering rams.',
  },
};

// Classic (Age of Empires II style) hotkeys: a key is a letter from the name.
// Villagers: B opens one build page with every building; the second key picks it (B Z = lumber camp).
// Row 1 economy, row 2 military, row 3 dock, tower, outpost and walls.
export const BUILD_MENU = {
  eco: [['house', 'H'], ['mill', 'M'], ['lumber_camp', 'Z'], ['mining_camp', 'G'], ['farm', 'F']],
  mil: [['barracks', 'B'], ['archery_range', 'A'], ['stable', 'L'], ['siege_workshop', 'K'], ['monastery', 'Y']],
  more: [['dock', 'D'], ['tower', 'T'], ['outpost', 'O'], ['palisade_wall', 'W'], ['palisade_gate', 'E']],
};
// Train hotkeys: C for a building's first unit, S for its second (shift = 5 at once).
export const TRAIN_KEYS = ['C', 'S', 'V', 'X'];
export const TECH_KEYS = {
  feudal_age: 'A', castle_age: 'A', imperial_age: 'A', wheelbarrow: 'W', double_axe: 'D', crop_rotation: 'C', gold_mining: 'D',
  forging: 'F', fletching: 'F', chain_mail: 'R', bodkin_arrow: 'R', barding: 'R', blast_furnace: 'U', bracer: 'U',
};

export const RESOURCES = {
  tree: { name: 'Tree', icon: '🌲', res: 'wood', amount: 100 },
  berry: { name: 'Berry Bush', icon: '🍇', res: 'food', amount: 125 },
  gold: { name: 'Gold Mine', icon: '🪙', res: 'gold', amount: 800 },
  stone: { name: 'Stone Mine', icon: '🪨', res: 'stone', amount: 350 },
  carcass: { name: 'Carcass', icon: '🍖', res: 'food', amount: 100 },
  fish: { name: 'Fish', icon: '🐟', res: 'food', amount: 225, water: true },
};

export const GATHER_RATE = { wood: 0.65, food: 0.7, farm: 0.6, hunt: 0.9, fish: 0.45, gold: 0.55, stone: 0.55 };
export const BUILD_RATE = 1; // seconds of build time contributed per second per villager

export const TECHS = {
  // Ages: each advance sets the player's age to `advance`; only the next one is offered.
  feudal_age: {
    name: 'Advance to Feudal Age', icon: '🏯', cost: { food: 500, gold: 200 }, time: 40, advance: 1,
    desc: 'Unlocks Men-at-Arms, Spearmen, the Archery Range (Archers, Skirmishers), the Stable (Scout Cavalry), the Watch Tower, Forging and Fletching.',
  },
  castle_age: {
    name: 'Advance to Castle Age', icon: '🏰', cost: { food: 800, gold: 200 }, time: 60, age: 1, advance: 2,
    desc: 'Unlocks the Knight, the Monastery (Monks), the Siege Workshop (Mangonel, Battering Ram), Chain Mail, Bodkin Arrow and Barding.',
  },
  imperial_age: {
    name: 'Advance to Imperial Age', icon: '👑', cost: { food: 1500, gold: 800 }, time: 80, age: 2, advance: 3,
    desc: 'Unlocks Blast Furnace and Bracer.',
  },
  wheelbarrow: {
    name: 'Wheelbarrow', icon: '🛒', cost: { food: 150, wood: 50 }, time: 25,
    desc: 'Villagers move 10% faster and carry 3 more.',
  },
  double_axe: {
    name: 'Double-Bit Axe', icon: '🪓', cost: { food: 100, wood: 50 }, time: 20,
    desc: 'Villagers chop wood 20% faster.',
  },
  crop_rotation: {
    name: 'Crop Rotation', icon: '🌾', cost: { food: 50, wood: 100 }, time: 20,
    desc: 'Villagers gather food 20% faster.',
  },
  gold_mining: {
    name: 'Deep Shafts', icon: '⛏️', cost: { food: 100, wood: 75 }, time: 20,
    desc: 'Villagers mine gold and stone 20% faster.',
  },
  forging: {
    name: 'Forging', icon: '🔨', cost: { food: 150, gold: 50 }, time: 30, age: 1,
    desc: 'Infantry and cavalry get +1 attack.',
  },
  fletching: {
    name: 'Fletching', icon: '🪶', cost: { food: 100, gold: 50 }, time: 25, age: 1,
    desc: 'Archers and towers get +1 attack and +1 range.',
  },
  chain_mail: {
    name: 'Chain Mail', icon: '⛓️', cost: { food: 200, gold: 100 }, time: 35, age: 2,
    desc: 'Infantry get +1 armour against melee and +1 against arrows.',
  },
  bodkin_arrow: {
    name: 'Bodkin Arrow', icon: '🎯', cost: { food: 200, gold: 100 }, time: 35, age: 2,
    desc: 'Archers and towers get +1 attack and +1 range.',
  },
  barding: {
    name: 'Barding', icon: '🛡️', cost: { food: 250, gold: 150 }, time: 40, age: 2,
    desc: 'Cavalry get +1 armour against melee and +1 against arrows.',
  },
  blast_furnace: {
    name: 'Blast Furnace', icon: '🔥', cost: { food: 275, gold: 225 }, time: 50, age: 3,
    desc: 'Infantry and cavalry get +2 attack.',
  },
  bracer: {
    name: 'Bracer', icon: '🏹', cost: { food: 300, gold: 200 }, time: 50, age: 3,
    desc: 'Archers and towers get +1 attack and +1 range.',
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
  const icons = { food: '🍖', wood: '🪵', gold: '🪙', stone: '🪨' };
  return Object.entries(cost).map(([k, v]) => `${icons[k]} ${v}`).join('  ');
}
