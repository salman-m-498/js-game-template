# js-game-template

A reusable vanilla JS canvas game template. Zero dependencies, ES modules, OOP design. Copy the folder, rename things, and start building.

---

## Project structure

```
js-game-template/
├── index.html
├── style.css
└── src/
    ├── main.js                    ← Game entry point (wire everything here)
    ├── polyfills.js               ← Browser shims (roundRect, etc.)
    ├── debug.js                   ← FPS counter, debug draw helpers
    │
    ├── core/                      ← Pure math & engine utilities
    │   ├── Point.js               ← 2D point: distance, midpoint, lerp, rotation, lines
    │   ├── Vector2.js             ← Extends Point: reflect, drag, forces, physics
    │   ├── Rectangle.js           ← AABB: contains, intersect, union, bounding box
    │   ├── MathUtils.js           ← Clamp, remap, easing, angle helpers, random
    │   ├── EventBus.js            ← Pub/sub event system (singleton)
    │   ├── InputManager.js        ← Keyboard, mouse, touch (polling + just-pressed)
    │   ├── GameLoop.js            ← RAF loop with capped delta time
    │   └── index.js               ← Re-exports
    │
    ├── entities/                  ← Game world objects
    │   ├── GameObject.js          ← Base class: position, rotation, vertices, bounds
    │   ├── Camera.js              ← Scroll, follow, shake, world↔screen coords
    │   └── index.js               ← Re-exports
    │
    ├── systems/                   ← Game systems
    │   ├── GameManager.js         ← FSM: states, transitions, lifecycle hooks
    │   ├── Score.js               ← Score + combo with localStorage leaderboard
    │   ├── Collision.js           ← SAT + AABB + MTV + circle helpers
    │   ├── ParticleSystem.js      ← Pool-based particles: burst, explosion, sparkle
    │   └── index.js               ← Re-exports
    │
    ├── rendering/                 ← Drawing utilities
    │   ├── Renderer.js            ← Base renderer: clear, background, world, HUD layers
    │   ├── ArcadeRenderer.js      ← Static helpers: tiles, text, bars, hearts, scanlines
    │   └── index.js               ← Re-exports
    │
    └── constants/
        └── GameStates.js          ← MENU, PLAYING, PAUSED, GAMEOVER, WIN …
```

---

## Quick start

1. Serve the project (ES modules require a server):
   ```bash
   npx serve .
   # or
   python3 -m http.server 8080
   ```
2. Open `http://localhost:8080` in your browser.
3. You'll see a black canvas with a `PRESS SPACE TO START` menu.

---

## How to build a game from this template

### 1. Create your entity

```js
// src/entities/Player.js
import { GameObject } from './GameObject.js';

export class Player extends GameObject {
    constructor(x, y) {
        super(x, y, 32, 32);
        this.speed = 200;
        this.vx = 0;
        this.vy = 0;
    }

    update(dt, input) {
        if (input.isDown('ArrowLeft'))  this.vx = -this.speed;
        else if (input.isDown('ArrowRight')) this.vx = this.speed;
        else this.vx = 0;

        this.x += this.vx * dt;
        this.y += this.vy * dt;
    }

    draw(ctx) {
        ctx.fillStyle = '#44ff88';
        ctx.fillRect(this.x - this.width / 2, this.y - this.height / 2, this.width, this.height);
    }
}
```

### 2. Wire it up in main.js

```js
import { Player } from './entities/Player.js';

const player = new Player(canvas.width / 2, canvas.height / 2);

function update(dt) {
    if (gm.isPlaying()) {
        player.update(dt, input);
        camera.follow(player, dt);
    }
    input.update();
}

function drawGame(ctx) {
    camera.begin(ctx);
    player.draw(ctx);
    particles.draw(ctx);
    camera.end(ctx);
    drawHUD(ctx);
}
```

### 3. Add collision

```js
import { CollisionUtils } from './systems/Collision.js';

// AABB pre-pass + SAT narrow:
if (CollisionUtils.checkAABBAndSAT(player, enemy)) {
    // handle collision
}

// Circle vs circle:
if (CollisionUtils.checkCircles(a.x, a.y, a.r, b.x, b.y, b.r)) { ... }
```

