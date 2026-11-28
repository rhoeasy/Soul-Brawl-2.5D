import { createEmptyInput } from './input';
import { WEAPON_SPECS } from './roster';
import {
  ArenaItem,
  BuffDrop,
  FighterEntity,
  InputState,
  Projectile,
  StageStructure,
} from './types';

interface AiMemory {
  decisionTimer: number;
  strafeDirZ: -1 | 0 | 1;
  retreatTimer: number;
  blockTimer: number;
  aggressiveness: number;
  lastX: number;
  lastZ: number;
  stuckTimer: number;
  escapeTimer: number;
  escapeDirZ: -1 | 1;
  jumpCooldown: number;
}

export interface StageBuffPadGoal {
  x: number;
  z: number;
  y: number;
}

export class CombatAiBrain {
  private memory = new Map<string, AiMemory>();

  public reset(): void {
    this.memory.clear();
  }

  private getMem(self: FighterEntity): AiMemory {
    let m = this.memory.get(self.uid);
    if (!m) {
      m = {
        decisionTimer: 0,
        strafeDirZ: 0,
        retreatTimer: 0,
        blockTimer: 0,
        aggressiveness: 0.55 + Math.random() * 0.25,
        lastX: self.x,
        lastZ: self.z,
        stuckTimer: 0,
        escapeTimer: 0,
        escapeDirZ: 1,
        jumpCooldown: 0,
      };
      this.memory.set(self.uid, m);
    }
    return m;
  }

