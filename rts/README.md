# The Long Reign

A real-time strategy game for the browser: gather resources, build a town, advance through the ages and defeat your opponent. 3D low-poly graphics (Three.js), an AI opponent, and online 1v1 multiplayer over WebSockets.

## Run it

```bash
npm install
npm run serve
```

Then open http://localhost:8080. Playing against the computer works straight away. **Test Single Game** starts a game with only you on the map (no computer opponent, nothing attacks you), for trying out building, economy and units at your own pace. For an online match, one player clicks **Host online game** and shares the 4-letter code; the other enters it and clicks **Join**. Both players must be able to reach the server (on a LAN, use the host machine's IP; on the internet, deploy the server — see below).

For development with hot reload:

```bash
npm run dev
```

This runs the game server on port 8080 and Vite on http://localhost:5173 (WebSocket traffic is proxied to the server).

`npm test` runs a headless match between two AIs and prints a per-minute summary. `npm run test:villagers` runs the villager-engine tests, and `npm run bench:villagers` measures 10, 20, 50, 100 and 200 villagers working a full economy (add `-- --compare` to run the old nearest-target gatherer alongside).

## How to play

- **Left-click** or **drag** to select; **double-click** a unit to select all of that type on screen.
- **Right-click** to move, gather, build, repair or attack. Right-click with a building selected to set its rally point.
- **F1** (or Menu → Hotkeys) shows the full hotkey list.
- Hotkeys follow the classic Age of Empires II idea of a letter from the name (shown on every button):
  - Villager: **B** opens the build page, then one key picks the building. Economic: **H** house, **M** mill, **Z** lumber camp, **G** mining camp, **F** farm, **D** dock, **S** blacksmith, **R** market, **U** university, **N** town center (so **B Z** places a lumber camp). Military: **B** barracks (**B B**), **A** archery range, **L** stable, **K** siege workshop, **Y** monastery, **T** watch tower, **C** castle, **O** outpost, **W** palisade wall, **E** palisade gate. **Esc** back, **S** stop.
  - **H** selects the Town Center, so **H C** trains a villager.
  - Production: each unit button shows its letter (e.g. Barracks: **C** militia line, **S** spear line; the button always trains the newest upgrade); hold **Shift** to queue 5. A building queues up to 15 units or techs; a greyed button says why when pressed (queue full, research under way, or exactly which resources are short).
  - Research: **A** advance age, **W** wheelbarrow, **D** double-bit axe / deep shafts, **C** crop rotation; at the Blacksmith **F** forging, **T** fletching, **C** chain mail, **B** bodkin arrow, **R** barding, **U** blast furnace, **E** bracer; at the University **M** masonry, **T** treadmill crane, **C** chemistry; at the Barracks **E** next militia-line upgrade, **P** next spear-line upgrade, **U** Supplies, **Q** Squires, **R** Arson, **G** Gambesons; at the Archery Range **E** next archer-line upgrade, **P** Elite Skirmisher, **T** Thumb Ring.
  - Army: **A** attack-move, **S** stop, **Del** delete.
- You start with a mounted **Scout** (press **,** to select it): right-click across the map to explore and uncover the fog of war. Scouts never start a fight on their own (not even when shot at); right-click an enemy or use attack-move to make one attack.
- Game and sheep your units have spotted stay marked, on the map and the minimap, where they were last seen after your units move on. You can still right-click them to send hunters or shepherds. The marker is cleared when that spot comes back into sight and the animal is no longer there.
- **Food from animals**, as in Age of Empires II:
  - **Sheep** (100 food) belong to whoever sees them first. Four start at your Town Center; more stand around the map for the scout to find and lead home. Right-click a sheep with villagers to slaughter and eat it.
  - **Boar** (300 food) fight back. Villagers shoot them with bows; send two or three, or lure the boar to your Town Center, which shoots back.
  - **Deer** (140 food) run when shot, so villagers chase them with bows.
  - A kill leaves a carcass. Hunters gather from it and carry the food to a Town Center or mill. An abandoned carcass slowly rots.
