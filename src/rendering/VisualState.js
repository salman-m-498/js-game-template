/**
 * VisualState.js
 * Per-entity visual juice controller — handles wobble, hit flash,
 * knockback tilt, death dissolve, and direction pop.
 *
 * Usage:
 *   this.vs = new VisualState();
 *
 *   // In update():
 *   this.vs.update(dt, velX, velY);
 *   if (hit) this.vs.triggerHit(impactAngle);
 *   if (dying) this.vs.triggerDeath();
 *   if (dirChanged) this.vs.triggerDirectionPop();
 *
 *   // In draw():
 *   drawSprite(ctx, img, cx, cy, w, h, this.vs);
 */
export class VisualState {
    constructor() {
        this.scaleX   = 1;
        this.scaleY   = 1;
        this.rotation = 0;   // radians

        // Wobble
        this._bobPhase    = 0;       // accumulates with time
        this._moveSpeed   = 0;
        this._tiltDir     = 0;       // -1, 0, +1

        // Hit flash
        this._tintTimer   = 0;       // frames remaining

        // Knockback tilt — lerp target
        this._tiltAngle   = 0;
        this._tiltTime    = 0;
        this._tiltDur     = 0;

        // Direction pop
        this._popTime     = 0;
        this._popDur      = 0.08;

        // Death dissolve
        this.isDying      = false;
        this._deathTime   = 0;
        this._deathDur    = 0.4;
        // ghost copy data (managed externally by entity draw)
        this.ghostAlpha   = 0;
        this.ghostOffsetY = 0;
    }

    // ── Public triggers ───────────────────────────────────────────────────────

    /** Called when entity takes a hit; impactAngle = radians from attacker */
    triggerHit(impactAngle = 0) {
        this._tintTimer = 2;
        this._tiltAngle = impactAngle;
        this._tiltTime  = 0;
        this._tiltDur   = 0.15;
    }

    /** Called on entity death — begins dissolve animation */
    triggerDeath() {
        this.isDying    = true;
        this._deathTime = 0;
        this.ghostAlpha = 0.5;
        this.ghostOffsetY = 0;
    }

    /** Called when entity changes movement direction */
    triggerDirectionPop() {
        this._popTime = 0;
    }

    // ── Per-frame update ──────────────────────────────────────────────────────

    /**
     * @param {number} dt  delta time in seconds
     * @param {number} velX  entity x-velocity
     * @param {number} velY  entity y-velocity
     * @returns {boolean} true while death animation is still playing
     */
    update(dt, velX = 0, velY = 0) {
        const speed = Math.sqrt(velX * velX + velY * velY);

        // ── Wobble ──
        this._moveSpeed = speed;
        if (speed > 10) {
            this._bobPhase += dt * 8;
            this.scaleY = 1 + Math.sin(this._bobPhase) * 0.07;
            // Lateral tilt — +-5° based on dominant horizontal direction
            this._tiltDir = velX > 5 ? 1 : velX < -5 ? -1 : 0;
        } else {
            this._bobPhase = 0;
            this.scaleY    = 1;
            this._tiltDir  = 0;
        }

        // ── Hit tint (frame-based) ──
        if (this._tintTimer > 0) this._tintTimer--;

        // ── Knockback tilt ──
        if (this._tiltDur > 0) {
            this._tiltTime += dt;
            const t = Math.min(this._tiltTime / this._tiltDur, 1);
            this.rotation = this._tiltAngle * (1 - t);
            if (t >= 1) { this._tiltDur = 0; this.rotation = 0; }
        }

        // ── Direction pop ──
        if (this._popTime < this._popDur) {
            this._popTime += dt;
            const t = this._popTime / this._popDur;
            const popScale = 1 + 0.1 * Math.sin(t * Math.PI);
            this.scaleX = popScale;
        } else {
            this.scaleX = 1;
        }

        // ── Death dissolve ──
        if (this.isDying) {
            this._deathTime += dt;
            const t = Math.min(this._deathTime / this._deathDur, 1);
            this.scaleX   = 1 - t;
            this.scaleY   = 1 - t;
            this.rotation = t * Math.PI * 4; // 720° spin
            // Ghost rises and fades
            this.ghostAlpha   = 0.5 * (1 - t);
            this.ghostOffsetY = -40 * t;
            return t < 1; // still animating
        }

        return false; // not dying
    }

    /** Whether the tint white overlay should be drawn this frame */
    get isTinted() { return this._tintTimer > 0; }

    /** Current lateral tilt in radians (movement bob tilt) */
    get lateralTilt() { return this._tiltDir * (5 * Math.PI / 180); }

    /** True once death animation has fully completed */
    get deathComplete() {
        return this.isDying && this._deathTime >= this._deathDur;
    }
}

// ── Global draw helpers ───────────────────────────────────────────────────────

/**
 * Draw an elliptical ground shadow beneath a sprite.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} cx  center X
 * @param {number} cy  center Y
 * @param {number} w   sprite width
 * @param {number} h   sprite height
 * @param {number} [alpha=0.2]
 */
export function drawGroundShadow(ctx, cx, cy, w, h, alpha = 0.2) {
    const radiusX = Math.max(12, w * 0.32);
    const radiusY = Math.max(5, h * 0.14);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.ellipse(cx, cy + h * 0.34, radiusX, radiusY, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

/**
 * Draw a sprite image centred at (cx, cy) with VisualState modifiers applied.
 * Falls back to a coloured rectangle if img is null (useful as placeholder).
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {HTMLImageElement|null} img
 * @param {number} cx   world-space centre X
 * @param {number} cy   world-space centre Y
 * @param {number} w    draw width
 * @param {number} h    draw height
 * @param {VisualState} vs
 * @param {string} [fallbackColor]  colour used when img is null
 */
export function drawSprite(ctx, img, cx, cy, w, h, vs, fallbackColor = '#888') {
    drawGroundShadow(ctx, cx, cy, w, h, vs.isDying ? 0.14 : 0.26);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(vs.rotation + vs.lateralTilt);
    ctx.scale(vs.scaleX, vs.scaleY);

    if (img) {
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
    } else {
        ctx.fillStyle = fallbackColor;
        ctx.fillRect(-w / 2, -h / 2, w, h);
    }

    // Hit-flash overlay
    if (vs.isTinted) {
        if (img) {
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.72;
            ctx.drawImage(img, -w / 2, -h / 2, w, h);
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = 'source-over';
        } else {
            ctx.fillStyle = 'rgba(255,255,255,0.65)';
            ctx.fillRect(-w / 2, -h / 2, w, h);
        }
    }

    ctx.restore();

    // Ghost copy for death dissolve (drawn without the scale-to-zero)
    if (vs.isDying && vs.ghostAlpha > 0) {
        ctx.save();
        ctx.globalAlpha = vs.ghostAlpha;
        ctx.translate(cx, cy + vs.ghostOffsetY);
        if (img) {
            ctx.drawImage(img, -w / 2, -h / 2, w, h);
        } else {
            ctx.fillStyle = fallbackColor;
            ctx.fillRect(-w / 2, -h / 2, w, h);
        }
        ctx.restore();
    }
}