  /**
   * Scene-aware 2.5D navigation helper:
   * - Detects solid building walls ahead and jumps up onto climbable platforms or routes around Z.
   * - Guides AI up Layer 1 -> Layer 2 staircases or via crisp jumps when goalY > self.y.
   */
  private steerToward(
    self: FighterEntity,
    goalX: number,
    goalZ: number,
    goalY: number,
    structures: StageStructure[],
    mem: AiMemory,
    inp: InputState,
    allowSprint: boolean
  ): void {
    // If recovering from a corner wedge, step cleanly into open front street & jump
    if (mem.escapeTimer > 0) {
      if (mem.escapeDirZ > 0) inp.down = true;
      else inp.up = true;
      if (goalX > self.x) inp.right = true;
      else inp.left = true;
      if (mem.jumpCooldown <= 0 && self.state !== 'JUMP') {
        inp.jumpPressed = true;
        mem.jumpCooldown = 0.55;
      }
      return;
    }

    let targetX = goalX;
    let targetZ = goalZ;
    let wantJump = false;

    // 1. Elevation Climbing: Goal is higher than AI's current elevation!
    if (goalY > self.y + 28) {
      // Find the next reachable platform layer heading up toward goalY
      let stepStruct: StageStructure | null = null;
      let bestScore = Infinity;

      for (const s of structures) {
        const baseH = s.baseHeight ?? 0;
        const heightGain = s.height - self.y;
        // Reachable tier: higher than us (including sky clouds via multi-jump Qinggong!)
        const maxJumpReach = s.isOneWay ? 360 : 128;
        if (heightGain <= 18 || heightGain > maxJumpReach) continue;
        if (!s.isOneWay && baseH > self.y + 24) continue;
        if (s.height > goalY + 60) continue;

        const centerX = s.x + s.width * 0.5;
        const dist = Math.abs(centerX - goalX) * 0.65 + Math.abs(centerX - self.x) * 0.35;
        if (dist < bestScore) {
          bestScore = dist;
          stepStruct = s;
        }
      }

      if (stepStruct) {
        const s = stepStruct;
        const midZ = (s.zMin + s.zMax) * 0.5;
        const inZBand = self.z >= s.zMin - 4 && self.z <= s.zMax + 4;
        const nearLeftEdge = Math.abs(self.x - s.x) < 95 && self.x <= s.x + 16;
        const nearRightEdge = Math.abs(self.x - (s.x + s.width)) < 95 && self.x >= s.x + s.width - 16;
        const nearFrontEdge =
          self.x >= s.x - 12 &&
          self.x <= s.x + s.width + 12 &&
          self.z > s.zMax - 4 &&
          self.z < s.zMax + 58;

        // Option A: Climbable ramp is close — align Z & sprint straight up the stairs!
        const leftRampDist = s.rampLeft ? Math.abs(self.x - (s.x - s.rampLeft * 0.6)) : Infinity;
        const rightRampDist = s.rampRight
          ? Math.abs(self.x - (s.x + s.width + s.rampRight * 0.6))
          : Infinity;

        if (nearFrontEdge) {
          // Standing right in front of the stage/upper deck -> jump straight up onto it!
          targetX = Math.max(s.x + 28, Math.min(s.x + s.width - 28, goalX));
          targetZ = midZ;
          wantJump = true;
        } else if (inZBand && (nearLeftEdge || nearRightEdge)) {
          // Near side edge -> if ramp exists, walk smoothly up; otherwise jump onto deck!
          targetX = s.x + s.width * 0.5;
          targetZ = midZ;
          const hasSideRamp = (nearLeftEdge && s.rampLeft) || (nearRightEdge && s.rampRight);
          if (!hasSideRamp || self.y < s.height - 45) {
            wantJump = true;
          }
        } else if (Math.min(leftRampDist, rightRampDist) < 260) {
          // Route cleanly to nearest staircase entrance
          if (leftRampDist <= rightRampDist && s.rampLeft) {
            targetX = s.x - s.rampLeft * 0.45;
          } else if (s.rampRight) {
            targetX = s.x + s.width + s.rampRight * 0.45;
          }
          targetZ = midZ;
        } else {
          // Jump from front edge closest to goal
          targetX = Math.max(s.x + 36, Math.min(s.x + s.width - 36, goalX));
          targetZ = s.zMax + 14;
        }
      }
    }

    const dx = targetX - self.x;
    const dz = targetZ - self.z;
    const moveDirX = dx > 14 ? 1 : dx < -14 ? -1 : 0;

    // 2. Forward Solid-Wall Obstacle Detection (skips one-way sky cloud platforms!)
    if (moveDirX !== 0) {
      const probeX = self.x + moveDirX * 48;
      for (const s of structures) {
        if (s.isOneWay) continue;
        const baseH = s.baseHeight ?? 0;
        if (self.y >= s.height - 20 || self.y < baseH - 12) continue;

        const inZ = self.z >= s.zMin + 2 && self.z <= s.zMax - 2;
        const hitsWallX = probeX >= s.x - 18 && probeX <= s.x + s.width + 18;
        if (!inZ || !hitsWallX) continue;

        // Approaching via climbable ramp? Keep walking straight up!
        const approachingLeftRamp = moveDirX > 0 && self.x < s.x && Boolean(s.rampLeft);
        const approachingRightRamp = moveDirX < 0 && self.x > s.x + s.width && Boolean(s.rampRight);
        if (approachingLeftRamp || approachingRightRamp) {
          break;
        }

        // Solid wall ahead! Jump up if jumpable, else sidestep around front street
        const stepHeight = s.height - self.y;
        if (stepHeight <= 135) {
          wantJump = true;
        } else {
          inp.down = true;
        }
        break;
      }
    }

    // Also check stepping backward (up Z) into front face of a solid building
    if (dz < -10) {
      const probeZ = self.z - 22;
      for (const s of structures) {
        if (s.isOneWay) continue;
        const baseH = s.baseHeight ?? 0;
        if (self.y >= s.height - 20 || self.y < baseH - 12) continue;
        if (
          self.x >= s.x - 12 &&
          self.x <= s.x + s.width + 12 &&
          probeZ <= s.zMax + 4 &&
          probeZ >= s.zMin
        ) {
          if (s.height - self.y <= 135) {
            wantJump = true;
          }
          break;
        }
      }
    }

    // 3. Multi-Jump Qinggong Sky Pursuit: leap upward in mid-air if target/cloud is high above!
    if (goalY > self.y + 68 && Math.abs(goalX - self.x) < 340) {
      if (self.state !== 'JUMP') {
        wantJump = true;
      } else if (self.vy < 195 && self.airJumpsUsed < self.maxAirJumps) {
        wantJump = true;
      }
    }

    if (moveDirX > 0) inp.right = true;
    else if (moveDirX < 0) inp.left = true;

    if (!inp.down && dz > 14) inp.down = true;
    else if (!inp.down && dz < -14) inp.up = true;

    const canQinggongChain = self.state === 'JUMP' && self.vy < 210 && self.airJumpsUsed < self.maxAirJumps;
    if (wantJump && mem.jumpCooldown <= 0 && (self.state !== 'JUMP' || canQinggongChain)) {
      inp.jumpPressed = true;
      mem.jumpCooldown = canQinggongChain ? 0.24 : 0.36;
    }

    if (
      allowSprint &&
      Math.abs(dx) > 195 &&
      self.state !== 'RUN' &&
      self.state !== 'JUMP' &&
      moveDirX !== 0 &&
      Math.random() < 0.14
    ) {
      inp.runTriggerDir = moveDirX;
    }
  }

