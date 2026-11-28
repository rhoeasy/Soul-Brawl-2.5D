import { InputState, P2PInputPacket } from './types';

export const BIT_LEFT = 1 << 0;
export const BIT_RIGHT = 1 << 1;
export const BIT_UP = 1 << 2;
export const BIT_DOWN = 1 << 3;
export const BIT_ATTACK = 1 << 4;
export const BIT_JUMP = 1 << 5;
export const BIT_DEFEND = 1 << 6;
export const BIT_SKILL_FWD = 1 << 7;
export const BIT_SKILL_UP = 1 << 8;
export const BIT_SKILL_DOWN = 1 << 9;
export const BIT_DASH = 1 << 10;

export function createEmptyInput(): InputState {
  return {
    left: false,
    right: false,
    up: false,
    down: false,
    attack: false,
    jump: false,
    defend: false,
    dash: false,
    skillFwd: false,
    skillUp: false,
    skillDown: false,
    attackPressed: false,
    jumpPressed: false,
    defendPressed: false,
    dashPressed: false,
    skillFwdPressed: false,
    skillUpPressed: false,
    skillDownPressed: false,
    runTriggerDir: 0,
  };
}

export function packInputPacket(frame: number, inp: InputState): P2PInputPacket {
  let b = 0;
  if (inp.left) b |= BIT_LEFT;
  if (inp.right) b |= BIT_RIGHT;
  if (inp.up) b |= BIT_UP;
  if (inp.down) b |= BIT_DOWN;
  if (inp.attack) b |= BIT_ATTACK;
  if (inp.jump) b |= BIT_JUMP;
  if (inp.defend) b |= BIT_DEFEND;
  if (inp.dash) b |= BIT_DASH;
  if (inp.skillFwd) b |= BIT_SKILL_FWD;
  if (inp.skillUp) b |= BIT_SKILL_UP;
  if (inp.skillDown) b |= BIT_SKILL_DOWN;

  let e = 0;
  if (inp.attackPressed) e |= BIT_ATTACK;
  if (inp.jumpPressed) e |= BIT_JUMP;
  if (inp.defendPressed) e |= BIT_DEFEND;
  if (inp.dashPressed) e |= BIT_DASH;
  if (inp.skillFwdPressed) e |= BIT_SKILL_FWD;
  if (inp.skillUpPressed) e |= BIT_SKILL_UP;
  if (inp.skillDownPressed) e |= BIT_SKILL_DOWN;

  return { t: 'in', f: frame, b, e, r: inp.runTriggerDir };
}

export function unpackInputPacket(pkt: P2PInputPacket): InputState {
  const b = pkt.b;
  const e = pkt.e;
  return {
    left: Boolean(b & BIT_LEFT),
    right: Boolean(b & BIT_RIGHT),
    up: Boolean(b & BIT_UP),
    down: Boolean(b & BIT_DOWN),
    attack: Boolean(b & BIT_ATTACK),
    jump: Boolean(b & BIT_JUMP),
    defend: Boolean(b & BIT_DEFEND),
    dash: Boolean(b & BIT_DASH),
    skillFwd: Boolean(b & BIT_SKILL_FWD),
    skillUp: Boolean(b & BIT_SKILL_UP),
    skillDown: Boolean(b & BIT_SKILL_DOWN),
    attackPressed: Boolean(e & BIT_ATTACK),
    jumpPressed: Boolean(e & BIT_JUMP),
    defendPressed: Boolean(e & BIT_DEFEND),
    dashPressed: Boolean(e & BIT_DASH),
    skillFwdPressed: Boolean(e & BIT_SKILL_FWD),
    skillUpPressed: Boolean(e & BIT_SKILL_UP),
    skillDownPressed: Boolean(e & BIT_SKILL_DOWN),
    runTriggerDir: pkt.r,
  };
}

interface PlayerKeyBindings {
  left: string[];
  right: string[];
  up: string[];
  down: string[];
  attack: string[];
  jump: string[];
  defend: string[];
  dash: string[];
  skillFwd: string[];
  skillUp: string[];
  skillDown: string[];
}

