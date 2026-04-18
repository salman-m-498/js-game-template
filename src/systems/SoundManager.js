/**
 * SoundManager.js — Web Audio API sound system
 *
 * Routing: source → sfxGain/bgmGain → masterGain → destination
 * Features: preloading, BGM crossfade, SFX ducking, concurrent-instance
 *           limiting, localStorage volume persistence.
 *
 * Usage:
 *   const sound = new SoundManager({ storageKey: 'my-game-audio' });
 *   await sound.preloadAll({
 *       bgm_title: 'assets/audio/title.ogg',
 *       sfx_jump:  'assets/audio/jump.wav',
 *   });
 *
 *   sound.playBGM('bgm_title');
 *   sound.playSFX('sfx_jump');
 *   sound.setVolume('master', 0.6);
 */

// ── Ducking: BGM dips when SFX plays so SFX punches through ───────────────────
const DUCK_AMOUNT      = 0.35;
const DUCK_ATTACK      = 0.04;   // seconds to duck down
const DUCK_RELEASE     = 0.35;   // seconds to come back up
const MAX_CONCURRENT   = 4;      // per-key simultaneous limit

// ── Default volumes ───────────────────────────────────────────────────────────
const DEFAULT_BGM_VOL    = 0.4;
const DEFAULT_SFX_VOL    = 0.5;
const DEFAULT_MASTER_VOL = 0.8;

export class SoundManager {
    /**
     * @param {object} [options]
     * @param {string} [options.storageKey]  localStorage key for volume persistence
     * @param {number} [options.bgmVolume]   default BGM volume 0-1
     * @param {number} [options.sfxVolume]   default SFX volume 0-1
     * @param {number} [options.masterVolume] default master volume 0-1
     * @param {number} [options.maxConcurrent] max simultaneous instances per key
     */
    constructor({
        storageKey = 'game-audio-settings',
        bgmVolume = DEFAULT_BGM_VOL,
        sfxVolume = DEFAULT_SFX_VOL,
        masterVolume = DEFAULT_MASTER_VOL,
        maxConcurrent = MAX_CONCURRENT,
    } = {}) {
        this._storageKey    = storageKey;
        this._maxConcurrent = maxConcurrent;

        /** @type {AudioContext|null} */
        this._ctx       = null;
        this._buffers   = new Map();     // key → AudioBuffer
        this._active    = new Map();     // key → Set of active source nodes
        this._ready     = false;
        this._suspended = true;

        // Volume state (loaded from localStorage or defaults)
        const saved = this._loadSettings();
        this._bgmVol    = saved.bgm    ?? bgmVolume;
        this._sfxVol    = saved.sfx    ?? sfxVolume;
        this._masterVol = saved.master ?? masterVolume;

        // BGM state
        this._currentBGM     = null;     // key
        this._bgmSource      = null;     // AudioBufferSourceNode
        this._bgmGainNode    = null;
        this._bgmTargetVol   = this._bgmVol;

        // Duck tracking
        this._duckCount      = 0;

        // Bind gesture handler so we can remove it later
        this._resumeHandler = () => this._resumeContext();
    }

    // ── Initialise AudioContext (lazy, on first use) ──────────────────────────

    _ensureContext() {
        if (this._ctx) return this._ctx;
        this._ctx = new (window.AudioContext || window.webkitAudioContext)();

        // Master gain
        this._masterGain = this._ctx.createGain();
        this._masterGain.gain.value = this._masterVol;
        this._masterGain.connect(this._ctx.destination);

        // BGM channel gain
        this._bgmGain = this._ctx.createGain();
        this._bgmGain.gain.value = this._bgmVol;
        this._bgmGain.connect(this._masterGain);

        // SFX channel gain
        this._sfxGain = this._ctx.createGain();
        this._sfxGain.gain.value = this._sfxVol;
        this._sfxGain.connect(this._masterGain);

        // Listen for user gesture to resume suspended context
        if (this._ctx.state === 'suspended') {
            this._suspended = true;
            for (const evt of ['click', 'keydown', 'pointerdown', 'touchstart']) {
                document.addEventListener(evt, this._resumeHandler, { once: false, passive: true });
            }
        } else {
            this._suspended = false;
        }

        return this._ctx;
    }

    _resumeContext() {
        if (!this._ctx || this._ctx.state !== 'suspended') {
            if (this._ctx) this._suspended = false;
            return;
        }
        this._ctx.resume().then(() => {
            this._suspended = false;
            for (const evt of ['click', 'keydown', 'pointerdown', 'touchstart']) {
                document.removeEventListener(evt, this._resumeHandler);
            }
        });
    }