- **Villagers spread out**: each one reserves its own spot at a tree, mine, bush, carcass, field or building before walking there, so a group sent to one tree fans out along the forest edge, two to a tree, and the rest queue rather than pile up. They unload at the least busy side of the drop site and go back to their own spot. Put a Town Center's rally flag on something to gather and new villagers go straight to work there: a tree, gold, stone, berries or a farm, or a sheep (or deer, boar), which they kill and eat. When that one is used up, the next villagers take the nearest of the same kind by the flag (for an animal: its carcass, then the next sheep). A flag dropped on the ground right beside a resource counts too. When a tree or mine runs out they find another of the same kind; they never switch trades by themselves. **Right-click a damaged building** with villagers to repair it (half the building's cost for a full repair, paid as they go). **F9** shows what every villager is doing (in games against the computer).
- **Waypoints**: hold **Shift** and right-click to drop flags on the map (on the minimap too). The selected units follow the flags in order, and a dashed trail shows the route. Shift with attack-move queues fighting legs.
- **Auto-explore**: select a Scout (or any soldier) and press **X**. It keeps riding to land you haven't seen, working outwards from home and keeping clear of enemy towers and Town Centers, then rides back when the map is fully explored.
- **Town Bell**: select the Town Center and press **B**. Every villager runs into the nearest Town Center (room for 15) or Watch Tower (room for 5), dropping off what they carry. Each unit inside adds an arrow to the building's volley and slowly heals. Press **B** again for the all clear: they come out and go back to the job they left. **U** empties a building; **Alt + right-click** a Town Center or tower garrisons the selected units.
- Four ages, advanced at the Town Center:
  - **Dark Age**: Villager (25 s, Town Center), Barracks: Militia (21 s); Dock: Fishing Ship (40 s).
  - **Feudal Age** (500 food, 200 gold): Men-at-Arms (21 s), Spearman (22 s), Archery Range: Archer (35 s), Skirmisher (22 s), Stable: Scout Cavalry (30 s), Blacksmith, Market, Watch Tower.
  - **Castle Age** (800 food, 200 gold): Knight (30 s), Monastery: Monk (51 s), Siege Workshop: Mangonel (46 s), Battering Ram (36 s); University, Castle, more Town Centers.
  - **Barracks lines**: upgrades convert every unit you already own, keeping its health share. Militia → Men-at-Arms (100 food, 40 gold, Feudal) → Long Swordsman (200 food, 65 gold, Castle) → Two-Handed Swordsman (300 food, 100 gold, Imperial) → Champion (750 food, 350 gold, Imperial); Spearman → Pikeman (215 food, 90 gold, Castle) → Halberdier (300 food, 600 gold, Imperial). Techs: Supplies (militia line costs 15 less food), Squires (infantry +10% speed), Arson (infantry +2 attack against buildings), Gambesons (militia line +1 pierce armour).
  - **Blacksmith**, the original five lines of three (Feudal → Castle → Imperial), each step needing the one before: infantry and cavalry attack Forging (150 food) → Iron Casting (220 food, 120 gold) → Blast Furnace (275 food, 225 gold) +1/+1/+2; archer attack and range Fletching → Bodkin Arrow → Bracer; infantry armour Scale Mail (100 food) → Chain Mail (200 food, 100 gold) → Plate Mail (300 food, 150 gold); cavalry armour Scale Barding (150 food) → Chain Barding (250 food, 150 gold) → Plate Barding (350 food, 200 gold); archer armour Padded (100 food) → Leather (150 food, 150 gold) → Ring Archer Armor (250 food, 250 gold). Each armour step is +1 melee / +1 pierce, the Imperial one +1 / +2.
  - **Archery Range lines**: Archer → Crossbowman (125 food, 75 gold, Castle) → Arbalester (350 food, 300 gold, Imperial); Skirmisher → Elite Skirmisher (230 wood, 130 gold, Castle). Thumb Ring (300 food, 250 wood, Castle): archers and skirmishers shoot 15% faster.
  - **Imperial Age** (1500 food, 800 gold): Blast Furnace (+2 infantry and cavalry attack), Bracer (archers and towers), Chemistry.