  public computeInput(
    self: FighterEntity,
    allFighters: FighterEntity[],
    items: ArenaItem[],
    projectiles: Projectile[],
    structures: StageStructure[],
    buffDrops: BuffDrop[],
    stageBuffPadPos: StageBuffPadGoal | null,
    difficulty: number, // 0.35 (wave 1) -> 1.0 (boss / high wave)
    dt: number
  ): InputState {
    const inp = createEmptyInput();
    if (self.state === 'KO') return inp;

    const mem = this.getMem(self);
    mem.decisionTimer -= dt;
    mem.retreatTimer = Math.max(0, mem.retreatTimer - dt);
    mem.blockTimer = Math.max(0, mem.blockTimer - dt);
    mem.escapeTimer = Math.max(0, mem.escapeTimer - dt);
    mem.jumpCooldown = Math.max(0, mem.jumpCooldown - dt);

    // Anti-stuck watchdog: if AI is trying to move but displacement is tiny, trigger clean escape!
    const movedDist = Math.hypot(self.x - mem.lastX, self.z - mem.lastZ);
    const isMovingState = self.state === 'WALK' || self.state === 'RUN';
    if (isMovingState && movedDist < 18 * dt) {
      mem.stuckTimer += dt;
      if (mem.stuckTimer > 0.32) {
        mem.stuckTimer = 0;
        mem.escapeTimer = 0.38;
        mem.escapeDirZ = self.z > 610 ? -1 : 1;
      }
    } else {
      mem.stuckTimer = Math.max(0, mem.stuckTimer - dt * 2);
    }
    mem.lastX = self.x;
    mem.lastZ = self.z;

    // 1. Ukemi roll recovery on higher difficulties
    if (self.state === 'LAUNCHED' && self.y < 36 && self.vy < -180) {
      if (Math.random() < difficulty * 0.14) {
        inp.defendPressed = true;
        inp.defend = true;
        return inp;
      }
    }

    // Find closest living enemy
    let target: FighterEntity | null = null;
    let bestDist = Infinity;
    for (const f of allFighters) {
      if (f.team === self.team || f.state === 'KO') continue;
      const d = Math.hypot(f.x - self.x, (f.z - self.z) * 1.6);
      if (d < bestDist) {
        bestDist = d;
        target = f;
      }
    }
    if (!target) return inp;

    const dx = target.x - self.x;
    const dz = target.z - self.z;
    const dy = target.y - self.y;
    const absDx = Math.abs(dx);
    const absDz = Math.abs(dz);

    // 2. React to incoming hostile projectiles
    for (const p of projectiles) {
      if (p.ownerTeam === self.team) continue;
      const pdx = p.x - self.x;
      const pdz = Math.abs(p.z - self.z);
      const headingToward = (pdx > 0 && p.vx < 0) || (pdx < 0 && p.vx > 0);
      if (headingToward && Math.abs(pdx) < 175 && pdz < 46 && Math.abs(p.y - self.y - 35) < 60) {
        if (Math.random() < difficulty * 0.68) {
          if (Math.random() < 0.55) {
            inp.defend = true;
            mem.blockTimer = 0.28;
          } else {
            inp.up = p.z > self.z;
            inp.down = p.z <= self.z;
            inp.jumpPressed = true;
          }
          return inp;
        }
      }
    }

    // 3. Hold block if currently blocking or enemy is winding up an attack right in front
    const enemyAttacking =
      target.state.startsWith('ATTACK') ||
      target.state.startsWith('SKILL') ||
      target.state === 'RUN_ATTACK';
    if (
      mem.blockTimer > 0 ||
      (enemyAttacking &&
        absDx < 125 &&
        absDz < 44 &&
        Math.abs(dy) < 55 &&
        Math.random() < difficulty * 0.11)
    ) {
      if (mem.blockTimer <= 0) mem.blockTimer = 0.24 + Math.random() * 0.2;
      inp.defend = true;
      return inp;
    }

    // 4. High-Priority: Race to touch dropped Random Buff Orbs ("谁碰到就是谁的")!
    let bestBuff: BuffDrop | null = null;
    let bestBuffDist = 520;
    for (const b of buffDrops) {
      const bd = Math.hypot(b.x - self.x, (b.z - self.z) * 1.4) + Math.abs(b.y - self.y) * 0.6;
      if (bd < bestBuffDist) {
        bestBuffDist = bd;
        bestBuff = b;
      }
    }
    if (bestBuff && (absDx > 95 || !self.activeBuff)) {
      this.steerToward(self, bestBuff.x, bestBuff.z, bestBuff.y, structures, mem, inp, true);
      return inp;
    }

    // 4b. Opportunistic King-of-the-Stage: Climb Layer 2 Upper Stage to claim the Stage Buff Pad!
    if (stageBuffPadPos && !self.activeBuff && absDx > 115) {
      const padDist = Math.hypot(stageBuffPadPos.x - self.x, (stageBuffPadPos.z - self.z) * 1.4);
      if (padDist < 480) {
        this.steerToward(
          self,
          stageBuffPadPos.x,
          stageBuffPadPos.z,
          stageBuffPadPos.y,
          structures,
          mem,
          inp,
          true
        );
        return inp;
      }
    }

    // 5. Scavenge nearby potions or weapons (Scene-aware!)
    let desiredItem: ArenaItem | null = null;
    let bestItemScore = 0;
    const needHp = self.hp < self.maxHp * 0.65;
    const needMp = self.mp < self.maxMp * 0.45;

    for (const it of items) {
      if (it.state !== 'GROUNDED') continue;
      const idist = Math.hypot(it.x - self.x, (it.z - self.z) * 1.4) + Math.abs(it.y - self.y) * 0.7;
      if (idist > 380) continue;

      let score = 0;
      if (it.type === 'hp_potion' && needHp) score = 260 - idist * 0.5;
      else if (it.type === 'mp_potion' && needMp) score = 160 - idist * 0.45;
      else if (!self.weapon && !WEAPON_SPECS[it.type].isConsumable) {
        score = 190 - idist * 0.5;
      }

      if (score > bestItemScore) {
        bestItemScore = score;
        desiredItem = it;
      }
    }

    if (desiredItem && bestItemScore > 35) {
      const idx = Math.abs(desiredItem.x - self.x);
      const idz = Math.abs(desiredItem.z - self.z);
      const idy = Math.abs(desiredItem.y - self.y);
      if (idx < 46 && idz < 30 && idy < 32) {
        inp.attackPressed = true;
        return inp;
      }
      this.steerToward(
        self,
        desiredItem.x,
        desiredItem.z,
        desiredItem.y,
        structures,
        mem,
        inp,
        true
      );
      return inp;
    }

    // 6. If holding a heavy crate or boomerang, look for a good throw line!
    if (self.weapon && (self.weapon.type === 'crate' || self.weapon.type === 'boomerang')) {
      if (absDz < 36 && Math.abs(dy) < 65 && absDx > 110 && absDx < 430) {
        if (dx > 0 && self.facing < 0) {
          inp.right = true;
          return inp;
        }
        if (dx < 0 && self.facing > 0) {
          inp.left = true;
          return inp;
        }
        inp.skillFwdPressed = true;
        return inp;
      }
    }

    // 7. Respect Wake-Up / Protection Invulnerability (no unfair camping over downed players!)
    if (target.invulnTimer > 0.16) {
      if (absDx < 135) {
        if (dx > 0) inp.left = true;
        else inp.right = true;
      } else if (Math.random() < 0.25) {
        inp.defend = true;
      }
      return inp;
    }

    // 7b. Fair OTG (Ground Pursuit) only once & at reasonable rate
    if (target.state === 'KNOCKDOWN' && target.otgVulnerable && target.otgCount < 1) {
      if (absDx < 96 && absDz < 38 && Math.abs(dy) < 42) {
        if (Math.random() < 0.12 + difficulty * 0.22) {
          if (self.mp >= 28 && Math.random() < 0.25) {
            inp.skillDownPressed = true;
          } else {
            inp.down = true;
            inp.attackPressed = true;
          }
          return inp;
        }
      } else if (absDx < 180 && Math.random() < 0.5) {
        this.steerToward(self, target.x, target.z, target.y, structures, mem, inp, false);
        return inp;
      }
    }

    // 8. Periodic micro-strategy refresh
    if (mem.decisionTimer <= 0) {
      mem.decisionTimer = 0.22 + Math.random() * 0.26;
      const r = Math.random();
      mem.strafeDirZ = r < 0.33 ? -1 : r < 0.66 ? 1 : 0;
      if (absDx < 85 && Math.random() < 0.22 * (1 - difficulty * 0.3)) {
        mem.retreatTimer = 0.28;
      }
    }

    // 8b. Mid-Air Sky Duel Logic (Aerial slashes, spells & Qinggong altitude match!)
    if (self.state === 'JUMP') {
      if (dx > 12) inp.right = true;
      else if (dx < -12) inp.left = true;
      if (dz > 14) inp.down = true;
      else if (dz < -14) inp.up = true;

      if (absDx < 118 && absDz < 48 && Math.abs(dy) < 78) {
        if (self.mp >= 26 && Math.random() < 0.05 + difficulty * 0.08) {
          inp.skillFwdPressed = true;
        } else if (Math.random() < 0.14 + difficulty * 0.16) {
          inp.attackPressed = true;
        }
        return inp;
      }
      if (absDx > 140 && absDx < 420 && absDz < 44 && Math.abs(dy) < 75 && self.mp >= 24) {
        if (Math.random() < 0.025 + difficulty * 0.04) {
          inp.skillFwdPressed = true;
          return inp;
        }
      }
      if (dy > 55 && self.vy < 180 && self.airJumpsUsed < self.maxAirJumps && mem.jumpCooldown <= 0) {
        inp.jumpPressed = true;
        mem.jumpCooldown = 0.24;
      }
      return inp;
    }

    const reach = self.weapon ? 92 + WEAPON_SPECS[self.weapon.type].reachBonus * 0.65 : 88;

    // 9. Mid-range special skills (only when on roughly same elevation!)
    if (absDz < 36 && Math.abs(dy) < 68 && absDx > 185 && absDx < 460) {
      if (self.mp >= 28 && Math.random() < 0.015 + difficulty * 0.03) {
        if (dx > 0) inp.right = true;
        else inp.left = true;
        inp.skillFwdPressed = true;
        return inp;
      }
    }

    // 10. Close-range combat & combo execution (requires matching elevation too!)
    if (absDx <= reach && absDz < 36 && Math.abs(dy) < 68 && mem.retreatTimer <= 0) {
      if (dx > 8 && self.facing < 0) inp.right = true;
      else if (dx < -8 && self.facing > 0) inp.left = true;

      const strikeChance = 0.08 + difficulty * 0.14;
      if (Math.random() < strikeChance) {
        if (self.comboStep >= 2 && self.mp >= 26 && Math.random() < difficulty * 0.45) {
          if (Math.random() < 0.55) inp.skillUpPressed = true;
          else inp.skillDownPressed = true;
        } else {
          inp.attackPressed = true;
        }
        return inp;
      }

      if (Math.random() < 0.022 * difficulty && mem.jumpCooldown <= 0) {
        inp.jumpPressed = true;
        mem.jumpCooldown = 0.45;
      }
      return inp;
    }

    // 11. Scene-Aware Navigation & Climbing Toward Target!
    if (mem.retreatTimer > 0) {
      const retreatX = self.x + (dx > 0 ? -120 : 120);
      this.steerToward(self, retreatX, self.z, self.y, structures, mem, inp, false);
    } else {
      const offsetGoalX = target.x + (dx > 0 ? -reach * 0.6 : reach * 0.6);
      const offsetGoalZ = target.z + (absDx > 140 ? mem.strafeDirZ * 18 : 0);
      this.steerToward(self, offsetGoalX, offsetGoalZ, target.y, structures, mem, inp, true);
    }

    // Jump attack if running toward opponent at same elevation
    if (
      self.state === 'RUN' &&
      absDx < 155 &&
      absDz < 36 &&
      Math.abs(dy) < 55 &&
      Math.random() < 0.06 + difficulty * 0.08
    ) {
      inp.attackPressed = true;
    }

    return inp;
  }
}
