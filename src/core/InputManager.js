/**
 * InputManager.js
 * Centralised keyboard, mouse, and touch input handler.
 *
 * Usage:
 *   const input = new InputManager(canvas);
 *
 *   // Polling (inside game loop):
 *   input.isDown('Space')           // held
 *   input.isJustPressed('ArrowUp')  // pressed this frame
 *   input.isJustReleased('ArrowUp') // released this frame
 *   input.mouse.x / input.mouse.y  // canvas-relative mouse coords
 *   input.mouse.left / .right       // mouse button state
 *
 *   // Must call once per frame to clear "just" flags:
 *   input.update();
 *
 *   // Clean up:
 *   input.destroy();
 */

export class InputManager {
    constructor(canvas) {
        this._canvas = canvas;
        this._isPointerLocked = false;
        this._mouseMovedSinceLastFrame = false;
        this._gamepad = {
            connected: false,
            leftX: 0, leftY: 0,
            rightX: 0, rightY: 0,
            aPressed: false, startPressed: false, rightPressed: false,
            justAPressed: false, justStartPressed: false, justRightPressed: false,
        };
        this._prevGamepadButtons = {
            aPressed: false, startPressed: false, rightPressed: false,
        };

        this._down         = new Set();
        this._justPressed  = new Set();
        this._justReleased = new Set();

        this.mouse = { x: 0, y: 0, left: false, right: false, middle: false,
                       justLeft: false, justRight: false, wheel: 0 };

        this._onKeyDown    = this._onKeyDown.bind(this);
        this._onKeyUp      = this._onKeyUp.bind(this);
        this._onMouseMove  = this._onMouseMove.bind(this);
        this._onMouseDown  = this._onMouseDown.bind(this);
        this._onMouseUp    = this._onMouseUp.bind(this);
        this._onWheel      = this._onWheel.bind(this);
        this._onTouchStart = this._onTouchStart.bind(this);
        this._onTouchEnd   = this._onTouchEnd.bind(this);
        this._onPointerLockChange = this._onPointerLockChange.bind(this);

        window.addEventListener('keydown',    this._onKeyDown,    { passive: true });
        window.addEventListener('keyup',      this._onKeyUp,      { passive: true });
        canvas.addEventListener('mousemove',  this._onMouseMove,  { passive: true });
        canvas.addEventListener('mousedown',  this._onMouseDown,  { passive: true });
        canvas.addEventListener('mouseup',    this._onMouseUp,    { passive: true });
        canvas.addEventListener('wheel',      this._onWheel,      { passive: true });
        canvas.addEventListener('touchstart', this._onTouchStart, { passive: true });
        canvas.addEventListener('touchend',   this._onTouchEnd,   { passive: true });
        document.addEventListener('pointerlockchange', this._onPointerLockChange);
        document.addEventListener('webkitpointerlockchange', this._onPointerLockChange);

        canvas.setAttribute('tabindex', '0');
    }

    // ── Key events ────────────────────────────────────────────────────────────

    _onKeyDown(e) {
        if (!this._down.has(e.code)) this._justPressed.add(e.code);
        this._down.add(e.code);
    }

    _onKeyUp(e) {
        this._down.delete(e.code);
        this._justReleased.add(e.code);
    }

    // ── Mouse events ──────────────────────────────────────────────────────────

    _getCanvasPos(clientX, clientY) {
        const rect   = this._canvas.getBoundingClientRect();
        const scaleX = this._canvas.width  / rect.width;
        const scaleY = this._canvas.height / rect.height;
        return {
            x: (clientX - rect.left) * scaleX,
            y: (clientY - rect.top)  * scaleY
        };
    }

    _onMouseMove(e) {
        const prevX = this.mouse.x;
        const prevY = this.mouse.y;

        if (this._isPointerLocked) {
            const dx = e.movementX || e.webkitMovementX || 0;
            const dy = e.movementY || e.webkitMovementY || 0;
            this.mouse.x = Math.max(0, Math.min(this._canvas.width, this.mouse.x + dx));
            this.mouse.y = Math.max(0, Math.min(this._canvas.height, this.mouse.y + dy));
            if (dx !== 0 || dy !== 0) this._mouseMovedSinceLastFrame = true;
            return;
        }
        const pos = this._getCanvasPos(e.clientX, e.clientY);
        this.mouse.x = pos.x;
        this.mouse.y = pos.y;
        if (Math.abs(this.mouse.x - prevX) > 0.01 || Math.abs(this.mouse.y - prevY) > 0.01) {
            this._mouseMovedSinceLastFrame = true;
        }
    }

    _onPointerLockChange() {
        const lockedEl = document.pointerLockElement || document.webkitPointerLockElement;
        this._isPointerLocked = lockedEl === this._canvas;
    }

    _onMouseDown(e) {
        if (e.button === 0) { this.mouse.left   = true; this.mouse.justLeft  = true; }
        if (e.button === 1)   this.mouse.middle = true;
        if (e.button === 2) { this.mouse.right  = true; this.mouse.justRight = true; }
    }

    _onMouseUp(e) {
        if (e.button === 0) this.mouse.left   = false;
        if (e.button === 1) this.mouse.middle = false;
        if (e.button === 2) this.mouse.right  = false;
    }