- **Game speed**: games run at 1.5× by default, the original Age of Conquerors' standard speed, so the times here (game seconds) pass faster on the clock. Food amounts and gather rates are the original's too. Against the computer, Menu > Game speed switches between 1.5×, 2×, 1× and 1.25×.
- **Computer difficulty**: **Easy** takes its time (no Feudal Age before 16 minutes, attacks late, small waves). **Medium** plays a steady game. **Hard** plays like a good player: a pro opening (sheep under the Town Center, boar lures, Loom), farms as the hunt runs out, a fast Castle Age (economy upgrades only, wood held for the Archery Range and Blacksmith), then a boom to 70+ villagers from three Town Centers with production growing alongside. It reads your army and builds the counters (knights and skirmishers against archers, pikes against cavalry, archers against infantry), attacks your villagers and economy when its army clearly outweighs yours, raids your woodcutters and miners with a few knights, pulls back when a fight turns, saves for the next age only when its army holds its own, and goes for your Town Center with rams once your army is broken.
- **Work speed**: villagers and fishing ships gather, build and repair 20% faster than the base rates (`WORK_SPEED` in `shared/defs.js`), so the construction times below are the base times; one villager finishes in five sixths of them.
- **Construction times** (one villager), as in AoE2: Palisade Wall 7 s a segment (3 wood), Farm 15 s, Outpost 15 s, House 25 s, Palisade Gate 30 s, Mill, Lumber Camp, Mining Camp and Dock 35 s, Blacksmith, Siege Workshop and Monastery 40 s, Barracks, Archery Range and Stable 50 s, Market and University 60 s, Watch Tower 80 s, Town Center 150 s, Castle 200 s. More builders work faster but with diminishing returns: n villagers take 3B/(N+2), where B is the time for one.
- **Walls**: with **V W**, press on the ground and drag to lay a line of palisade (it pays for as many segments as you can afford); the villagers build it segment by segment. Put a **Palisade Gate** (**V E**) in the line: your own units walk through it, enemies can't. Soldiers sent at something walled off hack through the wall or gate in the way first. The **Outpost** (**V O**) is a cheap lookout with a long line of sight.
- **Market** (Feudal): buy or sell 100 food, wood or stone for gold (**F**, **W**, **S** to buy; **Shift** + key to sell). Buying costs the price plus 30%, selling pays it less 30%, and every trade moves the price by 5. **University** (Castle): Masonry (+10% building hit points, +1/+1 armour), Treadmill Crane (villagers build 20% faster), Chemistry (Imperial: +1 attack for archers, towers, castles, town centers and mangonels). **Castle** (Castle, 650 stone): 4800 hit points, looses five arrows a volley plus one per unit inside. From the Castle Age you can also build more **Town Centers**.
- **Fishing**: every player has a lake near home with fish. Build a Dock on the shore (it must sit in water next to land; point anywhere along the waterline and it snaps to the nearest spot that fits), train Fishing Ships and right-click fish; ships bring the food back to the dock.
- **Monks** heal hurt allies (right-click your unit) and convert enemy units (right-click them). Converting takes a few seconds, after which the monk rests before it can convert again.
- **Mangonel** throws stones that hit everything in a small area (not your own units) but can't fire at very close range; it backs away. **Battering Ram** only attacks buildings and shrugs off arrows. **Skirmishers** are cheap anti-archer troops.
- Camera: move the mouse to a screen edge (scrolling eases in and out, and goes faster the closer the cursor is to the edge; it keeps going if the cursor slips past the edge of the page), arrow keys or middle-drag; mouse wheel to zoom (glides smoothly). On a slow machine the game turns the extra lighting off by itself to keep scrolling smooth.
- Several monitors? Click the 🖱 button (top right, or Menu > Keep mouse in game) to keep the cursor inside the game so it can't slide onto another screen. The game then draws its own cursor. Esc releases the mouse (right-click cancels building placement instead), and with the option on, the next click on the map locks it again. Full screen (⛶ or F11) takes the lock too.
- **H** town center (again to cycle) · **.** next idle villager · **,** next idle military unit · **Ctrl+1–9** set a group, **1–9** recall it (twice to jump) · **Space** centre on selection · **Esc** menu.
- Destroy all enemy units and buildings to win.

