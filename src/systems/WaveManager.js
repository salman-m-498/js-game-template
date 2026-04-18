/**
 * WaveManager.js
 * Generic wave progression system for wave-based / survival games.
 *
 * Manages wave state machine (IDLE → ACTIVE → BREATHER → next wave or COMPLETE),
 * spawn timing, weighted enemy type selection, directional spawning, and
 * one-off special spawns within a wave.
 *
 * Usage:
 *   const waves = [
 *       {
 *           duration: 45,
 *           spawnInterval: 3,
 *           mix: [{ type: 'skeleton', weight: 7 }, { type: 'archer', weight: 3 }],
 *           spawnDirs: ['N', 'S', 'E', 'W'],
 *           specials: [{ atTime: 20, type: 'boss', dir: 'N' }],
 *       },
 *       // ... more waves
 *   ];
 *
 *   const wm = new WaveManager(waves, {
 *       breatherDuration: 5,
 *       spawnHandler(type, spawnX, spawnY, dir) { ... },
 *       bounds: { width: 800, height: 600 },
 *   });
 *
 *   wm.startWaves();
 *   // In game loop:
 *   wm.update(dt);
 */

import { EventBus } from '../core/EventBus.js';

// ── WaveManager states ────────────────────────────────────────────────────────

const WM_STATE = Object.freeze({
    IDLE:      'IDLE',
    ACTIVE:    'ACTIVE',
    BREATHER:  'BREATHER',
    COMPLETE:  'COMPLETE',
});

// ── Helper ────────────────────────────────────────────────────────────────────

function weightedPick(mix) {
    const total = mix.reduce((s, m) => s + m.weight, 0);
    let r = Math.random() * total;
    for (const m of mix) {
        r -= m.weight;
        if (r <= 0) return m.type;
    }
    return mix[mix.length - 1].type;
}

// ── WaveManager ───────────────────────────────────────────────────────────────

export class WaveManager {
    /**
     * @param {Array<object>} waveData  Array of wave definitions
     *   Each wave: { duration, spawnInterval, mix: [{type, weight}], spawnDirs: string[], specials?: [{atTime, type, dir}] }
     * @param {object} options
     * @param {function} options.spawnHandler  Called to spawn an entity: (type, x, y, dir) => void
     * @param {{width: number, height: number}} options.bounds  Spawn boundary dimensions
     * @param {number}   [options.breatherDuration=5]  Seconds between waves
     * @param {number}   [options.spawnMargin=60]   Offset outside bounds for spawn points
     * @param {number}   [options.spawnJitter=80]   Random positional jitter for spawns
     * @param {number}   [options.cleanupTimeout=30] Extra seconds after wave timer to force-end wave
     * @param {function} [options.isWaveClear]  () => boolean — return true when all enemies are dead (used for wave-end check)
     */
    constructor(waveData, {
        spawnHandler,
        bounds,
        breatherDuration = 5,
        spawnMargin = 60,
        spawnJitter = 80,
        cleanupTimeout = 30,
        isWaveClear = null,
    }) {
        this._waveData         = waveData;
        this._spawnHandler     = spawnHandler;
        this._bounds           = bounds;
        this._breatherDuration = breatherDuration;
        this._spawnMargin      = spawnMargin;
        this._spawnJitter      = spawnJitter;
        this._cleanupTimeout   = cleanupTimeout;
        this._isWaveClear      = isWaveClear;

        // ── State ──────────────────────────────────────────────────────────
        this._state          = WM_STATE.IDLE;
        this._waveIndex      = 0;    // 0-based
        this._waveTimer      = 0;
        this._spawnTimer     = 0;
        this._breatherTimer  = 0;
        this._specialsDone   = new Set();

        // Callbacks
        this.onWaveStart     = null; // (waveNumber) => void
        this.onWaveBreather  = null; // (waveNumber) => void
        this.onComplete      = null; // () => void
    }

    // ── Accessors ─────────────────────────────────────────────────────────────