    // ── Preload audio buffers ─────────────────────────────────────────────────

    /**
     * Preload audio files from a key→path manifest.
     * @param {Object<string, string>} manifest  { key: 'path/to/file.ogg', ... }
     * @returns {Promise<void>}
     */
    async preloadAll(manifest) {
        const ctx = this._ensureContext();
        const entries = Object.entries(manifest);
        const total = entries.length;

        const promises = entries.map(async ([key, url]) => {
            try {
                const resp = await fetch(url);
                if (!resp.ok) {
                    console.warn(`[SoundManager] Failed to fetch ${url}: ${resp.status}`);
                    return;
                }
                const arrayBuf = await resp.arrayBuffer();
                const audioBuf = await ctx.decodeAudioData(arrayBuf);
                this._buffers.set(key, audioBuf);
            } catch (e) {
                console.warn(`[SoundManager] Could not decode ${key}:`, e);
            }
        });

        await Promise.all(promises);
        this._ready = true;
        console.log(`[SoundManager] Loaded ${this._buffers.size}/${total} audio files`);
    }

    get ready() { return this._ready; }

    // ── BGM playback ──────────────────────────────────────────────────────────

    /**
     * Play a BGM track with optional crossfade.
     * @param {string} key - Sound key
     * @param {object} [opts]
     * @param {number} [opts.fadeIn=1.0] - Fade-in duration in seconds
     */
    playBGM(key, { fadeIn = 1.0 } = {}) {
        if (!this._ready || this._currentBGM === key) return;
        const buf = this._buffers.get(key);
        if (!buf) return;

        const ctx = this._ctx;
        const now = ctx.currentTime;

        // Fade out current BGM if any
        if (this._bgmSource) {
            const oldGain = this._bgmSourceGain;
            const oldSource = this._bgmSource;
            if (oldGain) {
                oldGain.gain.setValueAtTime(oldGain.gain.value, now);
                oldGain.gain.linearRampToValueAtTime(0, now + fadeIn * 0.8);
            }
            setTimeout(() => {
                try { oldSource.stop(); } catch (_) { /* already stopped */ }
            }, fadeIn * 800 + 50);
        }

        // Create new source
        const source = ctx.createBufferSource();
        source.buffer = buf;
        source.loop = true;

        // Per-source gain for crossfade control
        const sourceGain = ctx.createGain();
        sourceGain.gain.setValueAtTime(0, now);
        sourceGain.gain.linearRampToValueAtTime(1, now + fadeIn);

        source.connect(sourceGain);
        sourceGain.connect(this._bgmGain);
        source.start(0);

        this._bgmSource     = source;
        this._bgmSourceGain = sourceGain;
        this._currentBGM    = key;
    }

    /** Stop BGM with optional fade-out. */
    stopBGM(fadeOut = 1.0) {
        if (!this._bgmSource) return;
        const ctx = this._ctx;
        const now = ctx.currentTime;
        const gain = this._bgmSourceGain;
        const src  = this._bgmSource;

        if (gain) {
            gain.gain.setValueAtTime(gain.gain.value, now);
            gain.gain.linearRampToValueAtTime(0, now + fadeOut);
        }
        setTimeout(() => {
            try { src.stop(); } catch (_) { /* ok */ }
        }, fadeOut * 1000 + 50);

        this._bgmSource     = null;
        this._bgmSourceGain = null;
        this._currentBGM    = null;
    }

    /** Temporarily duck BGM volume (e.g. on pause). */
    duckBGM(fraction = 0.5) {
        if (!this._bgmGain || !this._ctx) return;
        this._bgmGain.gain.setTargetAtTime(
            this._bgmVol * fraction,
            this._ctx.currentTime,
            0.15
        );
    }

    /** Restore BGM to full channel volume. */
    restoreBGM() {
        if (!this._bgmGain || !this._ctx) return;
        this._bgmGain.gain.setTargetAtTime(
            this._bgmVol,
            this._ctx.currentTime,
            0.15
        );
    }

    // ── SFX playback ─────────────────────────────────────────────────────────