### 4. Extend GameManager

```js
class MyGame extends GameManager {
    onEnterPlaying()  { /* spawn player / level */ }
    onEnterGameover() { score.save(); }
    onEnterWin()      { unlockNextLevel(); }
}
```

---

## Key classes reference

### `Point` — `src/core/Point.js`

| Method | Description |
|---|---|
| `distanceTo(other)` | Euclidean distance |
| `distanceToSq(other)` | Squared distance (faster for comparisons) |
| `midpointTo(other)` | Midpoint between two points |
| `lerp(other, t)` | Linear interpolation |
| `smoothstep(other, t)` | Smooth-step interpolation |
| `angleTo(other)` | Angle toward another point (radians) |
| `directionTo(other)` | Unit vector toward another point |
| `rotate(angle)` | Rotate around origin |
| `rotateAround(pivot, angle)` | Rotate around a pivot point |
| `closestPointOnSegment(a, b)` | Project onto a line segment |
| `distanceToSegment(a, b)` | Distance to a segment |
| `Point.centroid(points[])` | Average center of multiple points |
| `Point.boundingCenter(points[])` | Box-center of multiple points |
| `Point.lineIntersection(p1,p2,p3,p4)` | Infinite line intersection |
| `Point.segmentIntersection(p1,p2,p3,p4)` | Segment intersection |
| `isInsideRect / Circle / Polygon` | Containment tests |

### `Vector2` — `src/core/Vector2.js`
Extends Point, adds: `reflect`, `projectOnto`, `clampMagnitude`, `applyDrag`, `applyForce`, `integrate`, `perpendicular`.

### `GameObject` — `src/entities/GameObject.js`

| Method | Description |
|---|---|
| `center` (get/set) | Position as a Point |
| `getVertices()` | Rotated world-space corners (for SAT) |
| `getBroadBounds()` | AABB for cheap culling |
| `getBroadRect()` | Same as Rectangle instance |
| `distanceTo(other)` | Center-to-center distance |
| `angleTo(other)` | Angle toward another object |
| `midpointTo(other)` | Midpoint between centers |
| `directionTo(other)` | Unit direction toward another object |
| `isNear(other)` | Broad-phase overlap test |
| `containsPoint(p)` | AABB containment |
| `moveToward(x,y,speed,dt)` | Move at fixed speed |
| `lerpPosition(x,y,t)` | Smooth follow |
| `update(dt)` / `draw(ctx)` | Override in subclass |
| `drawDebug(ctx)` | Bounding box + vertex overlay |

### `GameManager` — `src/systems/GameManager.js`
Extend and add lifecycle methods:
- `onEnterPlaying()`, `onExitPlaying()`
- `onEnterGameover()`, `onEnterWin()`, etc.

Built-in transitions: `start()`, `pause()`, `resume()`, `togglePause()`, `toMenu()`, `toGameOver()`, `toWin()`.

### `ScoreSystem` — `src/systems/Score.js`
```js
score.add(10);        // add points × combo multiplier
score.hit();          // register a combo hit; returns new mult if tier crossed
score.update(dt);     // decay combo timer
score.reset();        // on restart
score.save();         // to localStorage
score.loadBest();     // restore best from localStorage
score.combo           // { count, timer, multiplier, barFill }
```

### `MathUtils` — `src/core/MathUtils.js`
`clamp`, `remap`, `lerp`, `smoothstep`, `easeOutBack`, `easeOutBounce`,
`randFloat`, `randInt`, `randChoice`, `weightedChoice`, `shuffle`,
`toRad`, `toDeg`, `normalizeAngle`, `lerpAngle`, `snap`, `toGrid`, `fromGrid`, `lerpColor`.

---

## Running with a local server

ES modules don't work from `file://`. Use any static server:

```bash
# Node (npx, no install)
npx serve .

# Python
python3 -m http.server 8080

# VS Code
# Install "Live Server" extension and click "Go Live"
```

---

*Template derived from [Fwoggy-Flick](https://github.com/salman-m-498/Fwoggy-Flick).*