## Architecture

```
shared/   game rules and simulation, used by both server and browser
  defs.js     units, buildings, resources, technologies
  map.js      deterministic, mirrored map generation from a seed
  path.js     A* pathfinding on the tile grid, region map of what can reach what
  sim.js      authoritative simulation (20 ticks/s), commands in, snapshots out
  villagers.js villager behaviour engine: work slots, allocation, trades, drop-off, steering
  ai.js       computer opponent (plays through the same command API)
server/   Node HTTP + WebSocket server: lobbies, one Sim per match
test/     villager-engine tests and benchmark (headless)
client/   browser: rendering (Three.js), HUD, input
```

The simulation is **server-authoritative**: clients only send commands (`move`, `target`, `build`, `train`, ...) and receive delta-compressed snapshots 10 times a second (about 3 KB each). The client draws units about 130 ms in the past from a short buffer of snapshots, on a playback clock that follows the game speed and widens its delay when snapshots arrive unevenly, so motion stays smooth; units turn at a natural rate instead of snapping round.

Movement: A* paths are straightened by line of sight, and units round corners and skip turning points they can already see past. A region map (which tiles can reach which) means a move to an unreachable spot heads for the nearest reachable tile, and villagers never pick a tree they cannot get to. A unit walking into a standing one makes it step aside off its line; villagers at work slip past each other instead of jamming at drop sites. A group order spreads the units into a formation at the destination: the front-most units take the front row and each row keeps its left-to-right order, so units don't cut across each other to reach their spots. Games against the computer run the very same simulation inside the browser, so single-player needs no server.

**Villager engine** (`shared/villagers.js`, rendering-free, driven by the sim each tick):
- *Interaction slots*: every work target has fixed standing spots (round a tree or mine tile, a ring round a carcass or fish, one in a field, along the walls of a foundation or drop site). A worker reserves a spot before it sets off; no two workers share one or stand within a body width of each other's. Reservations are checked lazily (a spot is held only while its holder exists and still points at it), so death, garrisoning, a new order or a depleted target free it at once; spots are re-checked whenever the tile grid changes.
- *Allocation*: candidates of the same kind are scored by path distance (a Dijkstra field from the worker, capped at 24 tiles), path distance on to the drop site (a cached field per player and resource), workers already holding or heading to it, free spots and what is left. Workers keep their target unless another saves at least 4 seconds a trip. When everything nearby is fully manned they queue at the nearest one.
- *Occupations*: lumberjack, miner, forager, farmer, shepherd, hunter, fisherman, builder and repairer, as states `go`, `work`, `carry`, `wait`. A trade only changes by itself if the player turns on auto jobs (`{c:'autojobs', on:true}`).
- *Drop-off*: deposit points round each drop site, chosen by estimated travel time plus the carriers already heading there, re-checked every 3 seconds while far away.
- *Movement*: easing in on arrival, local avoidance (swerve round standing people, keep right on a head-on meeting, follow people going the same way), workers at their spot hold their ground, paths planned once per goal. A stalled walk sidesteps, then re-routes with crowded tiles costing extra, then drops the spot (blocked for 10 seconds) and takes another.
- `sim.legacyVillagers = true` switches back to the old gatherer for comparison.

Graphics are fully procedural — no image or model files. Units and buildings are built from low-poly primitives merged into a few vertex-coloured meshes each; trees and ground clutter are instanced; the fog of war is a texture sampled by every world material; the water shader shows depth, foam and sun glints.

## Multiplayer

**Multiplayer games** on the title page opens the game browser: every public game that has not
started is listed live. Create a game (name, a 2-, 4- or 8-player map, public or private by code)
and you wait in its staging room: one place per start on the map, which the host can leave open,
close or give to a computer player. Players press Ready, chat, and the host starts. Every map is
symmetric (a half turn for 2 players, quarter turns for 4, all eight symmetries of the square for
8), so each start has the same land and resources. Games against the computer use the same map
choice, with one computer per other start.