const P1_BINDINGS: PlayerKeyBindings = {
  left: ['KeyA'],
  right: ['KeyD'],
  up: ['KeyW'],
  down: ['KeyS'],
  attack: ['KeyJ'],
  jump: ['KeyK'],
  defend: ['KeyL'],
  dash: ['ShiftLeft', 'Space'],
  skillFwd: ['KeyU', 'Digit1'],
  skillUp: ['KeyI', 'Digit2', 'KeyQ'],
  skillDown: ['KeyO', 'Digit3'],
};

const P2_BINDINGS: PlayerKeyBindings = {
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  attack: ['Numpad1', 'Comma'],
  jump: ['Numpad2', 'Period'],
  defend: ['Numpad3', 'Slash'],
  dash: ['ShiftRight', 'Numpad0'],
  skillFwd: ['Numpad4', 'Semicolon'],
  skillUp: ['Numpad5', 'Quote'],
  skillDown: ['Numpad6', 'BracketLeft'],
};

// When only 1 player is playing locally (Survival, VS AI, or P2P), also allow Arrow keys & ShiftRight for P1
const P1_SOLO_EXTRA: Partial<PlayerKeyBindings> = {
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  dash: ['ShiftRight'],
};

export class InputManager {
  private heldCodes = new Set<string>();
  private edgeCodes = new Set<string>();
  private lastTapTime: Record<string, number> = {};
  private p1RunDir: -1 | 0 | 1 = 0;
  private p2RunDir: -1 | 0 | 1 = 0;
  private allowSoloArrows = true;
  private onPauseKey?: () => void;

  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;

  constructor(onPauseKey?: () => void) {
    this.onPauseKey = onPauseKey;
    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundBlur = this.clearAll.bind(this);
  }

  public setAllowSoloArrows(allow: boolean): void {
    this.allowSoloArrows = allow;
  }

  public attach(): void {
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    document.addEventListener('visibilitychange', this.boundBlur);
  }

  public detach(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    document.removeEventListener('visibilitychange', this.boundBlur);
    this.clearAll();
  }

  public clearAll(): void {
    this.heldCodes.clear();
    this.edgeCodes.clear();
    this.p1RunDir = 0;
    this.p2RunDir = 0;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    // Do not hijack typing inside textarea/input in P2P lobby
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      return;
    }

    if (e.code === 'Escape') {
      if (this.onPauseKey) {
        e.preventDefault();
        this.onPauseKey();
      }
      return;
    }

    if (
      e.code.startsWith('Arrow') ||
      e.code === 'Space' ||
      e.code === 'Slash' ||
      e.code === 'Quote'
    ) {
      e.preventDefault();
    }