    /**
     * Play a one-shot SFX.
     * @param {string} key
     * @param {object} [opts]
     * @param {number} [opts.volume=1]        Relative volume multiplier
     * @param {number} [opts.pitchVariance=0.05] Random detune range (±)
     * @param {'sfx'|'master'} [opts.output='sfx'] Route through SFX bus or direct to master
     */
    playSFX(key, { volume = 1, pitchVariance = 0.05, output = 'sfx' } = {}) {
        if (!this._ready) return;
        const buf = this._buffers.get(key);
        if (!buf) return;

        // Enforce concurrent limit
        if (!this._active.has(key)) this._active.set(key, new Set());
        const activeSet = this._active.get(key);
        if (activeSet.size >= this._maxConcurrent) return;

        const ctx = this._ctx;
        const source = ctx.createBufferSource();
        source.buffer = buf;

        // Random pitch variance for natural feel
        if (pitchVariance > 0) {
            source.detune.value = (Math.random() * 2 - 1) * pitchVariance * 1200;
        }

        // Per-instance gain for volume control
        const gain = ctx.createGain();
        gain.gain.value = volume;
        source.connect(gain);
        gain.connect(output === 'master' ? this._masterGain : this._sfxGain);

        // Track active instance
        activeSet.add(source);
        source.onended = () => {
            activeSet.delete(source);
            this._unduck();
        };

        source.start(0);
        this._duck();
    }

    /**
     * Play a random SFX from an array of keys.
     * @param {string[]} keys
     * @param {object} [opts]
     */
    playRandomSFX(keys, opts) {
        if (!keys || keys.length === 0) return;
        const key = keys[Math.floor(Math.random() * keys.length)];
        this.playSFX(key, opts);
    }

    // ── BGM ducking (SFX punches through) ─────────────────────────────────────

    _duck() {
        this._duckCount++;
        if (this._duckCount === 1 && this._bgmGain && this._ctx) {
            this._bgmGain.gain.setTargetAtTime(
                this._bgmVol * DUCK_AMOUNT,
                this._ctx.currentTime,
                DUCK_ATTACK
            );
        }
    }

    _unduck() {
        this._duckCount = Math.max(0, this._duckCount - 1);
        if (this._duckCount === 0 && this._bgmGain && this._ctx) {
            this._bgmGain.gain.setTargetAtTime(
                this._bgmVol,
                this._ctx.currentTime,
                DUCK_RELEASE
            );
        }
    }

    // ── Volume controls ───────────────────────────────────────────────────────

    /** @param {'bgm'|'sfx'|'master'} channel @param {number} value 0-1 */
    setVolume(channel, value) {
        value = Math.max(0, Math.min(1, value));
        switch (channel) {
            case 'bgm':
                this._bgmVol = value;
                if (this._bgmGain) {
                    this._bgmGain.gain.setTargetAtTime(value, this._ctx.currentTime, 0.05);
                }
                break;
            case 'sfx':
                this._sfxVol = value;
                if (this._sfxGain) {
                    this._sfxGain.gain.setTargetAtTime(value, this._ctx.currentTime, 0.05);
                }
                break;
            case 'master':
                this._masterVol = value;
                if (this._masterGain) {
                    this._masterGain.gain.setTargetAtTime(value, this._ctx.currentTime, 0.05);
                }
                break;
        }
        this._saveSettings();
    }

    /** @param {'bgm'|'sfx'|'master'} channel @returns {number} 0-1 */
    getVolume(channel) {
        switch (channel) {
            case 'bgm':    return this._bgmVol;
            case 'sfx':    return this._sfxVol;
            case 'master': return this._masterVol;
            default:       return 0;
        }
    }

    /** Reset all volumes to defaults and clear saved settings. */
    resetSettings() {
        this._bgmVol = DEFAULT_BGM_VOL;
        this._sfxVol = DEFAULT_SFX_VOL;
        this._masterVol = DEFAULT_MASTER_VOL;

        if (this._bgmGain && this._ctx) {
            this._bgmGain.gain.setTargetAtTime(this._bgmVol, this._ctx.currentTime, 0.05);
        }
        if (this._sfxGain && this._ctx) {
            this._sfxGain.gain.setTargetAtTime(this._sfxVol, this._ctx.currentTime, 0.05);
        }
        if (this._masterGain && this._ctx) {
            this._masterGain.gain.setTargetAtTime(this._masterVol, this._ctx.currentTime, 0.05);
        }

        try {
            localStorage.removeItem(this._storageKey);
        } catch (_) {}
    }

    // ── Persistence ───────────────────────────────────────────────────────────

    _saveSettings() {
        try {
            localStorage.setItem(this._storageKey, JSON.stringify({
                bgm:    this._bgmVol,
                sfx:    this._sfxVol,
                master: this._masterVol,
            }));
        } catch (_) { /* storage full or disabled */ }
    }

    _loadSettings() {
        try {
            const raw = localStorage.getItem(this._storageKey);
            if (raw) return JSON.parse(raw);
        } catch (_) { /* corrupt or unavailable */ }
        return {};
    }
}