Five lands to choose from, for any player count:
- **Highlands**: rolling green country with a fishing lake beside every base and woods scattered
  everywhere. 96, 136 and 192 tiles across.
- **Steppe**: wide, open, dry grassland on gentle hills with no water (no docks or fishing), so
  armies can go almost anywhere. Each base has three big woodlines; a few large forests stand out
  on the plain, and the map edges and corners are wooded. Extra gold and stone further out.
  120, 160 and 200 tiles across.
- **Riverlands**: green country split by a broad winding river (between the two bases, or a cross
  through the middle with 4 or 8 players), crossed at sandy fords, so armies fight over the
  crossings. Fish in the river. 120, 160 and 200 tiles.
- **Deepwood**: forest nearly everywhere, with clearings round the bases, small glades round the
  mines and wide roads cut between the bases. Endless wood; fights funnel into the roads.
  104, 144 and 184 tiles.
- **Gold Basin**: open dry plains like the Steppe round a great field of gold in the middle,
  ringed by woods that open towards every base. 120, 160 and 200 tiles.

## Deploying online

Any Node 18+ host works (Fly.io, Render, Railway, a VPS):

```bash
npm install && npm run build && PORT=8080 npm start
```

The server serves the built client from `dist/` and the WebSocket endpoint at `/ws`, so one process is all you need.
It gzips text files (models included) once in memory, gives Vite's hashed `assets/` a year-long
cache and revalidates everything else by ETag. Matches live in the process's memory: run one instance.

**Render:** the repository root has a `render.yaml` Blueprint. In the Render dashboard choose
New > Blueprint, pick this repository and branch, and apply. It builds `rts/` with
`npm ci --include=dev && npm run build`, starts `npm start` and checks `/health`. The free plan
sleeps after 15 idle minutes (the first visit then takes about half a minute); `starter` stays awake.
An 8-player game needs about 4 ms of simulation per tick on a desktop CPU (budget 40 ms); the free
plan's small CPU share can fall behind in big late games, so use `starter` or larger for those.

## Art pipeline (Blender)