    if (!this.heldCodes.has(e.code)) {
      this.edgeCodes.add(e.code);
      const now = performance.now();
      const prev = this.lastTapTime[e.code] ?? 0;
      const isDoubleTap = now - prev < 260;
      this.lastTapTime[e.code] = now;

      if (isDoubleTap) {
        if (e.code === 'KeyA' || (this.allowSoloArrows && e.code === 'ArrowLeft')) {
          this.p1RunDir = -1;
        } else if (e.code === 'KeyD' || (this.allowSoloArrows && e.code === 'ArrowRight')) {
          this.p1RunDir = 1;
        }
        if (!this.allowSoloArrows) {
          if (e.code === 'ArrowLeft') this.p2RunDir = -1;
          else if (e.code === 'ArrowRight') this.p2RunDir = 1;
        }
      }
    }
    this.heldCodes.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.heldCodes.delete(e.code);
  }

  private anyHeld(codes: string[]): boolean {
    for (let i = 0; i < codes.length; i++) {
      if (this.heldCodes.has(codes[i])) return true;
    }
    return false;
  }

  private anyEdge(codes: string[]): boolean {
    for (let i = 0; i < codes.length; i++) {
      if (this.edgeCodes.has(codes[i])) return true;
    }
    return false;
  }

  public samplePlayer(slot: 0 | 1): InputState {
    if (slot === 0) {
      const leftCodes = this.allowSoloArrows
        ? [...P1_BINDINGS.left, ...(P1_SOLO_EXTRA.left ?? [])]
        : P1_BINDINGS.left;
      const rightCodes = this.allowSoloArrows
        ? [...P1_BINDINGS.right, ...(P1_SOLO_EXTRA.right ?? [])]
        : P1_BINDINGS.right;
      const upCodes = this.allowSoloArrows
        ? [...P1_BINDINGS.up, ...(P1_SOLO_EXTRA.up ?? [])]
        : P1_BINDINGS.up;
      const downCodes = this.allowSoloArrows
        ? [...P1_BINDINGS.down, ...(P1_SOLO_EXTRA.down ?? [])]
        : P1_BINDINGS.down;

      const dashCodes = this.allowSoloArrows
        ? [...P1_BINDINGS.dash, ...(P1_SOLO_EXTRA.dash ?? [])]
        : P1_BINDINGS.dash;

      const state: InputState = {
        left: this.anyHeld(leftCodes),
        right: this.anyHeld(rightCodes),
        up: this.anyHeld(upCodes),
        down: this.anyHeld(downCodes),
        attack: this.anyHeld(P1_BINDINGS.attack),
        jump: this.anyHeld(P1_BINDINGS.jump),
        defend: this.anyHeld(P1_BINDINGS.defend),
        dash: this.anyHeld(dashCodes),
        skillFwd: this.anyHeld(P1_BINDINGS.skillFwd),
        skillUp: this.anyHeld(P1_BINDINGS.skillUp),
        skillDown: this.anyHeld(P1_BINDINGS.skillDown),
        attackPressed: this.anyEdge(P1_BINDINGS.attack),
        jumpPressed: this.anyEdge(P1_BINDINGS.jump),
        defendPressed: this.anyEdge(P1_BINDINGS.defend),
        dashPressed: this.anyEdge(dashCodes),
        skillFwdPressed: this.anyEdge(P1_BINDINGS.skillFwd),
        skillUpPressed: this.anyEdge(P1_BINDINGS.skillUp),
        skillDownPressed: this.anyEdge(P1_BINDINGS.skillDown),
        runTriggerDir: this.p1RunDir,
      };
      this.p1RunDir = 0;
      return state;
    }

    const state: InputState = {
      left: this.anyHeld(P2_BINDINGS.left),
      right: this.anyHeld(P2_BINDINGS.right),
      up: this.anyHeld(P2_BINDINGS.up),
      down: this.anyHeld(P2_BINDINGS.down),
      attack: this.anyHeld(P2_BINDINGS.attack),
      jump: this.anyHeld(P2_BINDINGS.jump),
      defend: this.anyHeld(P2_BINDINGS.defend),
      dash: this.anyHeld(P2_BINDINGS.dash),
      skillFwd: this.anyHeld(P2_BINDINGS.skillFwd),
      skillUp: this.anyHeld(P2_BINDINGS.skillUp),
      skillDown: this.anyHeld(P2_BINDINGS.skillDown),
      attackPressed: this.anyEdge(P2_BINDINGS.attack),
      jumpPressed: this.anyEdge(P2_BINDINGS.jump),
      defendPressed: this.anyEdge(P2_BINDINGS.defend),
      dashPressed: this.anyEdge(P2_BINDINGS.dash),
      skillFwdPressed: this.anyEdge(P2_BINDINGS.skillFwd),
      skillUpPressed: this.anyEdge(P2_BINDINGS.skillUp),
      skillDownPressed: this.anyEdge(P2_BINDINGS.skillDown),
      runTriggerDir: this.p2RunDir,
    };
    this.p2RunDir = 0;
    return state;
  }

  public flushEdges(): void {
    this.edgeCodes.clear();
  }
}