    _onWheel(e) {
        this.mouse.wheel = e.deltaY;
    }

    // ── Touch → mouse proxy ───────────────────────────────────────────────────

    _onTouchStart(e) {
        const t = e.touches[0];
        if (!t) return;
        const pos = this._getCanvasPos(t.clientX, t.clientY);
        this.mouse.x = pos.x;
        this.mouse.y = pos.y;
        this.mouse.left = true;
        this.mouse.justLeft = true;
    }

    _onTouchEnd() {
        this.mouse.left = false;
    }

    // ── Gamepad ───────────────────────────────────────────────────────────────

    _applyDeadzone(value, deadzone = 0.2) {
        return Math.abs(value) >= deadzone ? value : 0;
    }

    _pollGamepad() {
        const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
        const pad = Array.from(pads || []).find(Boolean);
        if (!pad) {
            this._gamepad.connected = false;
            this._gamepad.leftX = 0;
            this._gamepad.leftY = 0;
            this._gamepad.rightX = 0;
            this._gamepad.rightY = 0;
            this._gamepad.aPressed = false;
            this._gamepad.startPressed = false;
            this._gamepad.rightPressed = false;
            this._gamepad.justAPressed = false;
            this._gamepad.justStartPressed = false;
            this._gamepad.justRightPressed = false;
            return;
        }

        // D-pad
        const dpadX = (pad.buttons[15]?.pressed ? 1 : 0) - (pad.buttons[14]?.pressed ? 1 : 0);
        const dpadY = (pad.buttons[13]?.pressed ? 1 : 0) - (pad.buttons[12]?.pressed ? 1 : 0);

        // Analog sticks
        const leftX  = this._applyDeadzone(pad.axes[0] || 0);
        const leftY  = this._applyDeadzone(pad.axes[1] || 0);
        const rightX = this._applyDeadzone(pad.axes[2] || 0);
        const rightY = this._applyDeadzone(pad.axes[3] || 0);

        // Buttons: A (0), Start (9), Right bumper/trigger (5, 7)
        const aPressed     = !!pad.buttons[0]?.pressed;
        const startPressed = !!pad.buttons[9]?.pressed;
        const rightPressed = !!pad.buttons[5]?.pressed || !!pad.buttons[7]?.pressed;

        this._gamepad.connected = true;
        this._gamepad.leftX  = dpadX !== 0 ? dpadX : leftX;
        this._gamepad.leftY  = dpadY !== 0 ? dpadY : leftY;
        this._gamepad.rightX = rightX;
        this._gamepad.rightY = rightY;
        this._gamepad.aPressed     = aPressed;
        this._gamepad.startPressed = startPressed;
        this._gamepad.rightPressed = rightPressed;
        this._gamepad.justAPressed     = aPressed && !this._prevGamepadButtons.aPressed;
        this._gamepad.justStartPressed = startPressed && !this._prevGamepadButtons.startPressed;
        this._gamepad.justRightPressed = rightPressed && !this._prevGamepadButtons.rightPressed;
    }

    // ── Public API ────────────────────────────────────────────────────────────

    isDown(code)         { return this._down.has(code); }
    isJustPressed(code)  { return this._justPressed.has(code); }
    isJustReleased(code) { return this._justReleased.has(code); }

    /** Poll and return current gamepad state. */
    getGamepadState() { this._pollGamepad(); return this._gamepad; }

    /** Returns true if the mouse moved since last frame, then resets the flag. */
    consumeMouseMoved() {
        const moved = this._mouseMovedSinceLastFrame;
        this._mouseMovedSinceLastFrame = false;
        return moved;
    }

    /** Manually set mouse position (clamped to canvas). */
    setMousePosition(x, y) {
        this.mouse.x = Math.max(0, Math.min(this._canvas.width, x));
        this.mouse.y = Math.max(0, Math.min(this._canvas.height, y));
    }

    /** Call once per frame at the END of your update step. */
    update() {
        this._pollGamepad();
        this._prevGamepadButtons.aPressed     = this._gamepad.aPressed;
        this._prevGamepadButtons.startPressed = this._gamepad.startPressed;
        this._prevGamepadButtons.rightPressed = this._gamepad.rightPressed;
        this._justPressed.clear();
        this._justReleased.clear();
        this.mouse.justLeft  = false;
        this.mouse.justRight = false;
        this.mouse.wheel     = 0;
        this._mouseMovedSinceLastFrame = false;
    }

    /** Remove all event listeners. Call when tearing down the game. */
    destroy() {
        window.removeEventListener('keydown',    this._onKeyDown);
        window.removeEventListener('keyup',      this._onKeyUp);
        this._canvas.removeEventListener('mousemove',  this._onMouseMove);
        this._canvas.removeEventListener('mousedown',  this._onMouseDown);
        this._canvas.removeEventListener('mouseup',    this._onMouseUp);
        this._canvas.removeEventListener('wheel',      this._onWheel);
        this._canvas.removeEventListener('touchstart', this._onTouchStart);
        this._canvas.removeEventListener('touchend',   this._onTouchEnd);
        document.removeEventListener('pointerlockchange', this._onPointerLockChange);
        document.removeEventListener('webkitpointerlockchange', this._onPointerLockChange);
    }
}