Models are made with [Blender](https://www.blender.org) (free and open source), driven by Python scripts in `art/` so they can be regenerated and tweaked in code:

```bash
python3 -m venv .venv && .venv/bin/pip install bpy pillow numpy   # Blender as a Python module
.venv/bin/python art/blender/textures.py     # bake seamless textures: building materials -> art/textures/, ground -> public/textures/
.venv/bin/python art/foliage.py               # the trees' texture atlas (leaf clusters, needle sprays, bark) -> public/textures/foliage.webp
.venv/bin/python art/blender/trees.py        # pines, spruces, oaks, beech, birch: bark tubes and leaf cards, baked AO -> public/models/trees.json
.venv/bin/python art/blender/resources.py    # stone and gold mines, berry bushes -> public/models/resources.json
.venv/bin/python art/blender/props.py        # prop library: crates, barrels, carts, logs, rocks, bushes, ferns, reeds... -> public/models/props.json
.venv/bin/python art/blender/catalog.py public/models/props.json props.png   # labelled catalogue sheet of a library
.venv/bin/python art/blender/house.py        # -> public/models/house.json
.venv/bin/python art/blender/towncenters.py  # the Town Center, one model per age -> public/models/town_center_{dark,feudal,castle,imperial}.json
.venv/bin/python art/blender/towncenters.py --source   # also the editable sources: .blend, .glb, two LODs, collision box -> art/models/town_center/
.venv/bin/python art/blender/barracks.py    # the Barracks age by age (Dark Age so far; later ages use buildings.py's) -> public/models/barracks_dark.json; --source for .blend/.glb/LODs in art/models/barracks/
.venv/bin/python art/blender/tcpreview.py out/  # Cycles renders from the game camera, close up, at play zoom and side by side (ages, or model names such as barracks_dark)
.venv/bin/python art/blender/buildings.py    # mill, camps, farm, barracks, range, stable, tower, dock, monastery, siege workshop, outpost, palisade wall/gate, blacksmith, market, university, castle
.venv/bin/python art/blender/units.py        # villager (+ villager_b, villager_f looks), militia, men_at_arms, long_swordsman, two_handed_swordsman, champion, spearman, pikeman, halberdier, archer, crossbowman, arbalester, skirmisher, elite_skirmisher, monk
.venv/bin/python art/blender/cavalry.py      # scout and knight: horse + rider rig, gallop/attack/idle
.venv/bin/python art/blender/siege.py        # mangonel, battering ram, fishing ship
.venv/bin/python art/blender/icons.py        # build-menu icons rendered from the building models -> public/icons/*.png (run after buildings.py)
.venv/bin/python art/blender/titlescene.py   # title-screen backdrop: castle, village and forest at dusk from the game's models -> client/title.jpg
.venv/bin/python art/blender/preview.py public/models/house.json preview.png   # Cycles render
```

Textures are Blender procedural node setups (noise, Voronoi, counted rows of planks, shingles and thatch) baked with Cycles. They are sampled on a 4D torus, so they tile without seams. The ground is six such layers (grass, dry grass, dirt, forest floor, rock, sand), blended per vertex in the terrain shader along their height maps. Ground wears to bare earth round buildings and along well-walked villager routes. Trees, mines and props carry Cycles-baked ambient occlusion in their vertex colours. Buildings are dressed with props from the same library (`dress()` in `kit.py`: log piles at the lumber camp, an ore cart and cut stone at the mining camp, sacks and a hand cart at the mill, hay at the stable, barrels and crates round the town center), shown once a building is finished. The prop library is also scattered over the map by terrain (ferns, bushes, stumps and fallen logs at forest edges, reeds on shores, rocks and flowers in the open), instanced, and hidden under any building placed on top. Lighting is a warm, late-afternoon sun about 39° up, over the camera's left shoulder, so building fronts are lit and shadows fall long to the right. Its shadow map (4096² on high graphics, 2048² on low) is fitted each frame round exactly the ground on screen and snapped to a world-fixed texel grid, so shadows stay crisp at every zoom and don't crawl while scrolling. On screen, ambient occlusion and a warm colour grade are added as post-processing (Menu > Graphics: low turns them off on slow machines).

Units have one continuous body (`anatomy.py`): a stick figure swept into a body with Blender's Skin modifier and smoothed with a subdivision surface, each vertex weighted between the two bones of its nearest limb so shoulders and hips bend smoothly; sleeves, hose and tunic are painted on by region. Heads are sculpted (brow, eye sockets, nose, cheeks, jaw and chin) with eyes, brows, lips and ears, and hair comes in styles (short, tousled, long with a braid, balding, beards). Villagers come in three looks, a woman in a long dress and kerchief among them, picked by unit id. Men-at-arms carry a tapered arming sword with a fuller, crossguard, wrapped grip and wheel pommel; archers a curved longbow with a string, a quiver of fletched arrows, a hood with a liripipe, a cape and a bracer. Horses are a skinned body too, with jointed legs, mane, tail, bridle, reins and saddle. Clothing and kit (skirts, boots, belts, aprons, helms) are layered on top, each piece skinned to one bone. `rig.py` bakes Cycles ambient occlusion into their vertex colours in the rest pose, with a little weave on cloth, mottling and wear on leather, speckle on mail and dust on hems and boots; team-coloured parts keep the shading under the player's tint.

The Town Centers are built from `arch.py`, a library of architectural parts shared by all four ages so one civilisation visibly grows: timber frames with studs, braces and rails; thatch, shingle, terracotta and slate roofs laid as real overlapping courses with ridges and hips; rubble foundations, ashlar walls with plinths, quoins, string courses and cornices; buttresses, columns, round and pointed arches cut stone by stone, windows with shutters or tracery, dormers, chimneys, round and square towers, crenellations and balustrades; and the dressing (banners, shields, barrels, sacks, carts, haystacks, bells, lamps, statues, paving). Materials are textures baked by `textures.py` (oak, planks, thatch, shingles, terracotta, slate, limestone ashlar, sandstone, fieldstone, whitewash, cobbles, earth) with normal maps, plus iron, bronze, glass and team cloth. The Dark Age hall is timber and thatch on a rough stone footing with an open work shelter and a bell frame; the Feudal hall is whitewash and timber with a jettied upper floor, shingles, chimneys, a porch, a market stall and a belfry; the Castle Age hall is two storeys of limestone with sandstone dressings, terracotta roofs, buttresses, a bell tower and a stair tower round a paved court; the Imperial hall adds wings, a clock tower with a spire, turrets, a gothic portal with statues, and iron and bronze work. The Dark Age Barracks (`barracks.py`) is built from the same library: a timber hall with plank walls under thatch, an armoury lean-to with a spear rack, a lookout tower with a stake parapet at the corner nearest the camera, and a training yard of straw dummies, a roped sparring ring, a war drum and team shields on a fence of sharpened stakes. Every Town Center model keeps the same 4×4 footprint with its origin at the ground centre and the front facing +Y.

You can also open any model in the Blender app to edit it by hand. `rig.py` holds the shared rigging helpers (rigid skinning, vertex-colour baking, pose-based actions). The mill's sails are a separate object named `blades` that the game spins. Materials named `team_*` are tinted in the player's colour by the game. Exports are written as self-contained glTF JSON (`public/models/*.json`), which loads like a `.glb` and opens in Blender via File > Import > glTF. Any unit or building without a model file uses the built-in procedural model.

## Sound

The sound effects in `public/sounds` are original clips generated with the [ElevenLabs](https://elevenlabs.io) sound-effects API from the text descriptions in `art/sounds/prompts.txt`. Running `art/sounds/generate.sh` rebuilds them. It needs `ELEVENLABS_API_KEY` and `ffmpeg`, and trims, levels and compresses each clip. `client/audio.js` plays the clips through Web Audio:

- Gathering sounds play as each tool lands: axe, pick, hoe or sickle, soft dull thumps of butchering at a carcass, berry bush, hammer. Farming and butchering are soft, low takes that rotate, since they repeat all game.
- Combat sounds: sword, spear and boar hits; bowstrings, and arrows landing.
- Deaths, building collapses, sheep, boar and horses.
- Alerts: the Town Bell, an alarm horn when you're attacked, and a fanfare when you reach a new age.
- Each finished building plays its own sound when you select it (click, H or a control group): war drums at the Barracks, an arrow volley at the Archery Range, a battering ram at the Siege Workshop, wind over the crops at a Farm, and so on. These are `public/sounds/bld_<building>.mp3`, made from `art/sounds/buildings.txt` with `art/sounds/generate.sh buildings.txt`; the Barracks drum is one strike from its take played twice and made louder.
- Selecting a unit or an animal plays a voice too: soldiers answer in Old Turkic ("Er hazır!", the warrior is ready!), monks with a blessing, riders with a horse, siege engines with a creak; villagers answer in Old Turkic ("Ne var, beğim?", what is it, my lord?) in a woman's or a man's voice to match the model, and sheep, boar and deer bleat, grunt or snort. Each has two or three takes picked at random.
- Units answer orders instead of a beep: villagers in Old Turkic ("Barayın, beğim", let me go, my lord), soldiers with a shout ("Akın! Akın!", charge!), mounted units with a horse, monks with a blessing ("Tengri yarlıkasun", Heaven grant it) and siege engines with a wooden creak. A mixed group answers as its soldiers. The spoken lines, with their Old Turkic forms and meanings, are in `art/sounds/voices.txt` (made with `art/sounds/voices.sh`, ElevenLabs text-to-speech); animal and horse sounds in `selection.txt`, the siege creak in `orders.txt` (`generate.sh selection.txt`, `generate.sh orders.txt`).
- A wind-and-birds ambient loop runs under everything.

Sounds in the world are louder near the centre of the view and panned left and right. Off-screen sounds are silent, and each sound is rate-limited so big fights stay readable. Menu → Sound turns everything off.
