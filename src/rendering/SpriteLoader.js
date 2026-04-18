/**
 * SpriteLoader.js
 * Loads and caches HTMLImageElement instances by key.
 *
 * Usage:
 *   const loader = new SpriteLoader();
 *   await loader.load([
 *     { key: 'player', path: 'assets/player.png' },
 *     { key: 'enemy',  path: 'assets/enemy.png'  },
 *   ]);
 *   const img = loader.get('player');
 */
export class SpriteLoader {
    constructor() {
        /** @type {Map<string, HTMLImageElement>} */
        this._cache = new Map();
        this._total    = 0;
        this._loaded   = 0;
        this._failed   = 0;
    }

    /** 0–1 loading progress */
    get progress() {
        return this._total === 0 ? 1 : (this._loaded + this._failed) / this._total;
    }

    /**
     * Load a manifest of image assets.
     * @param {Array<{key: string, path: string}>} manifest
     * @returns {Promise<void>} resolves when all images have settled
     */
    load(manifest) {
        this._total  = manifest.length;
        this._loaded = 0;
        this._failed = 0;

        if (manifest.length === 0) return Promise.resolve();

        return new Promise((resolve) => {
            let settled = 0;
            const onSettle = () => {
                settled++;
                if (settled === manifest.length) resolve();
            };

            for (const { key, path } of manifest) {
                const img = new Image();
                img.onload = () => {
                    this._cache.set(key, img);
                    this._loaded++;
                    onSettle();
                };
                img.onerror = () => {
                    console.warn(`SpriteLoader: failed to load "${path}" (key="${key}")`);
                    this._failed++;
                    onSettle();
                };
                img.src = path;
            }
        });
    }

    /**
     * Retrieve a loaded image by key.
     * Returns null if the key was not loaded or failed.
     * @param {string} key
     * @returns {HTMLImageElement|null}
     */
    get(key) {
        return this._cache.get(key) ?? null;
    }
}