    get waveNumber()       { return this._waveIndex + 1; }
    get totalWaves()       { return this._waveData.length; }
    get isActive()         { return this._state === WM_STATE.ACTIVE; }
    get isBreather()       { return this._state === WM_STATE.BREATHER; }
    get isComplete()       { return this._state === WM_STATE.COMPLETE; }
    get isIdle()           { return this._state === WM_STATE.IDLE; }
    get state()            { return this._state; }

    get breatherFraction() { return this._breatherTimer / this._breatherDuration; }
    get breatherTimeLeft() { return Math.ceil(this._breatherDuration - this._breatherTimer); }

    get waveTimeLeft() {
        const data = this._waveData[this._waveIndex];
        if (!data) return 0;
        return Math.ceil(Math.max(0, data.duration - this._waveTimer));
    }

    // ── Lifecycle ─────────────────────────────────────────────────────────────

    reset() {
        this._waveIndex     = 0;
        this._state         = WM_STATE.IDLE;
        this._waveTimer     = 0;
        this._spawnTimer    = 0;
        this._breatherTimer = 0;
        this._specialsDone  = new Set();
    }

    startWaves() {
        this._waveIndex = 0;
        this._startWave();
    }

    _startWave() {
        this._state        = WM_STATE.ACTIVE;
        this._waveTimer    = 0;
        this._spawnTimer   = 0;
        this._specialsDone = new Set();
        this.onWaveStart?.(this.waveNumber);
        EventBus.emit('wave:start', { wave: this.waveNumber });
    }

    // ── Update ────────────────────────────────────────────────────────────────

    update(dt) {
        if (this._state === WM_STATE.ACTIVE) {
            this._waveTimer  += dt;
            this._spawnTimer += dt;

            const data = this._waveData[this._waveIndex];

            // Regular spawning
            if (this._spawnTimer >= data.spawnInterval) {
                this._spawnTimer = 0;
                this._spawnFromMix(data);
            }

            // Special one-off spawns
            if (data.specials) {
                for (const spec of data.specials) {
                    const key = `${spec.atTime}_${spec.type}_${spec.dir}`;
                    if (!this._specialsDone.has(key) && this._waveTimer >= spec.atTime) {
                        this._specialsDone.add(key);
                        const { x, y } = this._dirToPosition(spec.dir);
                        this._spawnHandler(spec.type, x, y, spec.dir);
                    }
                }
            }

            // Wave ends when timer expires and arena is clear (or cleanup timeout)
            if (this._waveTimer >= data.duration) {
                const clear = this._isWaveClear ? this._isWaveClear() : true;
                if (clear || this._waveTimer >= data.duration + this._cleanupTimeout) {
                    this._endWave();
                }
            }
        } else if (this._state === WM_STATE.BREATHER) {
            this._breatherTimer += dt;
            if (this._breatherTimer >= this._breatherDuration) {
                this._waveIndex++;
                if (this._waveIndex >= this._waveData.length) {
                    this._state = WM_STATE.COMPLETE;
                    this.onComplete?.();
                    EventBus.emit('wave:complete');
                } else {
                    this._startWave();
                }
            }
        }
    }

    _endWave() {
        this._state         = WM_STATE.BREATHER;
        this._breatherTimer = 0;
        this.onWaveBreather?.(this.waveNumber);
        EventBus.emit('wave:breather', { wave: this.waveNumber });
    }

    // ── Spawning ──────────────────────────────────────────────────────────────

    _spawnFromMix(data) {
        const type = weightedPick(data.mix);
        const dir  = data.spawnDirs[Math.floor(Math.random() * data.spawnDirs.length)];
        const { x, y } = this._dirToPosition(dir);
        this._spawnHandler(type, x, y, dir);
    }

    _dirToPosition(dir) {
        const W = this._bounds.width;
        const H = this._bounds.height;
        const m = this._spawnMargin;
        const jitter = () => (Math.random() * 2 - 1) * this._spawnJitter;

        switch (dir) {
            case 'N': return { x: W / 2 + jitter(), y: -m };
            case 'S': return { x: W / 2 + jitter(), y: H + m };
            case 'E': return { x: W + m,            y: H / 2 + jitter() };
            case 'W': return { x: -m,               y: H / 2 + jitter() };
            default:  return { x: W / 2,             y: -m };
        }
    }
}
