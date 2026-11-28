import { CombatAiBrain, StageBuffPadGoal } from './ai';
import { soundEngine } from './audio';
import { createEmptyInput } from './input';
import {
  ARENA_MAX_X,
  ARENA_MAX_Z,
  ARENA_MIN_X,
  ARENA_MIN_Z,
  ARENA_WIDTH,
  BASE_AIR_JUMPS,
  BUFF_SPECS,
  BUFF_TYPES,
  CULTIVATION_REALMS,
  FIGHTER_LIST,
  FIGHTER_ROSTER,
  GRAVITY,
  MAX_CAMERA_Y,
  STAGE_MAP,
  UPGRADE_LIST,
  UPGRADE_MAP,
  WEAPON_SPECS,
  WORLD_MAX_Y,
  WORLD_WIDTH,
} from './roster';
import {
  ArenaItem,
  BuffDrop,
  BuffType,
  FighterActionState,
  FighterEntity,
  FighterId,
  FloatingCallout,
  GameMode,
  HudFighterSnapshot,
  HudSnapshot,
  InputState,
  LocalSubMode,
  MatchPhase,
  MatchStats,
  P2PEventFx,
  P2PStatePacket,
  Particle,
  Projectile,
  SkyHazard,
  SkyVortex,
  SlashArc,
  SpellScreenEffect,
  StageId,
  StageStructure,
  StructureRuntimeState,
  UpgradeId,
  UpgradeSpec,
  WaveEventInfo,
  WaveEventType,
  WeaponType,
} from './types';

const BEST_WAVE_STORAGE_KEY = 'soul_brawl_best_wave';
const MAX_PROJECTILES = 40;

let entitySeq = 1;
function nextId(prefix: string): string {
  return `${prefix}_${entitySeq++}`;
}

export class CombatEngine {
  public mode: GameMode = 'SURVIVAL';
  public localSubMode: LocalSubMode = 'VS_AI';
  public stageId: StageId = 'nekketsu';
  public phase: MatchPhase = 'FIGHT';
  public isDemoMode = true;
  public isP2PGuest = false;
  public cameraX = (WORLD_WIDTH - ARENA_WIDTH) / 2;
  public cameraY = 0;

  public fighters: FighterEntity[] = [];
  public items: ArenaItem[] = [];
  public buffDrops: BuffDrop[] = [];
  public projectiles: Projectile[] = [];
  public vortexes: SkyVortex[] = [];
  public skyHazards: SkyHazard[] = [];
  public particles: Particle[] = [];
  public slashArcs: SlashArc[] = [];
  public callouts: FloatingCallout[] = [];
  public stageBuffCooldown = 0;
  public waveEvent: WaveEventInfo | null = null;
  public clashCount = 0;
  public structureStates = new Map<string, StructureRuntimeState>();
  public structuresBroken = 0;

  // Survival Cultivation Upgrade System (kill an enemy OR clear a wave to break through!)
  public upgradePoints = 0;
  public cultivationLevel = 0;
  public upgradeLevels: Partial<Record<UpgradeId, number>> = {};
  public upgradeChoices: UpgradeSpec[] | null = null;
  private pendingWaveAfterUpgrade = false;

  public frameCount = 0;
  public wave = 1;
  public round = 1;
  public p1RoundsWon = 0;
  public p2RoundsWon = 0;
  public matchTimer = 99;
  public phaseBanner: string | null = null;
  public phaseBannerTimer = 0;
  public winnerText = '';
  public winnerTeam: 0 | 1 | null = null;

  public hitstopTimer = 0;
  public slowMoTimer = 0;
  public shakeIntensity = 0;
  public shakeX = 0;
  public shakeY = 0;
  public spellScreenFx: SpellScreenEffect | null = null;

  public stats: MatchStats = {
    p1DamageDealt: 0,
    p2DamageDealt: 0,
    p1MaxCombo: 0,
    p2MaxCombo: 0,
    p1OtgHits: 0,
    p1WeaponHits: 0,
    wavesCleared: 0,
    koCount: 0,
    bestSurvivalWave: 0,
  };

  private p1FighterId: FighterId = 'blaze';
  private p2FighterId: FighterId = 'frost';
  private itemSpawnTimer = 3.5;
  private buffSpawnTimer = 2.8;
  private meteorTimer = 3.8;
  private hazardTimer = 2.6;
  private eventRainTimer = 3.4;
  private orbitHitCooldowns = new Map<string, number>();
  private transitionTimer = 0;
  private aiBrain = new CombatAiBrain();
  private pendingFx: P2PEventFx[] = [];
  private latestRemoteInput: InputState = createEmptyInput();
  private consumedRemoteEdges = false;

  constructor() {
    this.stats.bestSurvivalWave = this.loadBestWave();
    this.startDemoAttract();
  }

  private loadBestWave(): number {
    try {
      const raw = localStorage.getItem(BEST_WAVE_STORAGE_KEY);
      return raw ? Math.max(0, parseInt(raw, 10) || 0) : 0;
    } catch {
      return 0;
    }
  }

  private saveBestWave(w: number): void {
    if (w > this.stats.bestSurvivalWave) {
      this.stats.bestSurvivalWave = w;
      try {
        localStorage.setItem(BEST_WAVE_STORAGE_KEY, String(w));
      } catch {
        // ignore storage errors
      }
    }
  }

  public startDemoAttract(): void {
    this.isDemoMode = true;
    this.isP2PGuest = false;
    this.mode = 'LOCAL_VS';
    this.stageId = 'nekketsu';
    this.phase = 'FIGHT';
    this.cameraX = (WORLD_WIDTH - ARENA_WIDTH) / 2;
    this.cameraY = 0;
    this.resetUpgrades();
    this.resetWorldArrays();
    this.waveEvent = null;
    this.clashCount = 0;
    const cx = WORLD_WIDTH * 0.5;
    this.fighters = [
      this.createFighter('blaze', 0, 0, cx - 240, 612, 1, false, false),
      this.createFighter('zephyr', 1, 1, cx + 240, 612, -1, false, false),
    ];
    this.spawnItem('broadsword', cx, 535);
    this.spawnItem('bat', cx - 85, 632);
    this.spawnItem('crate', cx + 120, 540);
    this.itemSpawnTimer = 4;
    this.phaseBanner = null;
  }

  private resetUpgrades(): void {
    this.upgradePoints = 0;
    this.cultivationLevel = 0;
    this.upgradeLevels = {};
    this.upgradeChoices = null;
    this.pendingWaveAfterUpgrade = false;
  }

  public getUpgradeLevel(f: FighterEntity | null, id: UpgradeId): number {
    if (!f || f.team !== 0 || f.slot !== 0 || this.mode !== 'SURVIVAL' || this.isDemoMode) {
      return 0;
    }
    return this.upgradeLevels[id] ?? 0;
  }

  public getRealmName(): string {
    const idx = Math.min(
      CULTIVATION_REALMS.length - 1,
      Math.floor(this.cultivationLevel / 2)
    );
    return CULTIVATION_REALMS[idx];
  }

  public openUpgradePicker(advanceWaveAfter = false): boolean {
    if (this.mode !== 'SURVIVAL' || this.isDemoMode) return false;
    if (this.upgradePoints <= 0) return false;
    if (this.phase !== 'FIGHT' && this.phase !== 'WAVE_CLEAR' && this.phase !== 'UPGRADE_PICK') {
      return false;
    }

    const available = UPGRADE_LIST.filter(
      (u) => (this.upgradeLevels[u.id] ?? 0) < u.maxLevel
    );
    if (available.length === 0) {
      this.upgradePoints = 0;
      if (advanceWaveAfter) {
        this.setupSurvivalWave(this.wave + 1, false);
      }
      return false;
    }

    // Shuffle and pick up to 3 distinct Xianxia cultivation upgrades, guaranteeing transformative 神通 evolutions!
    const shenTongPool = available.filter((u) => u.category === '神通');
    const regularPool = available.filter((u) => u.category !== '神通');
    const picked: UpgradeSpec[] = [];

    const wantShenTong =
      this.cultivationLevel >= 2 ? 2 : this.cultivationLevel >= 1 ? 1 : Math.random() < 0.65 ? 1 : 0;
    for (let i = 0; i < wantShenTong && shenTongPool.length > 0 && picked.length < 3; i++) {
      const idx = Math.floor(Math.random() * shenTongPool.length);
      picked.push(shenTongPool.splice(idx, 1)[0]);
    }

    const remainingPool = [...regularPool, ...shenTongPool];
    while (picked.length < 3 && remainingPool.length > 0) {
      const idx = Math.floor(Math.random() * remainingPool.length);
      picked.push(remainingPool.splice(idx, 1)[0]);
    }

    this.upgradeChoices = picked;
    this.pendingWaveAfterUpgrade = advanceWaveAfter || this.pendingWaveAfterUpgrade;
    this.phase = 'UPGRADE_PICK';
    return true;
  }

  public selectUpgrade(id: UpgradeId): void {
    if (this.phase !== 'UPGRADE_PICK' || this.upgradePoints <= 0) return;
    const spec = UPGRADE_MAP[id];
    if (!spec) return;

    const currentLv = this.upgradeLevels[id] ?? 0;
    if (currentLv >= spec.maxLevel) return;

    const nextLv = currentLv + 1;
    this.upgradeLevels[id] = nextLv;
    this.upgradePoints = Math.max(0, this.upgradePoints - 1);
    this.cultivationLevel++;

    const p1 = this.fighters.find((f) => f.team === 0);
    if (p1) {
      if (id === 'immortal_body') {
        p1.maxHp += 110;
        p1.hp = Math.min(p1.maxHp, p1.hp + 150);
        p1.displayHp = Math.max(p1.displayHp, p1.hp);
      } else if (id === 'spirit_sea') {
        p1.maxMp += 30;
        p1.mp = Math.min(p1.maxMp, p1.mp + 55);
      } else if (id === 'golden_bell') {
        p1.maxGuard += 35;
        p1.guard = p1.maxGuard;
      }
      // Every realm breakthrough & sky upgrade scales air jumps and mid-air hover duration!
      this.recomputeSkyMobility(p1, true);
      this.spawnRingBurst(p1.x, p1.z, p1.y + 44, spec.color, 110);
      this.spawnSparkBurst(p1.x, p1.z, p1.y + 44, '#FDE047', 26);
      this.spawnCallout(
        `境界突破 · ${spec.name} Lv.${nextLv}`,
        p1.x,
        p1.z - p1.y - 104,
        spec.color,
        1.32,
        `${this.getRealmName()} · ${p1.maxAirJumps}段轻功 · 滞空${p1.maxAirHoverEnergy.toFixed(1)}s`
      );
    }
    soundEngine.playWaveClear();

    // If still has upgrade points while between waves, let player pick next breakthrough immediately!
    if (this.upgradePoints > 0 && this.pendingWaveAfterUpgrade) {
      if (this.openUpgradePicker(true)) return;
    }

    this.upgradeChoices = null;
    if (this.pendingWaveAfterUpgrade) {
      this.pendingWaveAfterUpgrade = false;
      this.setupSurvivalWave(this.wave + 1, false);
    } else {
      this.phase = 'FIGHT';
    }
  }

  public closeUpgradePicker(): void {
    if (this.phase !== 'UPGRADE_PICK') return;
    this.upgradeChoices = null;
    if (this.pendingWaveAfterUpgrade) {
      this.pendingWaveAfterUpgrade = false;
      this.setupSurvivalWave(this.wave + 1, false);
    } else {
      this.phase = 'FIGHT';
    }
  }

  public startMatch(config: {
    mode: GameMode;
    localSubMode?: LocalSubMode;
    p1Fighter: FighterId;
    p2Fighter: FighterId;
    stageId: StageId;
    isP2PGuest?: boolean;
  }): void {
    this.isDemoMode = false;
    this.mode = config.mode;
    this.localSubMode = config.localSubMode ?? 'VS_AI';
    this.p1FighterId = config.p1Fighter;
    this.p2FighterId = config.p2Fighter;
    this.stageId = config.stageId;
    this.isP2PGuest = Boolean(config.isP2PGuest);

    this.frameCount = 0;
    this.wave = 1;
    this.round = 1;
    this.p1RoundsWon = 0;
    this.p2RoundsWon = 0;
    this.cameraY = 0;
    this.winnerText = '';
    this.winnerTeam = null;
    this.hitstopTimer = 0;
    this.slowMoTimer = 0;
    this.shakeIntensity = 0;
    this.waveEvent = null;
    this.clashCount = 0;
    this.aiBrain.reset();
    this.resetUpgrades();

    this.stats = {
      p1DamageDealt: 0,
      p2DamageDealt: 0,
      p1MaxCombo: 0,
      p2MaxCombo: 0,
      p1OtgHits: 0,
      p1WeaponHits: 0,
      wavesCleared: 0,
      koCount: 0,
      bestSurvivalWave: this.loadBestWave(),
    };

    if (this.mode === 'SURVIVAL') {
      this.setupSurvivalWave(1, true);
    } else {
      this.setupVersusRound(1);
    }
  }

  /** Revive P1 right at the current survival wave keeping full cultivation realm & upgrades */
  public continueSurvivalWave(): void {
    if (this.mode !== 'SURVIVAL' || this.isDemoMode) return;

    this.winnerText = '';
    this.winnerTeam = null;
    this.hitstopTimer = 0;
    this.slowMoTimer = 0;
    this.shakeIntensity = 0;
    this.cameraY = 0;
    this.upgradeChoices = null;
    this.pendingWaveAfterUpgrade = false;
    this.aiBrain.reset();
    this.resetWorldArrays();

    const cx = WORLD_WIDTH * 0.5;
    const p1 = this.createFighter(this.p1FighterId, 0, 0, cx - 260, 616, 1, true, false, 1.15);
    const bodyLv = this.upgradeLevels['immortal_body'] ?? 0;
    const spiritLv = this.upgradeLevels['spirit_sea'] ?? 0;
    const bellLv = this.upgradeLevels['golden_bell'] ?? 0;

    p1.maxHp += bodyLv * 110;
    p1.hp = p1.maxHp;
    p1.displayHp = p1.maxHp;
    p1.maxMp += spiritLv * 30;
    p1.mp = Math.round(p1.maxMp * 0.75);
    p1.maxGuard += bellLv * 35;
    p1.guard = p1.maxGuard;
    p1.invulnTimer = 1.4;
    this.recomputeSkyMobility(p1, true);

    this.fighters = [p1];
    this.cameraX = Math.max(0, Math.min(WORLD_WIDTH - ARENA_WIDTH, p1.x - ARENA_WIDTH * 0.42));

    this.setupSurvivalWave(this.wave, false);
    p1.hp = p1.maxHp;
    p1.displayHp = p1.maxHp;
    p1.mp = p1.maxMp;
    p1.invulnTimer = 1.5;

    this.spawnRingBurst(p1.x, p1.z, p1.y + 44, '#FDE047', 120);
    this.spawnSparkBurst(p1.x, p1.z, p1.y + 44, '#34D399', 28);
    this.setBanner(`涅槃重燃 · 再战第 ${this.wave} 重劫`, 1.6);
    soundEngine.playWaveClear();
  }

  private resetWorldArrays(): void {
    this.items = [];
    this.buffDrops = [];
    this.projectiles = [];
    this.vortexes = [];
    this.skyHazards = [];
    this.particles = [];
    this.slashArcs = [];
    this.callouts = [];
    this.pendingFx = [];
    this.orbitHitCooldowns.clear();
    this.spellScreenFx = null;
    this.stageBuffCooldown = 0;
    this.buffSpawnTimer = 2.8;
    this.meteorTimer = 3.8;
    this.hazardTimer = 2.6;
    this.eventRainTimer = 3.4;
    this.initStructureStates();
  }

  private initStructureStates(): void {
    this.structureStates.clear();
    this.structuresBroken = 0;
    for (const s of STAGE_MAP[this.stageId].structures) {
      const maxHp =
        s.kind === 'grand_stage'
          ? 380
          : s.kind === 'upper_deck'
            ? 240
            : s.kind === 'cloud_platform'
              ? s.grantsBuffPad
                ? 260
                : 150
              : 190;
      this.structureStates.set(s.id, {
        id: s.id,
        hp: maxHp,
        maxHp,
        destroyed: false,
        hitFlash: 0,
        shakeTimer: 0,
      });
    }
  }

  public getActiveStructures(): StageStructure[] {
    return STAGE_MAP[this.stageId].structures.filter(
      (s) => !this.structureStates.get(s.id)?.destroyed
    );
  }

  private spawnDebrisBurst(
    x: number,
    z: number,
    y: number,
    color: string,
    accent: string,
    count: number
  ): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length > 360) this.particles.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = 95 + Math.random() * 290;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 44,
        z: z + (Math.random() - 0.5) * 26,
        y: y + (Math.random() - 0.5) * 28,
        vx: Math.cos(ang) * spd,
        vz: (Math.random() - 0.5) * 90,
        vy: 140 + Math.random() * 340,
        size: 7 + Math.random() * 9,
        color: i % 3 === 0 ? accent : color,
        alpha: 1,
        life: 0.65 + Math.random() * 0.45,
        maxLife: 1.1,
        gravity: 1120,
        kind: 'debris',
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 14,
      });
    }
  }

  private damageStructure(
    s: StageStructure,
    rawDmg: number,
    hitX: number,
    hitZ: number,
    hitY: number,
    mult = 1.0
  ): void {
    const st = this.structureStates.get(s.id);
    if (!st || st.destroyed) return;
    const dmg = Math.max(8, Math.round(rawDmg * mult));
    st.hp = Math.max(0, st.hp - dmg);
    st.hitFlash = 0.14;
    st.shakeTimer = 0.22;
    this.spawnDebrisBurst(hitX, hitZ, hitY, s.frontColor, s.accentColor, 6);

    if (st.hp <= 0) {
      this.shatterStructure(s, st);
    }
  }

  private shatterStructure(s: StageStructure, st: StructureRuntimeState): void {
    if (st.destroyed) return;
    st.destroyed = true;
    st.hp = 0;
    this.structuresBroken++;

    const cx = s.x + s.width * 0.5;
    const cz = (s.zMin + s.zMax) * 0.5;
    const baseH = s.baseHeight ?? 0;
    const cy = baseH + Math.max(24, (s.height - baseH) * 0.5);

    this.spawnDebrisBurst(cx, cz, cy, s.frontColor, s.accentColor, 26);
    this.spawnRingBurst(cx, cz, cy, s.accentColor, Math.min(185, s.width * 0.46));
    this.spawnRingBurst(cx, cz, cy, '#FEF08A', Math.min(125, s.width * 0.32));
    this.addCameraShake(14);
    this.spawnCallout(`${s.label} 崩塌!`, cx, cz - s.height - 34, '#F59E0B', 1.28, '秘宝现世!');
    this.recordFx({ k: 'shatter', x: cx, z: cz, y: cy, c: s.frontColor, txt: s.label });
    if (!this.isDemoMode) soundEngine.playWallBounce();

    // Drop a bonus Weapon or Buff Orb from the shattered wreckage!
    if (Math.random() < 0.58 && this.items.length < 7) {
      const pool: WeaponType[] = ['broadsword', 'bat', 'boomerang', 'crate'];
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      this.spawnItem(chosen, cx, cz, false);
      const newest = this.items[this.items.length - 1];
      if (newest) {
        newest.y = Math.max(24, s.height + 16);
        newest.vy = 260;
        newest.vx = (Math.random() - 0.5) * 140;
      }
    } else if (this.buffDrops.length < 4) {
      this.spawnRandomBuffDrop(cx, cz, Math.max(36, s.height + 32));
    }

    // If a grand stage collapses, collapse any upper_deck stacked directly atop it!
    if (s.kind === 'grand_stage') {
      for (const other of STAGE_MAP[this.stageId].structures) {
        if (other.kind !== 'upper_deck') continue;
        const otherSt = this.structureStates.get(other.id);
        if (!otherSt || otherSt.destroyed) continue;
        const overlapsX = other.x < s.x + s.width && other.x + other.width > s.x;
        if (overlapsX) {
          this.shatterStructure(other, otherSt);
        }
      }
    }
  }

  private damageStructuresInRadius(
    cx: number,
    cz: number,
    cy: number,
    radius: number,
    dmg: number,
    mult = 1.0
  ): void {
    const active = this.getActiveStructures();
    for (const s of active) {
      const clampedX = Math.max(s.x, Math.min(s.x + s.width, cx));
      const clampedZ = Math.max(s.zMin, Math.min(s.zMax, cz));
      const baseH = s.isOneWay ? Math.max(0, s.height - 28) : (s.baseHeight ?? 0);
      const clampedY = Math.max(baseH, Math.min(s.height, cy));
      const dist = Math.hypot(clampedX - cx, (clampedZ - cz) * 1.25, clampedY - cy);
      if (dist <= radius) {
        this.damageStructure(s, dmg, clampedX, clampedZ, clampedY, mult);
      }
    }
  }

  private createFighter(
    fighterId: FighterId,
    slot: number,
    team: 0 | 1,
    x: number,
    z: number,
    facing: -1 | 1,
    isPlayer: boolean,
    isBoss: boolean,
    hpScale = 1.0
  ): FighterEntity {
    const profile = FIGHTER_ROSTER[fighterId];
    const maxHp = Math.round(profile.maxHp * hpScale * (isBoss ? 1.55 : 1.0));
    return {
      uid: nextId(team === 0 ? 'p1' : 'en'),
      slot,
      team,
      fighterId,
      name: isBoss ? `首领 · ${profile.name}` : profile.name,
      isPlayer,
      isBoss,
      x,
      z,
      y: 0,
      vx: 0,
      vz: 0,
      vy: 0,
      facing,
      hp: maxHp,
      maxHp,
      displayHp: maxHp,
      mp: Math.round(profile.maxMp * 0.45),
      maxMp: profile.maxMp,
      guard: 100,
      maxGuard: 100,
      state: 'IDLE',
      stateTimer: 0,
      stateDuration: 0,
      hitRegistered: false,
      comboStep: 0,
      comboWindowTimer: 0,
      comboCount: 0,
      comboDamage: 0,
      comboResetTimer: 0,
      lastComboHits: 0,
      lastComboDamage: 0,
      comboFinishTimer: 0,
      maxComboAchieved: 0,
      hitFlashTimer: 0,
      invulnTimer: 0.4,
      superArmorTimer: 0,
      otgVulnerable: false,
      otgCount: 0,
      hurtComboHits: 0,
      juggleGravityScale: 1,
      wallBounceCount: 0,
      squashX: 1,
      squashY: 1,
      weapon: null,
      activeBuff: null,
      airJumpsUsed: 0,
      maxAirJumps: BASE_AIR_JUMPS + (fighterId === 'zephyr' ? 1 : 0),
      airComboCount: 0,
      airHangTimer: 0,
      airHoverEnergy: 2.2 + (fighterId === 'zephyr' ? 0.6 : 0),
      maxAirHoverEnergy: 2.2 + (fighterId === 'zephyr' ? 0.6 : 0),
      isHovering: false,
      absorbEnergy: 0,
      maxAbsorbEnergy: 240,
      guardHoldTimer: 0,
      awakenGauge: 0,
      awakenTimer: 0,
      maxAwakenDuration: 10,
      orbitAngle: 0,
      spellCastCounter: 0,
      lockedTargetUid: null,
      dashCooldown: 0,
      primaryShotCooldown: 0,
      animTime: Math.random() * 4,
      afterimages: [],
      bufferedAction: null,
      bufferTimer: 0,
      lastHitBy: null,
    };
  }

  private recomputeSkyMobility(f: FighterEntity, refill = false): void {
    const baseJumps = BASE_AIR_JUMPS + (f.fighterId === 'zephyr' ? 1 : 0);
    const qgLv = this.getUpgradeLevel(f, 'qinggong_wing');
    const skyLv = this.getUpgradeLevel(f, 'sky_mastery');
    const cultBonus =
      f.team === 0 && this.mode === 'SURVIVAL' && !this.isDemoMode ? this.cultivationLevel : 0;

    f.maxAirJumps = baseJumps + qgLv * 2 + Math.floor(cultBonus / 2);
    f.maxAirHoverEnergy =
      2.2 +
      (f.fighterId === 'zephyr' ? 0.6 : 0) +
      cultBonus * 0.55 +
      qgLv * 1.0 +
      skyLv * 1.2;
    if (refill) {
      f.airHoverEnergy = f.maxAirHoverEnergy;
      f.airJumpsUsed = 0;
    } else {
      f.airHoverEnergy = Math.min(f.airHoverEnergy, f.maxAirHoverEnergy);
    }
  }

  private findAutoLockTarget(f: FighterEntity): FighterEntity | null {
    let best: FighterEntity | null = null;
    let bestScore = Infinity;
    for (const e of this.fighters) {
      if (e.team === f.team || e.state === 'KO') continue;
      const dist = Math.hypot(e.x - f.x, (e.z - f.z) * 1.4, (e.y - f.y) * 0.85);
      if (dist < bestScore) {
        bestScore = dist;
        best = e;
      }
    }
    return best;
  }

  public triggerPlayerSkill(
    action: 'PRIMARY' | 'DASH' | 'SKILL_FWD' | 'SKILL_UP' | 'SKILL_DOWN' | 'REBOUND' | 'AWAKEN'
  ): void {
    if (this.phase !== 'FIGHT' || this.isDemoMode) return;
    const p1 = this.fighters.find((f) => f.team === 0 && f.state !== 'KO');
    if (!p1) return;
    if (action === 'AWAKEN') {
      if (p1.awakenGauge >= 100 && p1.awakenTimer <= 0) {
        this.activateAwakenForm(p1);
      } else if (p1.awakenTimer <= 0) {
        this.spawnCallout(
          `法相蓄能 ${Math.floor(p1.awakenGauge)}%`,
          p1.x,
          p1.z - p1.y - 96,
          '#FDE047',
          0.9
        );
      }
      return;
    }
    if (action === 'REBOUND') {
      if (p1.absorbEnergy >= 15) {
        this.triggerAbsorbRebound(p1);
      } else {
        p1.state = 'DEFEND';
        p1.stateTimer = 0;
        p1.guardHoldTimer = 0;
      }
      return;
    }
    if (
      p1.state === 'HURT' ||
      p1.state === 'LAUNCHED' ||
      p1.state === 'KNOCKDOWN' ||
      p1.state === 'DIZZY'
    ) {
      return;
    }
    if (action === 'DASH') {
      this.performFlashDash(p1, createEmptyInput());
      return;
    }
    if (action === 'PRIMARY') {
      this.fireImmortalPrimaryShot(p1, createEmptyInput());
      return;
    }
    this.tryExecuteSkill(p1, action);
  }

  private activateAwakenForm(f: FighterEntity): void {
    f.awakenGauge = 0;
    f.awakenTimer = f.maxAwakenDuration;
    f.mp = f.maxMp;
    f.guard = f.maxGuard;
    f.airHoverEnergy = f.maxAirHoverEnergy;
    f.airJumpsUsed = 0;
    f.invulnTimer = Math.max(f.invulnTimer, 0.9);
    f.superArmorTimer = Math.max(f.superArmorTimer, 2.5);
    f.vy = Math.max(f.vy, 280);

    // Push back nearby foes & clear nearby enemy projectiles in a golden explosion!
    for (const e of this.fighters) {
      if (e.team === f.team || e.state === 'KO') continue;
      const dist = Math.hypot(e.x - f.x, (e.z - f.z) * 1.4, (e.y - f.y) * 0.7);
      if (dist < 260) {
        this.applyHit({
          attacker: f,
          target: e,
          damage: 65,
          kbX: (e.x >= f.x ? 1 : -1) * 520,
          kbY: 420,
          guardDmg: 80,
          hitstop: 0.08,
          isHeavy: true,
          weaponType: null,
          isOtgHit: e.state === 'KNOCKDOWN',
        });
      }
    }

    this.triggerSpellCinematic(f, '九霄法相真身', 'gold', 1.38, 0.14, 18);
    this.spawnRingBurst(f.x, f.z, f.y + 46, '#FDE047', 210);
    this.spawnCallout(
      '九霄法相真身 · 降临!',
      f.x,
      f.z - f.y - 110,
      '#FEF08A',
      1.42,
      '无限御空 · 仙术零耗 · 诛仙光炮'
    );
    this.recordFx({ k: 'awaken', x: f.x, z: f.z, y: f.y + 46, c: '#FDE047', txt: '九霄法相真身' });
    if (!this.isDemoMode) soundEngine.playWaveClear();
  }

  private rollWaveEvent(waveNum: number): WaveEventInfo | null {
    if (waveNum < 2) return null;
    const specs: Record<WaveEventType, WaveEventInfo> = {
      spirit_surge: {
        type: 'spirit_surge',
        name: '灵潮暴走',
        description: '灵力回复 +140%，尽情倾泻九霄飞剑对轰！',
        color: '#38BDF8',
      },
      tribulation_storm: {
        type: 'tribulation_storm',
        name: '九霄天劫',
        description: '高空周期落下渡劫神雷，走位借天雷轰杀强敌！',
        color: '#FACC15',
      },
      sky_treasure: {
        type: 'sky_treasure',
        name: '秘宝仙雨',
        description: '云巅天降大量随机仙缘灵珠与丹药！',
        color: '#34D399',
      },
      danmaku_raid: {
        type: 'danmaku_raid',
        name: '魔修齐射',
        description: '强敌齐射三连扇形灵波，正是灵波对轰与盾反良机！',
        color: '#F43F5E',
      },
    };
    const cycle: WaveEventType[] = ['spirit_surge', 'danmaku_raid', 'sky_treasure', 'tribulation_storm'];
    const chosen = cycle[(waveNum - 2) % cycle.length];
    return specs[chosen];
  }

  private setupVersusRound(roundNum: number): void {
    this.round = roundNum;
    this.phase = 'FIGHT';
    this.matchTimer = 99;
    this.transitionTimer = 0;
    this.waveEvent = null;
    this.cameraX = (WORLD_WIDTH - ARENA_WIDTH) / 2;
    this.cameraY = 0;
    this.resetWorldArrays();

    const cx = WORLD_WIDTH * 0.5;
    const p2IsHuman = this.mode === 'P2P' || (this.mode === 'LOCAL_VS' && this.localSubMode === 'LOCAL_2P');
    const p1 = this.createFighter(this.p1FighterId, 0, 0, cx - 280, 616, 1, true, false);
    const p2 = this.createFighter(this.p2FighterId, 1, 1, cx + 280, 616, -1, p2IsHuman, false);
    this.fighters = [p1, p2];

    const pool: WeaponType[] = ['broadsword', 'bat', 'boomerang', 'crate'];
    const first = pool[Math.floor(Math.random() * pool.length)];
    const second = pool[(pool.indexOf(first) + 1 + Math.floor(Math.random() * 2)) % pool.length];
    this.spawnItem(first, cx - 90, 535);
    this.spawnItem(second, cx + 90, 636);
    this.spawnItem('boomerang', cx - 950, 535);
    this.spawnItem('broadsword', cx + 950, 535);
    this.spawnItem('crate', cx - 1950, 520);
    this.spawnItem('bat', cx + 1950, 520);
    this.itemSpawnTimer = 5.5;

    this.setBanner(`ROUND ${roundNum} · FIGHT!`, 1.4);
  }

  private setupSurvivalWave(waveNum: number, fullResetP1: boolean): void {
    this.wave = waveNum;
    this.phase = 'FIGHT';
    this.matchTimer = 120;
    this.transitionTimer = 0;
    this.projectiles = [];
    this.vortexes = [];
    this.skyHazards = [];
    this.slashArcs = [];
    this.waveEvent = this.rollWaveEvent(waveNum);
    this.hazardTimer = 2.8;
    this.eventRainTimer = 3.2;

    const cx = WORLD_WIDTH * 0.5;
    let p1 = this.fighters.find((f) => f.team === 0);
    if (fullResetP1 || !p1) {
      this.resetWorldArrays();
      p1 = this.createFighter(this.p1FighterId, 0, 0, cx - 260, 616, 1, true, false, 1.15);
      this.cameraX = Math.max(0, Math.min(WORLD_WIDTH - ARENA_WIDTH, p1.x - ARENA_WIDTH * 0.42));
    } else {
      p1.x = Math.max(260, Math.min(WORLD_WIDTH - 260, p1.x));
      p1.hp = Math.min(p1.maxHp, Math.round(p1.hp + p1.maxHp * 0.32));
      p1.displayHp = p1.hp;
      p1.mp = Math.min(p1.maxMp, p1.mp + 45);
      p1.guard = p1.maxGuard;
      p1.invulnTimer = 0.8;
      p1.comboCount = 0;
      p1.comboDamage = 0;
      p1.comboResetTimer = 0;
      p1.comboFinishTimer = 0;
      this.items = this.items.filter((it) => it.state === 'GROUNDED').slice(0, 3);
    }

    const enemies: FighterEntity[] = [];
    const rosterIds: FighterId[] = FIGHTER_LIST.map((f) => f.id);
    const isBossWave = waveNum % 5 === 0;
    const anchorX = p1.x;
    const evSuffix = this.waveEvent ? ` · 天象【${this.waveEvent.name}】` : '';

    if (isBossWave) {
      const bossId: FighterId = waveNum % 10 === 0 ? 'blaze' : 'titan';
      const bossX = anchorX < WORLD_WIDTH * 0.5 ? anchorX + 520 : anchorX - 520;
      const boss = this.createFighter(
        bossId,
        1,
        1,
        Math.max(ARENA_MIN_X + 40, Math.min(ARENA_MAX_X - 40, bossX)),
        545,
        bossX > anchorX ? -1 : 1,
        false,
        true,
        0.95 + waveNum * 0.06
      );
      boss.y = this.getFloorHeightAt(boss.x, boss.z, 220);
      enemies.push(boss);

      const minionId = rosterIds[(waveNum + 1) % rosterIds.length];
      const minX = anchorX < WORLD_WIDTH * 0.5 ? anchorX - 380 : anchorX + 380;
      enemies.push(
        this.createFighter(
          minionId,
          2,
          1,
          Math.max(ARENA_MIN_X + 40, Math.min(ARENA_MAX_X - 40, minX)),
          625,
          minX > anchorX ? -1 : 1,
          false,
          false,
          0.6
        )
      );
      this.setBanner(`第 ${waveNum} 重劫 · BOSS 降临${evSuffix}`, 1.9);
    } else {
      const count = waveNum <= 2 ? 1 : waveNum <= 6 ? 2 : 3;
      const hpScale = count === 1 ? 0.82 + waveNum * 0.08 : 0.62 + waveNum * 0.05;
      for (let i = 0; i < count; i++) {
        const fid = rosterIds[(waveNum + i) % rosterIds.length];
        const side = i % 2 === 0 ? 1 : -1;
        const offset = 420 + i * 165;
        let spawnX = anchorX + side * offset;
        if (spawnX < ARENA_MIN_X + 60) spawnX = anchorX + offset;
        if (spawnX > ARENA_MAX_X - 60) spawnX = anchorX - offset;
        const spawnZ = 520 + (i % 3) * 58;
        const e = this.createFighter(
          fid,
          i + 1,
          1,
          Math.max(ARENA_MIN_X + 40, Math.min(ARENA_MAX_X - 40, spawnX)),
          Math.min(ARENA_MAX_Z - 15, spawnZ),
          spawnX > anchorX ? -1 : 1,
          false,
          false,
          hpScale
        );
        e.y = this.getFloorHeightAt(e.x, e.z, 220);
        if (waveNum >= 2 && i === 0 && Math.random() < 0.5) {
          const wt: WeaponType = Math.random() < 0.5 ? 'broadsword' : 'bat';
          e.weapon = {
            type: wt,
            durability: WEAPON_SPECS[wt].durability,
            maxDurability: WEAPON_SPECS[wt].durability,
          };
        }
        enemies.push(e);
      }
      this.setBanner(`第 ${waveNum} 重劫 · 迎战${evSuffix}`, 1.7);
    }

    this.fighters = [p1, ...enemies];

    // Drop weapons across the expanded 6400px sky-and-palace arena
    const weapons: WeaponType[] = ['broadsword', 'bat', 'boomerang', 'crate'];
    this.spawnItem(weapons[waveNum % weapons.length], cx, 535);
    this.spawnItem(weapons[(waveNum + 1) % weapons.length], Math.max(260, Math.min(WORLD_WIDTH - 260, anchorX + 260)), 625);
    this.spawnItem(weapons[(waveNum + 2) % weapons.length], cx - 920, 540);
    this.spawnItem(weapons[(waveNum + 3) % weapons.length], cx + 920, 540);
    if (waveNum >= 2) {
      this.spawnItem('crate', cx - 1980, 520);
      this.spawnItem('bat', cx + 1980, 520);
    }
    if (waveNum >= 3 && p1.hp < p1.maxHp * 0.72) {
      this.spawnItem('hp_potion', cx, 575);
    }
    this.itemSpawnTimer = 5.0;
  }

  private setBanner(text: string, duration = 1.5): void {
    this.phaseBanner = text;
    this.phaseBannerTimer = duration;
  }

  public spawnItem(type: WeaponType, x: number, z: number, dropFromSky = true): void {
    const spec = WEAPON_SPECS[type];
    this.items.push({
      id: nextId('it'),
      type,
      x: Math.max(ARENA_MIN_X + 30, Math.min(ARENA_MAX_X - 30, x)),
      z: Math.max(ARENA_MIN_Z + 12, Math.min(ARENA_MAX_Z - 12, z)),
      y: dropFromSky ? 260 : 0,
      vx: 0,
      vz: 0,
      vy: 0,
      rotation: 0,
      vRot: 0,
      durability: spec.durability,
      maxDurability: spec.durability,
      state: 'GROUNDED',
      ownerUid: null,
      ownerTeam: null,
      returnTimer: 0,
      hitUids: [],
      lifeTimer: 26,
    });
  }

  public setRemoteInput(input: InputState): void {
    this.latestRemoteInput = input;
    this.consumedRemoteEdges = false;
  }

  public setPaused(paused: boolean): void {
    if (this.phase === 'FIGHT' && paused) {
      this.phase = 'PAUSED';
    } else if (this.phase === 'PAUSED' && !paused) {
      this.phase = 'FIGHT';
    }
  }

  public step(rawDt: number, p1Input: InputState, p2LocalInput: InputState): void {
    const dt = Math.min(rawDt, 0.05);
    if (this.phase === 'PAUSED' || this.phase === 'UPGRADE_PICK') return;

    this.frameCount++;

    // Update screen shake decay even during hitstop
    if (this.shakeIntensity > 0.2) {
      this.shakeX = (Math.random() * 2 - 1) * this.shakeIntensity;
      this.shakeY = (Math.random() * 2 - 1) * this.shakeIntensity;
      this.shakeIntensity *= Math.pow(0.0012, dt);
    } else {
      this.shakeIntensity = 0;
      this.shakeX = 0;
      this.shakeY = 0;
    }

    if (this.phaseBannerTimer > 0) {
      this.phaseBannerTimer -= dt;
      if (this.phaseBannerTimer <= 0) {
        this.phaseBanner = null;
      }
    }

    // Visual effects always tick gently
    this.updateParticlesAndVfx(dt);

    // Guest client in P2P only runs local visual interpolation & VFX; host is authoritative
    if (this.isP2PGuest) {
      this.tickGuestSmoothing(dt);
      this.updateCamera(dt);
      return;
    }

    // Hitstop freeze frames for hardcore impact weight
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      return;
    }

    // KO slow-motion dramatic scaling
    let simDt = dt;
    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - dt);
      simDt = dt * 0.28;
    }

    // Round/Wave transition timer
    if (this.phase === 'WAVE_CLEAR' || this.phase === 'ROUND_END') {
      this.transitionTimer -= dt;
      // Still let physics and combo settlement finish cleanly
      for (const f of this.fighters) {
        this.updateFighterPhysics(f, simDt);
        if (f.comboCount >= 2 && f.comboDamage > 0) {
          f.lastComboHits = f.comboCount;
          f.lastComboDamage = f.comboDamage;
          f.comboFinishTimer = 1.75;
          f.comboCount = 0;
          f.comboDamage = 0;
          f.comboResetTimer = 0;
        }
        if (f.comboFinishTimer > 0) {
          f.comboFinishTimer = Math.max(0, f.comboFinishTimer - dt);
        }
      }
      if (this.transitionTimer <= 0) {
        if (this.phase === 'WAVE_CLEAR') {
          if (this.upgradePoints > 0 && this.openUpgradePicker(true)) {
            return;
          }
          this.setupSurvivalWave(this.wave + 1, false);
        } else if (this.phase === 'ROUND_END') {
          this.setupVersusRound(this.round + 1);
        }
      }
      return;
    }

    if (this.phase === 'MATCH_OVER') {
      for (const f of this.fighters) {
        this.updateFighterPhysics(f, simDt);
      }
      return;
    }

    // Active FIGHT phase
    if (!this.isDemoMode) {
      this.matchTimer = Math.max(0, this.matchTimer - simDt);
    }

    // Tick structure hit-flash & tremor timers
    for (const st of this.structureStates.values()) {
      if (st.hitFlash > 0) st.hitFlash = Math.max(0, st.hitFlash - dt);
      if (st.shakeTimer > 0) st.shakeTimer = Math.max(0, st.shakeTimer - dt);
    }

    // Periodic arena prop drops (LF2 brawl atmosphere!)
    this.itemSpawnTimer -= simDt;
    if (this.itemSpawnTimer <= 0) {
      this.itemSpawnTimer = this.mode === 'SURVIVAL' ? 6.0 : 7.2;
      if (this.items.length < 6) {
        this.spawnRandomArenaItem();
      }
    }

    // Build inputs per fighter
    const remoteInputForTick = this.consumedRemoteEdges
      ? {
          ...this.latestRemoteInput,
          attackPressed: false,
          jumpPressed: false,
          defendPressed: false,
          dashPressed: false,
          skillFwdPressed: false,
          skillUpPressed: false,
          skillDownPressed: false,
          runTriggerDir: 0 as const,
        }
      : this.latestRemoteInput;
    this.consumedRemoteEdges = true;

    const difficulty =
      this.mode === 'SURVIVAL'
        ? Math.min(0.95, 0.36 + (this.wave - 1) * 0.085)
        : this.isDemoMode
          ? 0.7
          : 0.65;

    const structures = this.getActiveStructures();
    const stageBuffPadPos = this.getStageBuffPadPos();

    for (const f of this.fighters) {
      let inp: InputState;
      if (this.isDemoMode) {
        inp = this.aiBrain.computeInput(
          f,
          this.fighters,
          this.items,
          this.projectiles,
          structures,
          this.buffDrops,
          stageBuffPadPos,
          difficulty,
          simDt
        );
      } else if (f.slot === 0 && f.isPlayer) {
        inp = p1Input;
      } else if (f.slot === 1 && this.mode === 'P2P') {
        inp = remoteInputForTick;
      } else if (f.slot === 1 && this.mode === 'LOCAL_VS' && this.localSubMode === 'LOCAL_2P') {
        inp = p2LocalInput;
      } else {
        inp = this.aiBrain.computeInput(
          f,
          this.fighters,
          this.items,
          this.projectiles,
          structures,
          this.buffDrops,
          stageBuffPadPos,
          difficulty,
          simDt
        );
      }
      this.updateFighter(f, inp, simDt);
    }

    this.resolveFighterSoftSeparation(simDt);
    this.enforceVersusCameraLeash();
    this.updateItems(simDt);
    this.updateBuffsAndDrops(simDt);
    this.updateOrbitSwords(simDt);
    this.updateVortexes(simDt);
    this.updateSkyHazards(simDt);
    this.updateWaveEventsAndMeteors(simDt);
    this.updateProjectiles(simDt);
    this.updateCamera(simDt);
    this.checkMatchConditions();
  }

  public getStageBuffPadPos(): StageBuffPadGoal | null {
    if (this.stageBuffCooldown > 0) return null;
    const pad = this.getActiveStructures().find((s) => s.grantsBuffPad);
    if (!pad) return null;
    return {
      x: pad.x + pad.width * 0.5,
      z: (pad.zMin + pad.zMax) * 0.5,
      y: pad.height,
    };
  }

  public spawnRandomBuffDrop(x?: number, z?: number, y = 300): void {
    const type: BuffType = BUFF_TYPES[Math.floor(Math.random() * BUFF_TYPES.length)];
    const minX = Math.max(ARENA_MIN_X + 120, this.cameraX + 110);
    const maxX = Math.min(ARENA_MAX_X - 120, this.cameraX + ARENA_WIDTH - 110);
    const spawnX = x ?? minX + Math.random() * Math.max(80, maxX - minX);
    const spawnZ = z ?? ARENA_MIN_Z + 38 + Math.random() * (ARENA_MAX_Z - ARENA_MIN_Z - 64);

    this.buffDrops.push({
      id: nextId('bf'),
      type,
      x: Math.max(ARENA_MIN_X + 60, Math.min(ARENA_MAX_X - 60, spawnX)),
      z: Math.max(ARENA_MIN_Z + 12, Math.min(ARENA_MAX_Z - 14, spawnZ)),
      y,
      vx: (Math.random() - 0.5) * 90,
      vy: 60,
      lifeTimer: 20,
      bobPhase: Math.random() * Math.PI * 2,
    });
  }

  private grantBuffToFighter(f: FighterEntity, type: BuffType, fromStagePad: boolean): void {
    const spec = BUFF_SPECS[type];
    f.activeBuff = {
      type,
      remaining: spec.duration,
      maxDuration: spec.duration,
    };
    if (type === 'fury') {
      f.mp = Math.min(f.maxMp, f.mp + 40);
    } else if (type === 'armor') {
      f.superArmorTimer = Math.max(f.superArmorTimer, 2.2);
    }

    const label = fromStagePad ? `登台增益 · ${spec.name}!` : `获得 ${spec.name}!`;
    this.spawnRingBurst(f.x, f.z, f.y + 44, spec.color, 92);
    this.spawnSparkBurst(f.x, f.z, f.y + 44, spec.accent, 22);
    this.spawnCallout(label, f.x, f.z - f.y - 98, spec.color, 1.25, spec.shortName);
    this.recordFx({ k: 'buff', x: f.x, z: f.z, y: f.y + 44, c: spec.color, txt: label });
    if (!this.isDemoMode) {
      soundEngine.playDrink();
    }
  }

  private updateBuffsAndDrops(dt: number): void {
    // 1. Tick Stage Buff Pad recharge & claim check (Both 2F Grand Stage Altar AND Nine-Heavens Summit Cloud Altar!)
    if (this.stageBuffCooldown > 0) {
      this.stageBuffCooldown = Math.max(0, this.stageBuffCooldown - dt);
    } else {
      const padStructs = this.getActiveStructures().filter((s) => s.grantsBuffPad);
      let granted = false;
      for (const padStruct of padStructs) {
        if (granted) break;
        const padCx = padStruct.x + padStruct.width * 0.5;
        const padCz = (padStruct.zMin + padStruct.zMax) * 0.5;
        for (const f of this.fighters) {
          if (f.state === 'KO') continue;
          if (
            Math.abs(f.y - padStruct.height) < 34 &&
            Math.abs(f.x - padCx) < 92 &&
            Math.abs(f.z - padCz) < 42
          ) {
            const type: BuffType = BUFF_TYPES[Math.floor(Math.random() * BUFF_TYPES.length)];
            this.grantBuffToFighter(f, type, true);
            if (padStruct.height > 700 && f.awakenTimer <= 0) {
              // Bonus Awaken energy for soaring all the way to the Nine-Heavens Cloud Summit Altar!
              f.awakenGauge = Math.min(100, f.awakenGauge + 25);
              this.spawnCallout('九霄云巅赐福 · 法相 +25%', f.x, f.z - f.y - 122, '#FEF08A', 1.1);
            }
            this.stageBuffCooldown = 10.5;
            granted = true;
            break;
          }
        }
      }
    }

    // 2. Periodic random ground-dropping Buff Orbs ("掉到地上，谁碰到就是谁的")
    this.buffSpawnTimer -= dt;
    if (this.buffSpawnTimer <= 0) {
      this.buffSpawnTimer = 7.5 + Math.random() * 2.5;
      if (this.buffDrops.length < 2) {
        this.spawnRandomBuffDrop();
      }
    }

    // 3. Physics & Touch-to-Claim collision for Buff Drops
    for (let i = this.buffDrops.length - 1; i >= 0; i--) {
      const b = this.buffDrops[i];
      b.lifeTimer -= dt;
      b.bobPhase += dt * 4.5;

      b.x = Math.max(ARENA_MIN_X + 36, Math.min(ARENA_MAX_X - 36, b.x + b.vx * dt));
      const groundY = this.getFloorHeightAt(b.x, b.z, b.y + 8);
      if (b.y > groundY || b.vy !== 0) {
        b.vy -= GRAVITY * 0.72 * dt;
        b.y += b.vy * dt;
        if (b.y <= groundY) {
          b.y = groundY;
          if (Math.abs(b.vy) > 170) {
            b.vy = Math.abs(b.vy) * 0.42;
            b.vx *= 0.65;
            this.spawnSparkBurst(b.x, b.z, b.y + 10, BUFF_SPECS[b.type].color, 8);
          } else {
            b.vy = 0;
            b.vx = 0;
          }
        }
      } else {
        b.vx *= Math.pow(0.01, dt);
      }

      // Instant touch-to-claim by ANY living fighter (Player or AI!)
      let claimed = false;
      for (const f of this.fighters) {
        if (f.state === 'KO') continue;
        if (
          Math.abs(f.x - b.x) < 48 &&
          Math.abs(f.z - b.z) < 36 &&
          Math.abs(f.y + 28 - (b.y + 18)) < 58
        ) {
          this.grantBuffToFighter(f, b.type, false);
          claimed = true;
          break;
        }
      }

      if (claimed || b.lifeTimer <= 0) {
        this.buffDrops.splice(i, 1);
      }
    }
  }

  public getFloorHeightAt(x: number, z: number, currentY: number, vy = 0): number {
    const structures = this.getActiveStructures();
    let bestH = 0;
    for (let i = 0; i < structures.length; i++) {
      const s = structures[i];
      if (z < s.zMin || z > s.zMax) continue;
      const baseH = s.baseHeight ?? 0;

      // One-way floating sky cloud platforms: jump straight up through them, land smoothly on descent!
      if (s.isOneWay && vy > 85) continue;

      if (x >= s.x && x <= s.x + s.width) {
        if (currentY >= s.height - 26 && s.height > bestH) {
          bestH = s.height;
        }
      } else if (s.rampLeft && x >= s.x - s.rampLeft && x < s.x) {
        const t = (x - (s.x - s.rampLeft)) / s.rampLeft;
        const rh = baseH + t * (s.height - baseH);
        if (currentY >= rh - 26 && rh > bestH) {
          bestH = rh;
        }
      } else if (s.rampRight && x > s.x + s.width && x <= s.x + s.width + s.rampRight) {
        const t = 1 - (x - (s.x + s.width)) / s.rampRight;
        const rh = baseH + t * (s.height - baseH);
        if (currentY >= rh - 26 && rh > bestH) {
          bestH = rh;
        }
      }
    }
    return bestH;
  }

  private updateCamera(dt: number): void {
    const p1 = this.fighters.find((f) => f.team === 0);
    const p2 =
      this.fighters.find((f) => f.team === 1 && f.state !== 'KO') ??
      this.fighters.find((f) => f.team === 1);
    let focusX = WORLD_WIDTH * 0.5;
    let focusY = 0;

    if (this.mode === 'SURVIVAL' && !this.isDemoMode && p1) {
      focusX = p1.x + p1.facing * 95;
      focusY = p1.y;
    } else if (p1 && p2) {
      focusX = (p1.x + p2.x) * 0.5;
      focusY = Math.max(p1.y, p2.y) * 0.65 + ((p1.y + p2.y) * 0.5) * 0.35;
    } else if (p1) {
      focusX = p1.x;
      focusY = p1.y;
    }

    const targetCamX = Math.max(0, Math.min(WORLD_WIDTH - ARENA_WIDTH, focusX - ARENA_WIDTH * 0.5));
    this.cameraX += (targetCamX - this.cameraX) * Math.min(1, dt * 6.5);

    const targetCamY = Math.max(0, Math.min(MAX_CAMERA_Y, focusY - 175));
    this.cameraY += (targetCamY - this.cameraY) * Math.min(1, dt * 6.0);
  }

  private enforceVersusCameraLeash(): void {
    if (this.mode === 'SURVIVAL' && !this.isDemoMode) return;
    if (this.fighters.length < 2) return;
    const a = this.fighters[0];
    const b = this.fighters[1];
    const maxGap = ARENA_WIDTH - 190;
    const dx = b.x - a.x;
    if (Math.abs(dx) > maxGap) {
      const mid = (a.x + b.x) * 0.5;
      const sign = dx >= 0 ? 1 : -1;
      a.x = Math.max(ARENA_MIN_X, Math.min(ARENA_MAX_X, mid - sign * (maxGap * 0.5)));
      b.x = Math.max(ARENA_MIN_X, Math.min(ARENA_MAX_X, mid + sign * (maxGap * 0.5)));
    }
  }

  private spawnRandomArenaItem(): void {
    const r = Math.random();
    let type: WeaponType = 'broadsword';
    if (r < 0.24) type = 'broadsword';
    else if (r < 0.46) type = 'bat';
    else if (r < 0.64) type = 'boomerang';
    else if (r < 0.80) type = 'crate';
    else if (r < 0.91) type = 'hp_potion';
    else type = 'mp_potion';

    // Spawn near active camera view so players always spot fresh weapons!
    const minX = Math.max(ARENA_MIN_X + 100, this.cameraX + 120);
    const maxX = Math.min(ARENA_MAX_X - 100, this.cameraX + ARENA_WIDTH - 120);
    const x = minX + Math.random() * Math.max(80, maxX - minX);
    const z = ARENA_MIN_Z + 28 + Math.random() * (ARENA_MAX_Z - ARENA_MIN_Z - 56);
    this.spawnItem(type, x, z, true);
  }

  private updateFighter(f: FighterEntity, inp: InputState, dt: number): void {
    const profile = FIGHTER_ROSTER[f.fighterId];
    f.animTime += dt;

    // Smooth red damage trail bar & squash recovery
    if (f.displayHp > f.hp) {
      f.displayHp = Math.max(f.hp, f.displayHp - 180 * dt);
    } else {
      f.displayHp = f.hp;
    }
    f.squashX += (1 - f.squashX) * Math.min(1, dt * 16);
    f.squashY += (1 - f.squashY) * Math.min(1, dt * 16);

    // Passive MP, Guard regeneration, Orbiting Sword rotation & Awaken Avatar tick
    if (f.state !== 'KO') {
      f.orbitAngle += dt * 3.8;
      const locked = this.findAutoLockTarget(f);
      f.lockedTargetUid = locked ? locked.uid : null;

      if (f.awakenTimer > 0) {
        f.awakenTimer = Math.max(0, f.awakenTimer - dt);
        f.mp = f.maxMp;
        f.airHoverEnergy = f.maxAirHoverEnergy;
        f.airJumpsUsed = 0;
        if (this.frameCount % 4 === 0) {
          f.afterimages.push({
            x: f.x,
            z: f.z,
            y: f.y,
            facing: f.facing,
            state: f.state,
            alpha: 0.42,
            color: '#FDE047',
          });
        }
      } else {
        const furyBonus = f.activeBuff?.type === 'fury' ? 20 : 0;
        const spiritSeaBonus = this.getUpgradeLevel(f, 'spirit_sea') * 5.0;
        const surgeMult = this.waveEvent?.type === 'spirit_surge' ? 2.4 : 1.0;
        f.mp = Math.min(
          f.maxMp,
          f.mp + ((f.state === 'IDLE' ? 13.0 : 9.0) + furyBonus + spiritSeaBonus) * surgeMult * dt
        );
      }

      if (f.state !== 'DEFEND' && f.state !== 'DIZZY') {
        f.guard = Math.min(f.maxGuard, f.guard + 20 * dt);
        f.guardHoldTimer = 0;
      }
      if (f.activeBuff) {
        f.activeBuff.remaining -= dt;
        if (f.activeBuff.remaining <= 0) {
          f.activeBuff = null;
        }
      }
      if (f.airHangTimer > 0) {
        f.airHangTimer = Math.max(0, f.airHangTimer - dt);
      }
    }

    if (f.hitFlashTimer > 0) f.hitFlashTimer = Math.max(0, f.hitFlashTimer - dt);
    if (f.invulnTimer > 0) f.invulnTimer = Math.max(0, f.invulnTimer - dt);
    if (f.superArmorTimer > 0) f.superArmorTimer = Math.max(0, f.superArmorTimer - dt);
    if (f.comboWindowTimer > 0) f.comboWindowTimer = Math.max(0, f.comboWindowTimer - dt);
    if (f.dashCooldown > 0) f.dashCooldown = Math.max(0, f.dashCooldown - dt);
    if (f.primaryShotCooldown > 0) f.primaryShotCooldown = Math.max(0, f.primaryShotCooldown - dt);
    if (f.comboResetTimer > 0) {
      f.comboResetTimer -= dt;
      if (f.comboResetTimer <= 0) {
        if (f.comboCount >= 2 && f.comboDamage > 0) {
          f.lastComboHits = f.comboCount;
          f.lastComboDamage = f.comboDamage;
          f.comboFinishTimer = 1.75;
        }
        f.comboCount = 0;
        f.comboDamage = 0;
        f.comboResetTimer = 0;
      }
    }
    if (f.comboFinishTimer > 0) {
      f.comboFinishTimer = Math.max(0, f.comboFinishTimer - dt);
    }

    // Decay afterimages
    for (let i = f.afterimages.length - 1; i >= 0; i--) {
      f.afterimages[i].alpha -= dt * 3.4;
      if (f.afterimages[i].alpha <= 0) f.afterimages.splice(i, 1);
    }

    // Emergency Burst Escape (Guilty Gear / Nekketsu style: press L + K while being comboed!)
    if (
      (f.state === 'HURT' || f.state === 'LAUNCHED' || f.state === 'KNOCKDOWN') &&
      f.hurtComboHits >= 2 &&
      f.hp > 0 &&
      ((inp.defend && inp.jumpPressed) || (inp.jump && inp.defendPressed))
    ) {
      const burstCost = f.hp < f.maxHp * 0.35 ? 0 : 25;
      if (f.mp >= burstCost) {
        this.triggerBurstEscape(f, burstCost);
        this.updateFighterPhysics(f, dt);
        return;
      }
    }

    // 120ms Input Buffer (classic fighting game responsiveness!)
    if (f.bufferTimer > 0) {
      f.bufferTimer -= dt;
      if (f.bufferTimer <= 0) f.bufferedAction = null;
    }
    const lf2Skill = this.detectLf2SkillInput(f, inp);
    if (lf2Skill) {
      f.bufferedAction = lf2Skill;
      f.bufferTimer = 0.14;
    } else if (
      (inp.defendPressed || inp.jumpPressed || inp.dashPressed) &&
      (f.state === 'LAUNCHED' || f.state === 'KNOCKDOWN')
    ) {
      // Generous Ukemi trigger: L (Defend), K (Jump), or Shift/Space (Dash) rolls out safely!
      f.bufferedAction = 'UKEMI';
      f.bufferTimer = 0.28;
    } else if (inp.dashPressed) {
      f.bufferedAction = 'DASH';
      f.bufferTimer = 0.14;
    } else if (inp.attackPressed) {
      f.bufferedAction = 'ATTACK';
      f.bufferTimer = 0.13;
    } else if (inp.jumpPressed) {
      f.bufferedAction = 'JUMP';
      f.bufferTimer = 0.13;
    }

    if (f.state === 'KO') {
      this.updateFighterPhysics(f, dt);
      return;
    }

    f.stateTimer += dt;

    // Handle active states
    switch (f.state) {
      case 'HURT':
      case 'DIZZY': {
        if (f.stateTimer >= f.stateDuration) {
          f.state = 'IDLE';
          f.stateTimer = 0;
          f.hurtComboHits = 0;
          if (f.guard <= 5) f.guard = f.maxGuard * 0.7;
        }
        break;
      }

      case 'LAUNCHED': {
        // Spawn occasional speed trails when launched fast
        if (Math.hypot(f.vx, f.vy) > 450 && this.frameCount % 3 === 0) {
          f.afterimages.push({
            x: f.x,
            z: f.z,
            y: f.y,
            facing: f.facing,
            state: f.state,
            alpha: 0.4,
            color: '#94A3B8',
          });
        }
        break;
      }

      case 'KNOCKDOWN': {
        // Generous Ukemi roll recovery (L or K + direction) so players can escape corner pressure!
        if (f.bufferedAction === 'UKEMI' && f.stateTimer < 0.56 && f.hp > 0) {
          this.triggerUkemi(f, inp);
          break;
        }
        if (f.stateTimer >= f.stateDuration) {
          f.state = 'IDLE';
          f.stateTimer = 0;
          f.otgVulnerable = false;
          f.otgCount = 0;
          f.hurtComboHits = 0;
          f.juggleGravityScale = 1;
          f.wallBounceCount = 0;
          // Generous fighting-game Wake-Up Invulnerability (起身无敌保护)
          f.invulnTimer = Math.max(f.invulnTimer, 1.05);
          this.spawnRingBurst(f.x, f.z, f.y + 28, '#38BDF8', 46);
        }
        break;
      }

      case 'UKEMI': {
        if (this.frameCount % 2 === 0) {
          f.afterimages.push({
            x: f.x,
            z: f.z,
            y: f.y,
            facing: f.facing,
            state: 'UKEMI',
            alpha: 0.55,
            color: '#38BDF8',
          });
        }
        if (f.stateTimer >= f.stateDuration) {
          f.state = 'IDLE';
          f.stateTimer = 0;
          f.vx *= 0.3;
        }
        break;
      }

      case 'DASH': {
        if (this.frameCount % 2 === 0) {
          f.afterimages.push({
            x: f.x,
            z: f.z,
            y: f.y,
            facing: f.facing,
            state: 'DASH',
            alpha: 0.64,
            color: f.awakenTimer > 0 ? '#FDE047' : profile.palette.aura,
          });
        }
        // Allow firing J ranged shot right out of the tail end of a Flash-Step!
        if (f.bufferedAction === 'ATTACK' && f.stateTimer >= f.stateDuration * 0.55) {
          this.fireImmortalPrimaryShot(f, inp);
          break;
        }
        if (f.stateTimer >= f.stateDuration) {
          const fl = this.getFloorHeightAt(f.x, f.z, f.y + 4, f.vy);
          f.state = f.y - fl > 6 ? 'JUMP' : 'IDLE';
          f.stateTimer = 0;
          f.vx *= 0.36;
          f.vz *= 0.36;
        }
        break;
      }

      case 'PICKUP':
      case 'DRINK':
      case 'THROW': {
        if (f.stateTimer >= f.stateDuration) {
          f.state = 'IDLE';
          f.stateTimer = 0;
        }
        break;
      }

      case 'ATTACK_1':
      case 'ATTACK_2':
      case 'ATTACK_3':
      case 'ATTACK_4':
      case 'RUN_ATTACK':
      case 'JUMP_ATTACK':
      case 'OTG_ATTACK':
      case 'SKILL_FWD':
      case 'SKILL_UP':
      case 'SKILL_DOWN': {
        this.processAttackActiveFrames(f, dt);

        // Flash-Step cancel out of any cast recovery!
        if (f.bufferedAction === 'DASH' && f.hitRegistered && f.dashCooldown <= 0) {
          this.performFlashDash(f, inp);
          break;
        }

        // Allow seamless cancel into immortal skills, Qinggong jump, or rapid J ranged fire!
        if (
          f.hitRegistered &&
          (f.state === 'ATTACK_1' ||
            f.state === 'ATTACK_2' ||
            f.state === 'ATTACK_3' ||
            f.state === 'JUMP_ATTACK') &&
          f.stateTimer >= f.stateDuration * 0.45
        ) {
          if (
            f.bufferedAction === 'SKILL_FWD' ||
            f.bufferedAction === 'SKILL_UP' ||
            f.bufferedAction === 'SKILL_DOWN'
          ) {
            this.tryExecuteSkill(f, f.bufferedAction);
            break;
          }
          if (f.bufferedAction === 'JUMP' && f.airJumpsUsed < f.maxAirJumps) {
            this.performQinggongAirJump(f, inp);
            break;
          }
          if (f.bufferedAction === 'ATTACK' && f.primaryShotCooldown <= 0) {
            this.fireImmortalPrimaryShot(f, inp);
            break;
          }
        }

        if (f.stateTimer >= f.stateDuration) {
          const fl = this.getFloorHeightAt(f.x, f.z, f.y + 4, f.vy);
          f.state = f.y - fl > 4 ? 'JUMP' : 'IDLE';
          f.stateTimer = 0;
          f.hitRegistered = false;
        }
        break;
      }

      case 'JUMP': {
        // Qinggong Air Steering (graceful & responsive sky control!)
        const qgSpd = 1 + this.getUpgradeLevel(f, 'qinggong_wing') * 0.1;
        const spdBuff = (f.activeBuff?.type === 'spd' ? 1.24 : 1.0) * (f.awakenTimer > 0 ? 1.35 : 1.0);
        const airSpeed = profile.moveSpeed * 1.06 * qgSpd * spdBuff;
        const maxAirVx = profile.runSpeed * 1.04 * qgSpd * spdBuff;
        if (inp.left) {
          f.vx = Math.max(f.vx - airSpeed * 4.8 * dt, -maxAirVx);
          f.facing = -1;
        } else if (inp.right) {
          f.vx = Math.min(f.vx + airSpeed * 4.8 * dt, maxAirVx);
          f.facing = 1;
        }
        if (inp.up) f.vz = -profile.moveSpeed * 0.65 * qgSpd;
        else if (inp.down) f.vz = profile.moveSpeed * 0.65 * qgSpd;
        else f.vz *= 0.85;

        // -1. Mid-Air Flash-Step (空中闪身瞬移!)
        if (f.bufferedAction === 'DASH' && f.dashCooldown <= 0) {
          this.performFlashDash(f, inp);
          break;
        }

        // 0. Mid-Air Guard / Absorb Shield (空中亦可施展乾坤护盾吸收反弹!)
        if (inp.defend) {
          f.state = 'DEFEND';
          f.stateTimer = 0;
          f.guardHoldTimer = 0;
          f.vx *= 0.35;
          f.vz = 0;
          break;
        }

        // 1. Mid-Air Immortal Spell Casting (御空一键施展仙术!)
        if (
          f.bufferedAction === 'SKILL_FWD' ||
          f.bufferedAction === 'SKILL_UP' ||
          f.bufferedAction === 'SKILL_DOWN'
        ) {
          if (this.tryExecuteSkill(f, f.bufferedAction)) {
            break;
          }
          f.bufferedAction = null;
        }

        // 2. Multi-Jump Qinggong (轻功连跳 · 踏云登天!)
        if (f.bufferedAction === 'JUMP' && f.airJumpsUsed < f.maxAirJumps) {
          this.performQinggongAirJump(f, inp);
          break;
        }

        // 3. Mid-Air Immortal Ranged Primary Attack (J = 空中御气远程连射 / 法宝变招!)
        if (f.bufferedAction === 'ATTACK') {
          this.fireImmortalPrimaryShot(f, inp);
        }
        break;
      }

      case 'DEFEND': {
        f.guardHoldTimer += dt;
        f.vx *= Math.pow(0.002, dt);
        f.vz *= Math.pow(0.002, dt);
        // Hover gently if guarding in mid-air
        const flNow = this.getFloorHeightAt(f.x, f.z, f.y + 4, f.vy);
        if (f.y - flNow > 10 && f.airHoverEnergy > 0) {
          f.vy = Math.max(f.vy, -18);
          f.airHangTimer = 0.1;
        }
        // Flash-Step directly out of Guard!
        if (f.bufferedAction === 'DASH' && f.dashCooldown <= 0) {
          this.performFlashDash(f, inp);
          break;
        }
        // Pressing J while holding guard unleashes Absorbed Rebound Blast immediately!
        if (inp.attackPressed && f.absorbEnergy >= 15) {
          this.triggerAbsorbRebound(f);
          break;
        }
        if (
          f.bufferedAction === 'SKILL_FWD' ||
          f.bufferedAction === 'SKILL_UP' ||
          f.bufferedAction === 'SKILL_DOWN'
        ) {
          this.tryExecuteSkill(f, f.bufferedAction);
          break;
        }
        if (!inp.defend) {
          // Releasing guard after absorbing damage automatically blasts it back!
          if (f.absorbEnergy >= 15) {
            this.triggerAbsorbRebound(f);
            break;
          }
          f.state = f.y - flNow > 10 ? 'JUMP' : 'IDLE';
          f.stateTimer = 0;
          f.guardHoldTimer = 0;
        }
        break;
      }

      case 'IDLE':
      case 'WALK':
      case 'RUN': {
        f.hurtComboHits = 0;
        this.handleNeutralInput(f, inp, dt);
        break;
      }
    }

    this.updateFighterPhysics(f, dt, inp);
  }

  private detectLf2SkillInput(
    f: FighterEntity,
    inp: InputState
  ): 'SKILL_FWD' | 'SKILL_UP' | 'SKILL_DOWN' | null {
    // Dedicated quick shortcuts (U / I / O)
    if (inp.skillFwdPressed) return 'SKILL_FWD';
    if (inp.skillUpPressed) return 'SKILL_UP';
    if (inp.skillDownPressed) return 'SKILL_DOWN';

    // Authentic LF2 directional command: Defend (L) + Direction + Attack (J)
    if (inp.defend && inp.attackPressed) {
      if (inp.up) return 'SKILL_UP';
      if (inp.down) return 'SKILL_DOWN';
      if (inp.left || inp.right) {
        if (inp.left) f.facing = -1;
        if (inp.right) f.facing = 1;
        return 'SKILL_FWD';
      }
    }
    return null;
  }

  private handleNeutralInput(f: FighterEntity, inp: InputState, dt: number): void {
    const profile = FIGHTER_ROSTER[f.fighterId];

    // 0. 1-Tap Immortal Flash-Step (Shift / Space 闪身!)
    if (f.bufferedAction === 'DASH' && f.dashCooldown <= 0) {
      this.performFlashDash(f, inp);
      return;
    }

    // 1. Immortal Skills (U / I / O — weapon automatically transforms U & O!)
    if (
      f.bufferedAction === 'SKILL_FWD' ||
      f.bufferedAction === 'SKILL_UP' ||
      f.bufferedAction === 'SKILL_DOWN'
    ) {
      if (this.tryExecuteSkill(f, f.bufferedAction)) {
        return;
      }
      f.bufferedAction = null;
    }

    // 2. Defend (乾坤护盾 — works even while holding any Dharma Artifact!)
    if (inp.defend) {
      f.state = 'DEFEND';
      f.stateTimer = 0;
      f.guardHoldTimer = 0;
      f.vx *= 0.25;
      f.vz = 0;
      return;
    }

    const qgLv = this.getUpgradeLevel(f, 'qinggong_wing');
    const spdMult = (f.activeBuff?.type === 'spd' ? 1.28 : 1.0) * (1 + qgLv * 0.1);
    const jumpMult = (f.activeBuff?.type === 'spd' ? 1.14 : 1.0) * (1 + qgLv * 0.08);

    // 3. Jump (Initial Qinggong Leap)
    if (f.bufferedAction === 'JUMP') {
      f.bufferedAction = null;
      f.state = 'JUMP';
      f.stateTimer = 0;
      f.airJumpsUsed = 0;
      f.airComboCount = 0;
      f.vy = profile.jumpForce * jumpMult;
      f.squashX = 0.82;
      f.squashY = 1.24;
      this.spawnDustBurst(f.x, f.z, 5);
      if (!this.isDemoMode) soundEngine.playJump();
      return;
    }

    // 4. J = Immortal Ranged Primary Attack (神仙御气远程主攻 / 拾取法宝自动变招!)
    if (f.bufferedAction === 'ATTACK') {
      // If standing right on a different grounded weapon and holding Down, quick-swap it!
      if (inp.down) {
        const nearbyItem = this.findNearestPickupItem(f);
        if (nearbyItem) {
          f.bufferedAction = null;
          this.pickupItem(f, nearbyItem);
          return;
        }
      }
      this.fireImmortalPrimaryShot(f, inp);
      return;
    }

    // 5. Movement: Double-tap Run or Walk
    const isRunning = f.state === 'RUN';
    if (inp.runTriggerDir !== 0) {
      f.state = 'RUN';
      f.facing = inp.runTriggerDir;
      f.vx = inp.runTriggerDir * profile.runSpeed * spdMult;
      this.spawnDustBurst(f.x, f.z, 6);
      return;
    }

    const moveX = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    const moveZ = (inp.down ? 1 : 0) - (inp.up ? 1 : 0);

    if (isRunning) {
      if (moveX === f.facing) {
        f.vx = f.facing * profile.runSpeed * spdMult;
        f.vz = moveZ * profile.moveSpeed * 0.65 * spdMult;
        if (this.frameCount % 4 === 0) {
          f.afterimages.push({
            x: f.x,
            z: f.z,
            y: f.y,
            facing: f.facing,
            state: 'RUN',
            alpha: 0.32,
            color: f.activeBuff ? BUFF_SPECS[f.activeBuff.type].color : profile.palette.aura,
          });
        }
        return;
      } else {
        f.state = 'IDLE';
      }
    }

    if (moveX !== 0 || moveZ !== 0) {
      f.state = 'WALK';
      if (moveX !== 0) f.facing = moveX > 0 ? 1 : -1;
      const diag = moveX !== 0 && moveZ !== 0 ? 0.82 : 1;
      f.vx = moveX * profile.moveSpeed * diag * spdMult;
      f.vz = moveZ * profile.moveSpeed * 0.62 * diag * spdMult;
    } else {
      f.state = 'IDLE';
      f.vx *= Math.pow(0.0008, dt);
      f.vz *= Math.pow(0.0008, dt);
    }
  }

  private performFlashDash(f: FighterEntity, inp: InputState): void {
    if (f.dashCooldown > 0) return;
    const profile = FIGHTER_ROSTER[f.fighterId];
    f.bufferedAction = null;
    f.state = 'DASH';
    f.stateTimer = 0;
    f.stateDuration = 0.18;
    f.dashCooldown = f.awakenTimer > 0 ? 0.35 : 0.62;
    f.invulnTimer = Math.max(f.invulnTimer, 0.34);

    let dirX = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    const dirZ = (inp.down ? 1 : 0) - (inp.up ? 1 : 0);
    if (dirX === 0 && dirZ === 0) {
      dirX = f.facing;
    }
    if (dirX !== 0) f.facing = dirX > 0 ? 1 : -1;

    const dashSpd = 1280 * (f.awakenTimer > 0 ? 1.18 : 1.0);
    const len = Math.max(1, Math.hypot(dirX, dirZ));
    f.vx = (dirX / len) * dashSpd;
    f.vz = (dirZ / len) * dashSpd * 0.48;

    const fl = this.getFloorHeightAt(f.x, f.z, f.y + 4, f.vy);
    if (f.y - fl > 10) {
      f.vy = Math.max(f.vy, 65);
      f.airHangTimer = Math.max(f.airHangTimer, 0.28);
    }

    f.squashX = 1.28;
    f.squashY = 0.78;
    for (let k = 0; k < 3; k++) {
      f.afterimages.push({
        x: f.x - f.facing * k * 14,
        z: f.z,
        y: f.y,
        facing: f.facing,
        state: 'DASH',
        alpha: 0.72 - k * 0.16,
        color: '#FDE047',
      });
    }
    this.spawnRingBurst(f.x, f.z, f.y + 42, '#FDE047', 68);
    this.spawnSparkBurst(f.x, f.z, f.y + 42, profile.palette.aura, 12);
    if (f.slot === 0 && !this.isDemoMode) {
      this.spawnCallout('闪身!', f.x, f.z - f.y - 88, '#FEF08A', 0.92);
    }
    this.recordFx({ k: 'dash', x: f.x, z: f.z, y: f.y + 42, c: profile.palette.aura });
    if (!this.isDemoMode) soundEngine.playWhoosh(1.55);
  }

  private consumeWeaponDurability(f: FighterEntity, amount: number): void {
    if (!f.weapon) return;
    const spec = WEAPON_SPECS[f.weapon.type];
    if (spec.isConsumable) return;
    f.weapon.durability -= amount;
    if (f.weapon.durability <= 0) {
      this.spawnSparkBurst(f.x + f.facing * 40, f.z, f.y + 44, spec.color, 18);
      this.spawnRingBurst(f.x + f.facing * 36, f.z, f.y + 44, spec.accent, 64);
      this.spawnCallout(`${spec.name} · 灵力耗尽`, f.x, f.z - f.y - 92, '#CBD5E1', 0.95);
      f.weapon = null;
    }
  }

  private fireImmortalPrimaryShot(f: FighterEntity, inp: InputState): void {
    f.bufferedAction = null;
    if (f.primaryShotCooldown > 0) return;

    const profile = FIGHTER_ROSTER[f.fighterId];
    const weaponType = f.weapon?.type ?? null;
    const target = this.findAutoLockTarget(f);

    if (inp.left) f.facing = -1;
    else if (inp.right) f.facing = 1;
    else if (target) f.facing = target.x >= f.x ? 1 : -1;

    const hasteMult = f.awakenTimer > 0 ? 0.72 : 1.0;
    const baseCd =
      weaponType === 'broadsword'
        ? 0.22
        : weaponType === 'crate'
          ? 0.34
          : weaponType === 'boomerang'
            ? 0.28
            : 0.24;
    f.primaryShotCooldown = baseCd * hasteMult;

    // Enter sleek ranged casting pose with hitRegistered=true (no melee punch hitbox!)
    f.state = 'ATTACK_1';
    f.stateTimer = 0;
    f.stateDuration = Math.min(0.22, f.primaryShotCooldown * 0.92);
    f.hitRegistered = true;
    f.vx *= 0.48;
    f.vz *= 0.48;
    if (f.invulnTimer > 0.14) f.invulnTimer = 0.14;

    const floorY = this.getFloorHeightAt(f.x, f.z, f.y + 4, f.vy);
    const isAirborne = f.y - floorY > 14;
    if (isAirborne) {
      f.vy = Math.max(f.vy, 75);
      f.airHangTimer = Math.max(f.airHangTimer, 0.24);
    }

    const swordMightMult = 1 + this.getUpgradeLevel(f, 'sword_might') * 0.18;
    const skyMult = isAirborne ? 1 + this.getUpgradeLevel(f, 'sky_mastery') * 0.22 : 1.0;
    const atkBuffMult = f.activeBuff?.type === 'atk' ? 1.3 : 1.0;
    const awakenMult = f.awakenTimer > 0 ? 1.3 : 1.0;
    const dmgScale = profile.attackPower * swordMightMult * skyMult * atkBuffMult * awakenMult * (f.isBoss ? 1.12 : 1.0);

    const originX = f.x + f.facing * 42;
    const originY = f.y + 48;

    const aimVector = (speed: number, spreadVy = 0, spreadVz = 0) => {
      if (target) {
        const dx = target.x - originX;
        const dz = target.z - f.z;
        const dy = target.y + 44 - originY;
        const dist = Math.max(1, Math.hypot(dx, dz, dy));
        return {
          vx: (dx / dist) * speed,
          vz: (dz / dist) * speed * 0.68 + spreadVz,
          vy: (dy / dist) * speed + spreadVy,
        };
      }
      return { vx: f.facing * speed, vz: spreadVz, vy: spreadVy };
    };

    if (weaponType === 'broadsword') {
      // 青冥灵剑 -> 青冥三连剑气 (3-way piercing emerald sword fan!)
      const shots = f.awakenTimer > 0 ? 5 : 3;
      for (let i = 0; i < shots; i++) {
        const off = (i - (shots - 1) * 0.5) * 95;
        const vel = aimVector(820, off);
        this.projectiles.push({
          id: nextId('pr'),
          kind: 'wind_slash',
          ownerUid: f.uid,
          ownerTeam: f.team,
          x: originX,
          z: f.z,
          y: originY,
          vx: vel.vx,
          vz: vel.vz,
          vy: vel.vy,
          radius: 34,
          damage: Math.round(24 * dmgScale),
          knockbackX: 210,
          knockbackY: 160,
          hitOtg: true,
          color: '#10B981',
          accent: '#A7F3D0',
          life: 1.35,
          maxLife: 1.35,
          pierce: true,
          homing: i === Math.floor(shots / 2),
          structureDmgMult: 1.2,
          hitUids: [],
        });
      }
      this.spawnSparkBurst(originX, f.z, originY, '#34D399', 10);
      if (!this.isDemoMode) soundEngine.playWhoosh(1.32);
      this.consumeWeaponDurability(f, 1);
    } else if (weaponType === 'bat') {
      // 降魔金刚杵 -> 降魔雷印波 (High-impact crackling golden thunder orb!)
      const shots = f.awakenTimer > 0 ? 2 : 1;
      for (let i = 0; i < shots; i++) {
        const vel = aimVector(760, (i - (shots - 1) * 0.5) * 80);
        this.projectiles.push({
          id: nextId('pr'),
          kind: 'thunder_orb',
          ownerUid: f.uid,
          ownerTeam: f.team,
          x: originX,
          z: f.z,
          y: originY,
          vx: vel.vx,
          vz: vel.vz,
          vy: vel.vy,
          radius: 34,
          damage: Math.round(42 * dmgScale),
          knockbackX: 390,
          knockbackY: 290,
          hitOtg: true,
          color: '#F59E0B',
          accent: '#FEF08A',
          life: 1.5,
          maxLife: 1.5,
          pierce: false,
          homing: true,
          structureDmgMult: 1.95,
          hitUids: [],
        });
      }
      this.spawnSparkBurst(originX, f.z, originY, '#FDE047', 12);
      if (!this.isDemoMode) soundEngine.playWhoosh(0.86);
      this.consumeWeaponDurability(f, 1);
    } else if (weaponType === 'boomerang') {
      // 八卦乾坤圈 -> 飞旋乾坤圈 (Piercing returning Bagua chakram!)
      const shots = f.awakenTimer > 0 ? 2 : 1;
      for (let i = 0; i < shots; i++) {
        const vel = aimVector(790, (i - (shots - 1) * 0.5) * 100);
        this.projectiles.push({
          id: nextId('pr'),
          kind: 'chakram',
          ownerUid: f.uid,
          ownerTeam: f.team,
          x: originX,
          z: f.z,
          y: originY,
          vx: vel.vx,
          vz: vel.vz,
          vy: vel.vy,
          radius: 34,
          damage: Math.round(30 * dmgScale),
          knockbackX: 250,
          knockbackY: 190,
          hitOtg: true,
          color: '#06B6D4',
          accent: '#FDE047',
          life: 1.7,
          maxLife: 1.7,
          pierce: true,
          homing: false,
          returning: false,
          returnTimer: 0.44,
          structureDmgMult: 1.4,
          hitUids: [],
        });
      }
      this.spawnSparkBurst(originX, f.z, originY, '#22D3EE', 10);
      if (!this.isDemoMode) soundEngine.playThrow();
      this.consumeWeaponDurability(f, 1);
    } else if (weaponType === 'crate') {
      // 太古镇魔鼎 -> 镇魔赤焰炮 (Explosive molten cauldron cannonball!)
      const vel = aimVector(670, 140);
      this.projectiles.push({
        id: nextId('pr'),
        kind: 'cauldron_bomb',
        ownerUid: f.uid,
        ownerTeam: f.team,
        x: originX,
        z: f.z,
        y: originY + 8,
        vx: vel.vx,
        vz: vel.vz,
        vy: vel.vy,
        radius: 36,
        damage: Math.round(52 * dmgScale),
        knockbackX: 430,
        knockbackY: 360,
        hitOtg: true,
        color: '#EA580C',
        accent: '#FDE047',
        life: 1.65,
        maxLife: 1.65,
        pierce: false,
        homing: false,
        structureDmgMult: 2.65,
        hitUids: [],
      });
      this.spawnSparkBurst(originX, f.z, originY + 8, '#FB923C', 14);
      if (!this.isDemoMode) soundEngine.playThrow();
      this.consumeWeaponDurability(f, 1);
    } else {
      // Unarmed Immortal Ranged Primary Attack (0 MP rapid elemental spirit bolts!)
      const kind: Projectile['kind'] =
        f.fighterId === 'blaze'
          ? 'fireball'
          : f.fighterId === 'frost'
            ? 'ice_shard'
            : f.fighterId === 'zephyr'
              ? 'wind_slash'
              : 'thunder_orb';
      const shots = f.awakenTimer > 0 ? 2 : 1;
      const spd = kind === 'ice_shard' ? 820 : kind === 'wind_slash' ? 780 : 720;
      for (let i = 0; i < shots; i++) {
        const vel = aimVector(spd, (i - (shots - 1) * 0.5) * 75);
        this.projectiles.push({
          id: nextId('pr'),
          kind,
          ownerUid: f.uid,
          ownerTeam: f.team,
          x: originX,
          z: f.z,
          y: originY,
          vx: vel.vx,
          vz: vel.vz,
          vy: vel.vy,
          radius: kind === 'wind_slash' ? 32 : 26,
          damage: Math.round(28 * dmgScale),
          knockbackX: 230,
          knockbackY: 170,
          hitOtg: true,
          color: f.awakenTimer > 0 ? '#FDE047' : profile.palette.primary,
          accent: f.awakenTimer > 0 ? '#FFFFFF' : profile.palette.accent,
          life: 1.4,
          maxLife: 1.4,
          pierce: kind === 'wind_slash',
          homing: true,
          structureDmgMult: kind === 'thunder_orb' ? 1.45 : 1.0,
          hitUids: [],
        });
      }
      this.spawnSparkBurst(originX, f.z, originY, profile.palette.aura, 8);
      if (!this.isDemoMode) soundEngine.playWhoosh(1.18);
    }

    // Astral Clone echoes J primary ranged bolts too!
    const cloneLv = this.getUpgradeLevel(f, 'astral_clone');
    if (cloneLv >= 1) {
      const cloneX = f.x - f.facing * 52;
      const cloneY = f.y + 72;
      const vel = aimVector(800, 0);
      this.projectiles.push({
        id: nextId('pr'),
        kind: 'ice_shard',
        ownerUid: f.uid,
        ownerTeam: f.team,
        x: cloneX,
        z: f.z,
        y: cloneY,
        vx: vel.vx,
        vz: vel.vz,
        vy: vel.vy,
        radius: 22,
        damage: Math.round(18 * dmgScale),
        knockbackX: 160,
        knockbackY: 120,
        hitOtg: true,
        color: '#22D3EE',
        accent: '#FEF08A',
        life: 1.25,
        maxLife: 1.25,
        pierce: false,
        homing: true,
        structureDmgMult: 0.9,
        hitUids: [],
      });
    }
  }

  private enterAttackState(f: FighterEntity, state: FighterActionState, duration: number): void {
    f.state = state;
    f.stateTimer = 0;
    f.stateDuration = duration;
    f.hitRegistered = false;
    // Standard fighting-game fairness: attacking immediately trims long wakeup invulnerability
    if (f.invulnTimer > 0.14) {
      f.invulnTimer = 0.14;
    }
  }

  private performQinggongAirJump(f: FighterEntity, inp: InputState): void {
    const profile = FIGHTER_ROSTER[f.fighterId];
    const qgLv = this.getUpgradeLevel(f, 'qinggong_wing');
    const spdBuff = f.activeBuff?.type === 'spd' ? 1.14 : 1.0;
    const jumpMult = spdBuff * (1 + qgLv * 0.08);

    f.bufferedAction = null;
    f.airJumpsUsed++;
    f.airComboCount = 0;
    f.state = 'JUMP';
    f.stateTimer = 0;
    f.vy = profile.jumpForce * 0.89 * jumpMult;
    f.airHangTimer = 0.08;
    f.squashX = 0.8;
    f.squashY = 1.25;

    if (inp.left) {
      f.facing = -1;
      f.vx = Math.min(f.vx, -profile.moveSpeed * 1.12);
    } else if (inp.right) {
      f.facing = 1;
      f.vx = Math.max(f.vx, profile.moveSpeed * 1.12);
    }

    // Cloud-stepping Daoist lotus ring & jade silk afterimage!
    f.afterimages.push({
      x: f.x,
      z: f.z,
      y: f.y,
      facing: f.facing,
      state: 'JUMP',
      alpha: 0.65,
      color: profile.palette.aura,
    });
    this.spawnRingBurst(f.x, f.z, f.y + 4, profile.palette.aura, 56);
    this.spawnSparkBurst(f.x, f.z, f.y + 6, '#FEF08A', 8);
    if (f.airJumpsUsed >= 2 && f.slot === 0 && !this.isDemoMode) {
      this.spawnCallout(`踏云 · ${f.airJumpsUsed + 1}段轻功`, f.x, f.z - f.y - 84, '#6EE7B7', 0.88);
    }
    this.recordFx({ k: 'qinggong', x: f.x, z: f.z, y: f.y + 6, c: profile.palette.aura });
    if (!this.isDemoMode) soundEngine.playJump();
  }

  private tryExecuteSkill(
    f: FighterEntity,
    action: 'SKILL_FWD' | 'SKILL_UP' | 'SKILL_DOWN'
  ): boolean {
    const profile = FIGHTER_ROSTER[f.fighterId];
    const idx = action === 'SKILL_FWD' ? 0 : action === 'SKILL_UP' ? 1 : 2;
    const spec = profile.skills[idx];
    const hasteLv = this.getUpgradeLevel(f, 'spell_haste');
    const mpCost =
      f.awakenTimer > 0
        ? 0
        : Math.max(6, Math.round(spec.mpCost * Math.max(0.35, 1 - hasteLv * 0.16)));

    if (f.mp < mpCost) {
      if (f.slot === 0 && !this.isDemoMode) {
        this.spawnCallout('灵力不足', f.x, f.z - f.y - 95, '#94A3B8', 0.85);
      }
      return false;
    }

    f.mp -= mpCost;
    f.bufferedAction = null;
    f.comboStep = 0;
    f.vz = 0;

    // Auto-Lock onto nearest living enemy for effortless Xianxia targeting!
    const target = this.findAutoLockTarget(f);
    if (target) {
      f.lockedTargetUid = target.uid;
      f.facing = target.x >= f.x ? 1 : -1;
    }

    const floorY = this.getFloorHeightAt(f.x, f.z, f.y + 4, f.vy);
    const isAirborne = f.y - floorY > 18;

    if (action === 'SKILL_FWD') {
      // U / 1: Effortless 3D Auto-Homing Immortal Spell!
      this.enterAttackState(f, 'SKILL_FWD', f.fighterId === 'titan' ? 0.42 : 0.34);
      if (f.fighterId === 'titan') {
        f.vx = f.facing * 520;
        f.superArmorTimer = 0.42;
      } else {
        f.vx = f.facing * (isAirborne ? 110 : 80);
      }
      if (isAirborne) {
        f.vy = Math.max(f.vy, 160);
        f.airHangTimer = 0.28;
      }
    } else if (action === 'SKILL_UP') {
      // I / 2 / Q: 缩地成寸 (Shukuchi Instant Teleport right to locked enemy — ground OR sky!)
      this.enterAttackState(f, 'SKILL_UP', 0.42);
      if (target) {
        const startX = f.x;
        const startZ = f.z;
        const startY = f.y;
        const behindX = Math.max(
          ARENA_MIN_X + 26,
          Math.min(ARENA_MAX_X - 26, target.x - target.facing * 68)
        );
        // Leave golden-jade teleport trail along the blink vector
        for (let k = 0; k < 3; k++) {
          const tFrac = k / 3;
          f.afterimages.push({
            x: startX + (behindX - startX) * tFrac,
            z: startZ + (target.z - startZ) * tFrac,
            y: startY + (target.y - startY) * tFrac,
            facing: f.facing,
            state: 'SKILL_UP',
            alpha: 0.72 - k * 0.14,
            color: '#FDE047',
          });
        }
        this.spawnRingBurst(startX, startZ, startY + 42, '#FDE047', 68);
        f.x = behindX;
        f.z = target.z;
        f.y = Math.min(WORLD_MAX_Y - 40, target.y);
        f.facing = target.x >= f.x ? 1 : -1;
        f.invulnTimer = Math.max(f.invulnTimer, 0.34);
        f.airHangTimer = 0.36;
        f.airHoverEnergy = Math.min(f.maxAirHoverEnergy, f.airHoverEnergy + 0.65);
        this.spawnRingBurst(f.x, f.z, f.y + 42, profile.palette.aura, 82);
        this.spawnSparkBurst(f.x, f.z, f.y + 42, '#FEF08A', 18);
        this.recordFx({ k: 'teleport', x: f.x, z: f.z, y: f.y + 42, c: '#FDE047' });
      }
      f.vy = f.fighterId === 'titan' ? 420 : 540;
      f.vx = f.facing * (f.fighterId === 'zephyr' ? 210 : 130);
      f.superArmorTimer = 0.3;
      f.squashX = 0.8;
      f.squashY = 1.26;
    } else {
      // O / 3: Auto-Locked Sky Ultimate (Zero aiming needed!)
      this.enterAttackState(f, 'SKILL_DOWN', 0.44);
      if (f.fighterId === 'zephyr' && target) {
        // Blink across locked target!
        this.spawnRingBurst(f.x, f.z, f.y + 42, '#34D399', 64);
        f.x = Math.max(
          ARENA_MIN_X + 26,
          Math.min(ARENA_MAX_X - 26, target.x - f.facing * 52)
        );
        f.z = target.z;
        f.y = Math.min(WORLD_MAX_Y - 40, target.y);
        f.vx = f.facing * 560;
        f.invulnTimer = 0.32;
        f.airHangTimer = 0.32;
      } else {
        f.vx = 0;
        f.superArmorTimer = 0.32;
        if (isAirborne) {
          f.vy = Math.max(f.vy, 165);
          f.airHangTimer = 0.32;
        }
      }
    }

    const elem = this.getElementForFighter(f.fighterId);
    const wSpec = f.weapon ? WEAPON_SPECS[f.weapon.type] : null;
    const spellTitle =
      action === 'SKILL_FWD' && wSpec?.uSkillName
        ? `法宝 · ${wSpec.uSkillName}`
        : action === 'SKILL_DOWN' && wSpec?.oSkillName
          ? `法宝 · ${wSpec.oSkillName}`
          : action === 'SKILL_UP' && target
            ? `缩地 · ${spec.name}`
            : spec.name;

    // Trigger crisp time-freeze hitstop, directional camera shake, full-screen Bagua/cut-in & lush Xianxia particles!
    if (action === 'SKILL_DOWN') {
      this.triggerSpellCinematic(f, spellTitle, wSpec ? 'gold' : elem, 1.18, 0.115, 16);
    } else if (action === 'SKILL_UP') {
      this.triggerSpellCinematic(f, spellTitle, target ? 'gold' : elem, 0.92, 0.075, 12);
    } else {
      this.triggerSpellCinematic(f, spellTitle, wSpec ? 'gold' : elem, 0.72, 0.055, 9);
    }

    this.spawnRingBurst(f.x, f.z, f.y + 38, wSpec ? wSpec.color : profile.palette.aura, 64);
    this.spawnCallout(
      spellTitle,
      f.x,
      f.z - f.y - 96,
      wSpec ? wSpec.accent : profile.palette.accent,
      action === 'SKILL_DOWN' ? 1.18 : 0.98
    );
    this.recordFx({
      k: 'skill',
      x: f.x,
      z: f.z,
      y: f.y + 40,
      c: wSpec ? wSpec.color : profile.palette.aura,
      txt: spellTitle,
    });
    if (!this.isDemoMode) {
      soundEngine.playSkill(f.fighterId);
    }
    return true;
  }

  private processAttackActiveFrames(f: FighterEntity, dt: number): void {
    const profile = FIGHTER_ROSTER[f.fighterId];
    const progress = f.stateTimer / Math.max(0.001, f.stateDuration);

    // Spawn cool motion afterimages during skills & heavy strikes
    if (
      (f.state.startsWith('SKILL') || f.state === 'RUN_ATTACK') &&
      this.frameCount % 2 === 0
    ) {
      f.afterimages.push({
        x: f.x,
        z: f.z,
        y: f.y,
        facing: f.facing,
        state: f.state,
        alpha: 0.5,
        color: profile.palette.aura,
      });
    }

    // Decelerate horizontal momentum gently during strikes
    if (f.state !== 'SKILL_FWD' && f.state !== 'SKILL_DOWN') {
      f.vx *= Math.pow(0.015, dt);
    }

    // Trigger hitbox or projectile at impact peak (around 30%-42% of animation)
    const triggerPoint =
      f.state === 'ATTACK_4' || f.state === 'SKILL_DOWN' ? 0.38 : 0.30;
    if (f.hitRegistered || progress < triggerPoint) return;

    f.hitRegistered = true;

    // Handle projectile-spawning Xianxia Immortal Spells!
    const swordMightMult = 1 + this.getUpgradeLevel(f, 'sword_might') * 0.18;
    const floorNow = this.getFloorHeightAt(f.x, f.z, f.y + 4, f.vy);
    const skyMult =
      f.y - floorNow > 22 ? 1 + this.getUpgradeLevel(f, 'sky_mastery') * 0.25 : 1.0;
    const atkBuffMultProj = f.activeBuff?.type === 'atk' ? 1.3 : 1.0;

    if (f.state === 'SKILL_FWD') {
      f.spellCastCounter++;
      const extraSwords = this.getUpgradeLevel(f, 'multi_sword');
      const isEnemyDanmaku = f.team === 1 && this.waveEvent?.type === 'danmaku_raid';
      const target = this.findAutoLockTarget(f);
      const wType = f.weapon?.type ?? null;
      const baseDmgScale = profile.attackPower * swordMightMult * skyMult * atkBuffMultProj * (f.awakenTimer > 0 ? 1.35 : 1.0);

      if (wType === 'broadsword') {
        // 青冥灵剑 · 万剑连珠 (5+ rapid homing emerald flying swords!)
        const count = 5 + extraSwords + (f.awakenTimer > 0 ? 2 : 0);
        for (let sIdx = 0; sIdx < count; sIdx++) {
          const spread = (sIdx - (count - 1) * 0.5) * 90;
          const spd = 820;
          let initVx = f.facing * spd;
          let initVz = 0;
          let initVy = spread;
          if (target) {
            const dx = target.x - (f.x + f.facing * 44);
            const dz = target.z - f.z;
            const dy = target.y + 44 - (f.y + 46);
            const dist = Math.max(1, Math.hypot(dx, dz, dy));
            initVx = (dx / dist) * spd;
            initVz = (dz / dist) * spd * 0.7;
            initVy = (dy / dist) * spd + spread * 0.6;
          }
          this.projectiles.push({
            id: nextId('pr'),
            kind: 'wind_slash',
            ownerUid: f.uid,
            ownerTeam: f.team,
            x: f.x + f.facing * 46,
            z: f.z,
            y: f.y + 46 + (sIdx % 2 === 0 ? 10 : -10),
            vx: initVx,
            vz: initVz,
            vy: initVy,
            radius: 38,
            damage: Math.round(36 * baseDmgScale),
            knockbackX: 280,
            knockbackY: 220,
            hitOtg: true,
            color: '#10B981',
            accent: '#A7F3D0',
            life: 1.6,
            maxLife: 1.6,
            pierce: true,
            homing: true,
            structureDmgMult: 1.35,
            hitUids: [],
          });
        }
        this.consumeWeaponDurability(f, 2);
      } else if (wType === 'bat') {
        // 降魔金刚杵 · 雷霆震岳波 (Piercing golden thunder lance + twin crackling thunder orbs!)
        const beamSpd = 1080;
        let bvx = f.facing * beamSpd;
        let bvz = 0;
        let bvy = 0;
        if (target) {
          const dx = target.x - f.x;
          const dz = target.z - f.z;
          const dy = target.y + 44 - (f.y + 48);
          const dist = Math.max(1, Math.hypot(dx, dz, dy));
          bvx = (dx / dist) * beamSpd;
          bvz = (dz / dist) * beamSpd * 0.55;
          bvy = (dy / dist) * beamSpd;
        }
        this.projectiles.push({
          id: nextId('pr'),
          kind: 'celestial_beam',
          ownerUid: f.uid,
          ownerTeam: f.team,
          x: f.x + f.facing * 52,
          z: f.z,
          y: f.y + 48,
          vx: bvx,
          vz: bvz,
          vy: bvy,
          radius: 48,
          damage: Math.round(78 * baseDmgScale),
          knockbackX: 460,
          knockbackY: 340,
          hitOtg: true,
          color: '#F59E0B',
          accent: '#FEF9C3',
          life: 1.35,
          maxLife: 1.35,
          pierce: true,
          homing: false,
          structureDmgMult: 2.35,
          hitUids: [],
        });
        for (const off of [-115, 115]) {
          this.projectiles.push({
            id: nextId('pr'),
            kind: 'thunder_orb',
            ownerUid: f.uid,
            ownerTeam: f.team,
            x: f.x + f.facing * 44,
            z: f.z,
            y: f.y + 48,
            vx: bvx * 0.72,
            vz: bvz * 0.72,
            vy: bvy * 0.72 + off,
            radius: 34,
            damage: Math.round(42 * baseDmgScale),
            knockbackX: 340,
            knockbackY: 260,
            hitOtg: true,
            color: '#FACC15',
            accent: '#FFFFFF',
            life: 1.5,
            maxLife: 1.5,
            pierce: false,
            homing: true,
            structureDmgMult: 1.85,
            hitUids: [],
          });
        }
        this.consumeWeaponDurability(f, 2);
      } else if (wType === 'boomerang') {
        // 八卦乾坤圈 · 双环破空阵 (Twin giant spinning returning chakrams!)
        const count = 2 + Math.min(2, extraSwords);
        for (let sIdx = 0; sIdx < count; sIdx++) {
          const spread = (sIdx - (count - 1) * 0.5) * 145;
          const spd = 820;
          let vx = f.facing * spd;
          let vz = 0;
          let vy = spread;
          if (target) {
            const dx = target.x - f.x;
            const dz = target.z - f.z;
            const dy = target.y + 44 - (f.y + 48);
            const dist = Math.max(1, Math.hypot(dx, dz, dy));
            vx = (dx / dist) * spd;
            vz = (dz / dist) * spd * 0.7;
            vy = (dy / dist) * spd + spread * 0.6;
          }
          this.projectiles.push({
            id: nextId('pr'),
            kind: 'chakram',
            ownerUid: f.uid,
            ownerTeam: f.team,
            x: f.x + f.facing * 46,
            z: f.z,
            y: f.y + 48,
            vx,
            vz,
            vy,
            radius: 46,
            damage: Math.round(52 * baseDmgScale),
            knockbackX: 340,
            knockbackY: 250,
            hitOtg: true,
            color: '#06B6D4',
            accent: '#FDE047',
            life: 2.0,
            maxLife: 2.0,
            pierce: true,
            homing: false,
            returning: false,
            returnTimer: 0.52,
            structureDmgMult: 1.75,
            hitUids: [],
          });
        }
        this.consumeWeaponDurability(f, 2);
      } else if (wType === 'crate') {
        // 太古镇魔鼎 · 镇魔巨鼎压 (Colossal molten explosive cauldron meteor!)
        const spd = 720;
        let vx = f.facing * spd;
        let vz = 0;
        let vy = 190;
        if (target) {
          const dx = target.x - f.x;
          const dz = target.z - f.z;
          const dy = target.y + 44 - (f.y + 58);
          const dist = Math.max(1, Math.hypot(dx, dz, dy));
          vx = (dx / dist) * spd;
          vz = (dz / dist) * spd * 0.65;
          vy = (dy / dist) * spd + 160;
        }
        this.projectiles.push({
          id: nextId('pr'),
          kind: 'cauldron_bomb',
          ownerUid: f.uid,
          ownerTeam: f.team,
          x: f.x + f.facing * 48,
          z: f.z,
          y: f.y + 58,
          vx,
          vz,
          vy,
          radius: 52,
          damage: Math.round(88 * baseDmgScale),
          knockbackX: 520,
          knockbackY: 440,
          hitOtg: true,
          color: '#EA580C',
          accent: '#FEF08A',
          life: 1.9,
          maxLife: 1.9,
          pierce: false,
          homing: false,
          structureDmgMult: 3.4,
          hitUids: [],
        });
        this.consumeWeaponDurability(f, 2);
      } else {
        const kind =
          f.fighterId === 'blaze' || f.fighterId === 'titan'
            ? 'fireball'
            : f.fighterId === 'frost'
              ? 'ice_shard'
              : 'wind_slash';
        const totalShots = Math.max(
          isEnemyDanmaku ? 3 : 1,
          (f.fighterId === 'frost' ? 2 : 1) + extraSwords + (f.awakenTimer > 0 ? 1 : 0)
        );
        const speed = kind === 'ice_shard' ? 740 : kind === 'wind_slash' ? 680 : 640;

        for (let sIdx = 0; sIdx < totalShots; sIdx++) {
          const spreadOffset = (sIdx - (totalShots - 1) * 0.5) * (isEnemyDanmaku ? 145 : 105);
          let initVx = f.facing * speed;
          let initVz = 0;
          let initVy = spreadOffset;
          if (target) {
            const dx = target.x - (f.x + f.facing * 42);
            const dz = target.z - f.z;
            const dy = target.y + 44 - (f.y + 46);
            const dist = Math.max(1, Math.hypot(dx, dz, dy));
            initVx = (dx / dist) * speed;
            initVz = (dz / dist) * speed * 0.7;
            initVy = (dy / dist) * speed + spreadOffset * 0.55;
          }
          this.projectiles.push({
            id: nextId('pr'),
            kind,
            ownerUid: f.uid,
            ownerTeam: f.team,
            x: f.x + f.facing * 46,
            z: f.z,
            y: f.y + 46,
            vx: initVx,
            vz: initVz,
            vy: initVy,
            radius: kind === 'wind_slash' ? 46 : 32,
            damage: Math.round(48 * baseDmgScale),
            knockbackX: 300,
            knockbackY: 230,
            hitOtg: true,
            color: f.awakenTimer > 0 ? '#FDE047' : profile.palette.primary,
            accent: f.awakenTimer > 0 ? '#FFFFFF' : profile.palette.accent,
            life: 1.75,
            maxLife: 1.75,
            pierce: kind === 'wind_slash',
            homing: !isEnemyDanmaku,
            structureDmgMult: 1.3,
            hitUids: [],
          });
        }
      }

      // 神通 · 诛仙神光炮 (Every 2nd cast or every cast during 法相真身 fires a giant piercing laser lance!)
      const beamLv = this.getUpgradeLevel(f, 'celestial_beam');
      if ((beamLv >= 1 && f.spellCastCounter % 2 === 0) || f.awakenTimer > 0) {
        const beamSpeed = 1140;
        let bvx = f.facing * beamSpeed;
        let bvz = 0;
        let bvy = 0;
        if (target) {
          const dx = target.x - f.x;
          const dz = target.z - f.z;
          const dy = target.y + 44 - (f.y + 48);
          const dist = Math.max(1, Math.hypot(dx, dz, dy));
          bvx = (dx / dist) * beamSpeed;
          bvz = (dz / dist) * beamSpeed * 0.55;
          bvy = (dy / dist) * beamSpeed;
        }
        this.projectiles.push({
          id: nextId('pr'),
          kind: 'celestial_beam',
          ownerUid: f.uid,
          ownerTeam: f.team,
          x: f.x + f.facing * 56,
          z: f.z,
          y: f.y + 48,
          vx: bvx,
          vz: bvz,
          vy: bvy,
          radius: 52,
          damage: Math.round((84 + Math.max(1, beamLv) * 34) * swordMightMult * skyMult * atkBuffMultProj),
          knockbackX: 460,
          knockbackY: 340,
          hitOtg: true,
          color: '#F59E0B',
          accent: '#FEF9C3',
          life: 1.35,
          maxLife: 1.35,
          pierce: true,
          homing: false,
          structureDmgMult: 2.4,
          hitUids: [],
        });
        this.addCameraShake(11);
      }

      // 神通 · 太虚剑影分身 (Astral Mirror Clone echoes homing golden spirit bolts!)
      const cloneLv = this.getUpgradeLevel(f, 'astral_clone');
      if (cloneLv >= 1) {
        const cloneX = f.x - f.facing * 56;
        const cloneY = f.y + 74;
        for (let c = 0; c < cloneLv; c++) {
          const spd = 760;
          let cvx = f.facing * spd;
          let cvz = 0;
          let cvy = (c - (cloneLv - 1) * 0.5) * 90;
          if (target) {
            const dx = target.x - cloneX;
            const dz = target.z - f.z;
            const dy = target.y + 44 - cloneY;
            const dist = Math.max(1, Math.hypot(dx, dz, dy));
            cvx = (dx / dist) * spd;
            cvz = (dz / dist) * spd * 0.7;
            cvy = (dy / dist) * spd + (c - (cloneLv - 1) * 0.5) * 80;
          }
          this.projectiles.push({
            id: nextId('pr'),
            kind: 'ice_shard',
            ownerUid: f.uid,
            ownerTeam: f.team,
            x: cloneX,
            z: f.z,
            y: cloneY,
            vx: cvx,
            vz: cvz,
            vy: cvy,
            radius: 28,
            damage: Math.round(34 * swordMightMult * skyMult * atkBuffMultProj),
            knockbackX: 220,
            knockbackY: 180,
            hitOtg: true,
            color: '#22D3EE',
            accent: '#FEF08A',
            life: 1.5,
            maxLife: 1.5,
            pierce: false,
            homing: true,
            structureDmgMult: 1.0,
            hitUids: [],
          });
        }
        this.spawnSparkBurst(cloneX, f.z, cloneY, '#22D3EE', 10);
      }

      this.spawnXianxiaSpellBurst(
        f.x + f.facing * 52,
        f.z,
        f.y + 46,
        f.awakenTimer > 0 ? 'gold' : this.getElementForFighter(f.fighterId),
        f.awakenTimer > 0 ? '#FDE047' : profile.palette.primary,
        f.awakenTimer > 0 ? '#FFFFFF' : profile.palette.accent,
        24
      );
      this.addCameraShake(7);
      if (f.fighterId !== 'titan') return;
    }

    if (f.state === 'SKILL_DOWN') {
      // 神通 · 乾坤星漩 (Spawns a gravitational black hole pulling enemies & enemy projectiles before detonating!)
      const bhLv = this.getUpgradeLevel(f, 'black_hole');
      if (bhLv >= 1) {
        const lockT = this.findAutoLockTarget(f);
        const vx = lockT ? lockT.x : Math.max(ARENA_MIN_X + 60, Math.min(ARENA_MAX_X - 60, f.x + f.facing * 200));
        const vz = lockT ? lockT.z : f.z;
        const vy = lockT ? lockT.y + 56 : f.y + 60;
        this.vortexes.push({
          id: nextId('vx'),
          ownerUid: f.uid,
          ownerTeam: f.team,
          x: vx,
          z: vz,
          y: vy,
          radius: 230 + bhLv * 38,
          damage: Math.round((110 + bhLv * 45) * swordMightMult * skyMult * atkBuffMultProj),
          life: 1.6,
          maxLife: 1.6,
          color: '#A855F7',
        });
        this.spawnRingBurst(vx, vz, vy, '#A855F7', 135);
        this.spawnCallout('乾坤星漩 · 聚灵引爆!', vx, vz - vy - 72, '#C084FC', 1.15);
      }

      // Auto-Locked Sky Ultimates — lock directly onto living enemies (up to 3 targets)!
      const targets = this.fighters
        .filter((e) => e.team !== f.team && e.state !== 'KO')
        .sort(
          (a, b) =>
            Math.hypot(a.x - f.x, a.y - f.y) - Math.hypot(b.x - f.x, b.y - f.y)
        )
        .slice(0, 3);

      const wType = f.weapon?.type ?? null;
      const ultDmgScale = profile.attackPower * swordMightMult * skyMult * atkBuffMultProj * (f.awakenTimer > 0 ? 1.3 : 1.0);

      // Weapon-Transformed O Ultimates!
      if (wType === 'broadsword') {
        // 青冥灵剑 · 青冥剑雨阵 (6 sky-falling piercing emerald sword blades!)
        const anchor = targets[0];
        const centerX = anchor ? anchor.x : Math.max(ARENA_MIN_X + 80, Math.min(ARENA_MAX_X - 80, f.x + f.facing * 240));
        const centerZ = anchor ? anchor.z : f.z;
        const baseY = anchor ? anchor.y : f.y;
        for (let k = 0; k < 6; k++) {
          const sx = Math.max(ARENA_MIN_X + 40, Math.min(ARENA_MAX_X - 40, centerX + (k - 2.5) * 76));
          this.projectiles.push({
            id: nextId('pr'),
            kind: 'wind_slash',
            ownerUid: f.uid,
            ownerTeam: f.team,
            x: sx,
            z: centerZ,
            y: Math.min(WORLD_MAX_Y - 20, baseY + 420 + (k % 2) * 85),
            vx: f.facing * 60,
            vz: 0,
            vy: -940,
            radius: 44,
            damage: Math.round(46 * ultDmgScale),
            knockbackX: 240,
            knockbackY: 280,
            hitOtg: true,
            color: '#10B981',
            accent: '#A7F3D0',
            life: 1.4,
            maxLife: 1.4,
            pierce: true,
            homing: false,
            structureDmgMult: 1.8,
            hitUids: [],
          });
        }
        this.spawnXianxiaSpellBurst(centerX, centerZ, baseY + 120, 'wind', '#10B981', '#A7F3D0', 32);
        this.addCameraShake(13);
        this.consumeWeaponDurability(f, 2);
        return;
      }

      if (wType === 'bat') {
        // 降魔金刚杵 · 五雷轰顶 (3 heavy sky thunder strikes + building shockwave!)
        const dropPoints =
          targets.length > 0
            ? targets.map((t) => ({ x: t.x, z: t.z, y: t.y }))
            : [
                { x: Math.max(ARENA_MIN_X + 60, Math.min(ARENA_MAX_X - 60, f.x + f.facing * 180)), z: f.z, y: f.y },
                { x: Math.max(ARENA_MIN_X + 60, Math.min(ARENA_MAX_X - 60, f.x + f.facing * 320)), z: f.z, y: f.y },
              ];
        for (const pt of dropPoints) {
          this.summonSkyThunder(f, pt.x, pt.z, pt.y, Math.round(74 * ultDmgScale));
        }
        this.consumeWeaponDurability(f, 2);
        return;
      }

      if (wType === 'boomerang') {
        // 八卦乾坤圈 · 八卦封魔环 (Bagua sealing vortex + 2 orbiting returning chakrams!)
        const anchor = targets[0];
        const vx = anchor ? anchor.x : Math.max(ARENA_MIN_X + 80, Math.min(ARENA_MAX_X - 80, f.x + f.facing * 210));
        const vz = anchor ? anchor.z : f.z;
        const vy = anchor ? anchor.y + 52 : f.y + 56;
        this.vortexes.push({
          id: nextId('vx'),
          ownerUid: f.uid,
          ownerTeam: f.team,
          x: vx,
          z: vz,
          y: vy,
          radius: 245,
          damage: Math.round(125 * ultDmgScale),
          life: 1.45,
          maxLife: 1.45,
          color: '#06B6D4',
        });
        for (const dir of [-1, 1]) {
          this.projectiles.push({
            id: nextId('pr'),
            kind: 'chakram',
            ownerUid: f.uid,
            ownerTeam: f.team,
            x: f.x + f.facing * 40,
            z: f.z,
            y: f.y + 50,
            vx: f.facing * 720,
            vz: dir * 130,
            vy: dir * 140,
            radius: 44,
            damage: Math.round(48 * ultDmgScale),
            knockbackX: 300,
            knockbackY: 260,
            hitOtg: true,
            color: '#06B6D4',
            accent: '#FDE047',
            life: 1.9,
            maxLife: 1.9,
            pierce: true,
            homing: false,
            returning: false,
            returnTimer: 0.52,
            structureDmgMult: 1.7,
            hitUids: [],
          });
        }
        this.spawnRingBurst(vx, vz, vy, '#06B6D4', 150);
        this.addCameraShake(13);
        this.consumeWeaponDurability(f, 2);
        return;
      }

      if (wType === 'crate') {
        // 太古镇魔鼎 · 三鼎镇天轰 (3 blazing meteor cauldrons crashing from the sky!)
        const baseTargets = targets.length > 0 ? targets : [null];
        for (let m = 0; m < 3; m++) {
          const t = baseTargets[m % baseTargets.length];
          const tx = t ? t.x + (m - 1) * 90 : Math.max(ARENA_MIN_X + 80, Math.min(ARENA_MAX_X - 80, f.x + f.facing * (180 + m * 120)));
          const tz = t ? t.z : f.z;
          const ty = t ? t.y : f.y;
          const startX = tx - f.facing * 210;
          const startY = Math.min(WORLD_MAX_Y - 25, ty + 480 + m * 70);
          const dx = tx - startX;
          const dy = ty + 20 - startY;
          const dist = Math.max(1, Math.hypot(dx, dy));
          this.projectiles.push({
            id: nextId('pr'),
            kind: 'meteor',
            ownerUid: f.uid,
            ownerTeam: f.team,
            x: startX,
            z: tz,
            y: startY,
            vx: (dx / dist) * 860,
            vz: 0,
            vy: (dy / dist) * 860,
            radius: 48,
            damage: Math.round(78 * ultDmgScale),
            knockbackX: 440,
            knockbackY: 420,
            hitOtg: true,
            color: '#EA580C',
            accent: '#FEF08A',
            life: 2.2,
            maxLife: 2.2,
            pierce: false,
            homing: false,
            structureDmgMult: 3.2,
            hitUids: [],
          });
        }
        this.addCameraShake(15);
        this.consumeWeaponDurability(f, 2);
        return;
      }

      if (f.fighterId === 'frost') {
        const dropPoints =
          targets.length > 0
            ? targets.map((t) => ({ x: t.x, z: t.z, y: t.y }))
            : [{ x: Math.max(ARENA_MIN_X + 30, Math.min(ARENA_MAX_X - 30, f.x + f.facing * 120)), z: f.z, y: f.y }];
        for (const pt of dropPoints) {
          this.projectiles.push({
            id: nextId('pr'),
            kind: 'ice_pillar',
            ownerUid: f.uid,
            ownerTeam: f.team,
            x: pt.x,
            z: pt.z,
            y: pt.y,
            vx: 0,
            vz: 0,
            vy: 0,
            radius: 78,
            damage: Math.round(58 * swordMightMult * skyMult * atkBuffMultProj),
            knockbackX: 110,
            knockbackY: 560,
            hitOtg: true,
            color: '#38BDF8',
            accent: '#E0F2FE',
            life: 0.48,
            maxLife: 0.48,
            pierce: true,
            structureDmgMult: 1.6,
            hitUids: [],
          });
          this.damageStructuresInRadius(pt.x, pt.z, pt.y + 30, 96, 62, 1.4);
          this.spawnXianxiaSpellBurst(pt.x, pt.z, pt.y + 30, 'ice', '#38BDF8', '#E0F2FE', 28);
        }
        this.addCameraShake(13);
        return;
      }

      if (f.fighterId === 'titan') {
        const dropPoints =
          targets.length > 0
            ? targets.map((t) => ({ x: t.x, z: t.z, y: t.y }))
            : [{ x: Math.max(ARENA_MIN_X + 40, Math.min(ARENA_MAX_X - 40, f.x + f.facing * 145)), z: f.z, y: f.y }];
        for (const pt of dropPoints) {
          this.summonSkyThunder(
            f,
            pt.x,
            pt.z,
            pt.y,
            Math.round(64 * swordMightMult * skyMult * atkBuffMultProj)
          );
        }
      } else if (f.fighterId === 'blaze') {
        for (const t of targets) {
          this.summonSkyThunder(
            f,
            t.x,
            t.z,
            t.y,
            Math.round(52 * swordMightMult * skyMult * atkBuffMultProj)
          );
          this.spawnXianxiaSpellBurst(t.x, t.z, t.y + 34, 'fire', '#EF4444', '#FDE047', 30);
        }
      } else if (f.fighterId === 'zephyr') {
        for (let k = -1; k <= 1; k++) {
          this.projectiles.push({
            id: nextId('pr'),
            kind: 'wind_slash',
            ownerUid: f.uid,
            ownerTeam: f.team,
            x: f.x + f.facing * 40,
            z: f.z,
            y: f.y + 44 + k * 24,
            vx: f.facing * 720,
            vz: k * 60,
            vy: k * 140,
            radius: 44,
            damage: Math.round(42 * swordMightMult * skyMult * atkBuffMultProj),
            knockbackX: 280,
            knockbackY: 240,
            hitOtg: true,
            color: '#10B981',
            accent: '#A7F3D0',
            life: 1.4,
            maxLife: 1.4,
            pierce: true,
            homing: true,
            structureDmgMult: 1.4,
            hitUids: [],
          });
        }
        this.spawnXianxiaSpellBurst(f.x + f.facing * 42, f.z, f.y + 44, 'wind', '#10B981', '#A7F3D0', 28);
        this.addCameraShake(11);
      }
    }

    // Melee & Area Hitbox Computation
    const weaponSpec = f.weapon ? WEAPON_SPECS[f.weapon.type] : null;
    const zephyrDmgBoost = f.fighterId === 'zephyr' && weaponSpec ? 1.15 : 1.0;

    let reach = 84 + (weaponSpec ? weaponSpec.reachBonus : 0);
    let zRange = 38;
    let damage = 24;
    let kbX = 140;
    let kbY = 0;
    let guardDmg = 18;
    let hitstop = 0.036;
    let isHeavy = false;
    let hitOtg = false;
    let isAoE = false;

    switch (f.state) {
      case 'ATTACK_1':
        damage = weaponSpec ? weaponSpec.damage * 0.72 : 22;
        kbX = 110;
        hitstop = 0.032;
        break;
      case 'ATTACK_2':
        damage = weaponSpec ? weaponSpec.damage * 0.85 : 26;
        kbX = 135;
        hitstop = 0.036;
        break;
      case 'ATTACK_3':
        damage = weaponSpec ? weaponSpec.damage * 1.0 : 32;
        kbX = 190;
        kbY = 230;
        hitstop = 0.046;
        break;
      case 'ATTACK_4':
        damage = weaponSpec ? weaponSpec.damage * 1.25 : 44;
        kbX = weaponSpec ? weaponSpec.knockbackX : 460;
        kbY = weaponSpec ? weaponSpec.knockbackY : 340;
        guardDmg = 34;
        hitstop = 0.068;
        isHeavy = true;
        break;
      case 'RUN_ATTACK':
        damage = weaponSpec ? weaponSpec.damage * 1.15 : 38;
        kbX = weaponSpec ? weaponSpec.knockbackX * 1.15 : 490;
        kbY = 300;
        guardDmg = 32;
        hitstop = 0.065;
        isHeavy = true;
        reach += 22;
        break;
      case 'JUMP_ATTACK':
        damage = weaponSpec ? weaponSpec.damage * 0.95 : 34;
        kbX = 280;
        kbY = 220;
        hitstop = 0.052;
        break;
      case 'OTG_ATTACK':
        damage = weaponSpec ? weaponSpec.damage * 0.9 : 34;
        kbX = 150;
        kbY = 320;
        hitOtg = true;
        hitstop = 0.056;
        isHeavy = true;
        reach += 10;
        break;
      case 'SKILL_FWD': // Titan armored charge
        damage = 62;
        kbX = 640;
        kbY = 320;
        guardDmg = 55;
        hitstop = 0.075;
        isHeavy = true;
        reach = 108;
        break;
      case 'SKILL_UP':
        damage = 50;
        kbX = 150;
        kbY = 580;
        guardDmg = f.fighterId === 'titan' ? 65 : 34;
        hitstop = 0.064;
        isHeavy = true;
        isAoE = f.fighterId === 'frost';
        reach = isAoE ? 115 : 96;
        zRange = isAoE ? 62 : 44;
        break;
      case 'SKILL_DOWN':
        damage = f.fighterId === 'titan' ? 68 : 56;
        kbX = f.fighterId === 'zephyr' ? 460 : 280;
        kbY = f.fighterId === 'titan' ? 480 : 390;
        guardDmg = 48;
        hitstop = 0.074;
        isHeavy = true;
        hitOtg = true;
        isAoE = f.fighterId === 'blaze' || f.fighterId === 'titan';
        reach = isAoE ? 132 : 120;
        zRange = isAoE ? 72 : 48;
        break;
    }

    const atkBuffMult = f.activeBuff?.type === 'atk' ? 1.3 : 1.0;
    damage = Math.round(
      damage *
        profile.attackPower *
        zephyrDmgBoost *
        atkBuffMult *
        swordMightMult *
        skyMult *
        (f.isBoss ? 1.15 : 1.0)
    );

    // Spawn dramatic visual slash arc
    this.slashArcs.push({
      x: f.x + f.facing * (isAoE ? 0 : 28),
      z: f.z,
      y: f.y + (f.state === 'OTG_ATTACK' ? 14 : 46),
      facing: f.facing,
      radius: reach * 0.85,
      startAngle: f.state === 'SKILL_UP' ? -1.4 : -0.9,
      endAngle: f.state === 'SKILL_UP' ? 1.0 : 1.25,
      color: weaponSpec ? weaponSpec.accent : profile.palette.aura,
      life: 0.16,
      maxLife: 0.16,
      thickness: isHeavy ? 14 : 8,
    });

    if (isAoE) {
      this.spawnRingBurst(f.x, f.z, f.y + 18, profile.palette.primary, reach);
      this.addCameraShake(9);
    }

    // Check against all enemies
    let connected = false;
    for (const target of this.fighters) {
      if (target.team === f.team || target.state === 'KO') continue;
      if (target.invulnTimer > 0) continue;

      const dx = target.x - f.x;
      const inFront = isAoE ? Math.abs(dx) <= reach : dx * f.facing >= -24 && Math.abs(dx) <= reach;
      const inZ = Math.abs(target.z - f.z) <= zRange;
      const inY = Math.abs(target.y - f.y) <= (hitOtg ? 95 : 88);

      if (!inFront || !inZ || !inY) continue;

      // Grounded OTG check (strictly max 1 OTG ground-pursuit hit per knockdown cycle!)
      if (target.state === 'KNOCKDOWN') {
        if (!hitOtg || !target.otgVulnerable || target.otgCount >= 1) continue;
      }

      const applied = this.applyHit({
        attacker: f,
        target,
        damage,
        kbX: (isAoE ? (target.x >= f.x ? 1 : -1) : f.facing) * kbX,
        kbY,
        guardDmg,
        hitstop,
        isHeavy,
        weaponType: weaponSpec ? weaponSpec.type : null,
        isOtgHit: target.state === 'KNOCKDOWN',
      });
      if (applied) connected = true;
    }

    // Consume weapon durability on successful melee hit
    if (connected && f.weapon && weaponSpec && !weaponSpec.isConsumable) {
      f.weapon.durability--;
      if (f.weapon.durability <= 0) {
        this.spawnSparkBurst(f.x + f.facing * 40, f.z, f.y + 42, weaponSpec.color, 14);
        this.spawnCallout('武器碎裂', f.x, f.z - f.y - 88, '#CBD5E1', 0.85);
        f.weapon = null;
      }
    }
  }

  private applyHit(params: {
    attacker: FighterEntity | null;
    target: FighterEntity;
    damage: number;
    kbX: number;
    kbY: number;
    guardDmg: number;
    hitstop: number;
    isHeavy: boolean;
    weaponType: WeaponType | null;
    isOtgHit: boolean;
    forceDizzy?: boolean;
  }): boolean {
    const {
      attacker,
      target,
      damage,
      kbX,
      kbY,
      guardDmg,
      hitstop,
      isHeavy,
      weaponType,
      isOtgHit,
      forceDizzy,
    } = params;

    const hitX = target.x;
    const hitY = target.y + 42;
    // 1. 360° Smart Spirit Guard · Absorb Damage & Perfect Parry Rebound!
    if (target.state === 'DEFEND' && !isOtgHit) {
      const isPerfectParry = target.guardHoldTimer <= 0.30;
      const absorbed = Math.max(12, Math.round(damage * (isPerfectParry ? 1.35 : 1.0)));
      target.absorbEnergy = Math.min(target.maxAbsorbEnergy, target.absorbEnergy + absorbed);
      target.mp = Math.min(target.maxMp, target.mp + (isPerfectParry ? 18 : 12));
      if (target.awakenTimer <= 0) {
        target.awakenGauge = Math.min(100, target.awakenGauge + (isPerfectParry ? 12 : 6));
      }
      target.hitFlashTimer = 0.06;
      this.hitstopTimer = Math.max(this.hitstopTimer, isPerfectParry ? 0.065 : 0.035);
      this.spawnSparkBurst(hitX, target.z, hitY, '#FDE047', isPerfectParry ? 18 : 12);
      this.spawnRingBurst(hitX, target.z, hitY, isPerfectParry ? '#FDE047' : '#38BDF8', isPerfectParry ? 78 : 52);

      if (isPerfectParry) {
        // Instant Perfect Parry — 0 guard loss, staggers attacker & launches golden counter!
        this.addCameraShake(8);
        this.spawnCallout(
          `完美化劲 · 吸收 +${absorbed}`,
          hitX,
          target.z - hitY - 52,
          '#FDE047',
          1.22,
          '松L或按J反弹!'
        );
        if (attacker && attacker.state !== 'KO' && Math.abs(attacker.x - target.x) < 170) {
          attacker.state = 'HURT';
          attacker.stateTimer = 0;
          attacker.stateDuration = 0.48;
          attacker.vx = (attacker.x >= target.x ? 1 : -1) * 280;
        }
        this.recordFx({ k: 'reflect', x: hitX, z: target.z, y: hitY, txt: '化劲弹反!' });
        if (!this.isDemoMode) soundEngine.playGuardBreak();
        return true;
      }

      target.guard -= guardDmg * 0.55;
      target.vx = Math.sign(kbX || target.facing * -1) * Math.min(200, Math.abs(kbX) * 0.35);

      if (target.guard <= 0) {
        // GUARD BREAK!
        target.guard = 0;
        target.state = 'DIZZY';
        target.stateTimer = 0;
        target.stateDuration = 1.4;
        target.hp = Math.max(1, target.hp - Math.round(damage * 0.3));
        this.hitstopTimer = 0.08;
        this.addCameraShake(11);
        this.spawnRingBurst(hitX, target.z, hitY, '#F59E0B', 75);
        this.spawnCallout('破防!', hitX, target.z - hitY - 40, '#F59E0B', 1.35);
        this.recordFx({ k: 'break', x: hitX, z: target.z, y: hitY, txt: '破防!' });
        if (!this.isDemoMode) soundEngine.playGuardBreak();
      } else {
        // Zero chip damage while absorbing energy!
        this.spawnCallout(
          `吸能 +${absorbed}`,
          hitX,
          target.z - hitY - 42,
          '#38BDF8',
          0.95,
          '松L反弹!'
        );
        this.recordFx({ k: 'block', x: hitX, z: target.z, y: hitY });
        if (!this.isDemoMode) soundEngine.playBlock();
      }
      return true;
    }

    // 2. Clean Hit with Fighting-Game Combo Damage Scaling (伤害补正), Armor Buff & Golden Bell Reduction
    const targetWeight = FIGHTER_ROSTER[target.fighterId].weight;
    const armorDefMult = target.activeBuff?.type === 'armor' ? 0.75 : 1.0;
    const bellDefMult = Math.max(0.55, 1 - this.getUpgradeLevel(target, 'golden_bell') * 0.1);
    target.hurtComboHits++;
    const scaleSteps = Math.max(0, target.hurtComboHits - 2);
    const comboDamageScale = Math.max(0.45, 1 - scaleSteps * 0.12);
    const finalDmg = Math.max(5, Math.round(damage * comboDamageScale * armorDefMult * bellDefMult));
    target.hp = Math.max(0, target.hp - finalDmg);
    target.hitFlashTimer = isHeavy ? 0.13 : 0.08;
    target.lastHitBy = attacker ? attacker.uid : null;
    target.squashX = 1.24;
    target.squashY = 0.78;
    // Defender also gains a little comeback MP & Awaken energy when taking hits
    target.mp = Math.min(target.maxMp, target.mp + (isHeavy ? 6 : 3.5));
    if (target.awakenTimer <= 0) {
      target.awakenGauge = Math.min(100, target.awakenGauge + (isHeavy ? 6 : 3));
    }

    // Combo, MP & Awaken Gauge rewards for attacker
    if (attacker) {
      attacker.comboCount++;
      attacker.comboDamage += finalDmg;
      attacker.comboResetTimer = 1.9;
      if (attacker.comboCount >= 2) {
        attacker.comboFinishTimer = 0;
      }
      attacker.maxComboAchieved = Math.max(attacker.maxComboAchieved, attacker.comboCount);
      attacker.mp = Math.min(attacker.maxMp, attacker.mp + (isHeavy ? 10 : 6));
      if (attacker.awakenTimer <= 0) {
        attacker.awakenGauge = Math.min(100, attacker.awakenGauge + (isHeavy ? 9 : 5));
      }

      // Landing aerial hits sustains sky combat — restores hover energy + 1 air jump!
      const attFloor = this.getFloorHeightAt(attacker.x, attacker.z, attacker.y + 4);
      if (attacker.y - attFloor > 18) {
        attacker.airHoverEnergy = Math.min(attacker.maxAirHoverEnergy, attacker.airHoverEnergy + 0.45);
        attacker.airJumpsUsed = Math.max(0, attacker.airJumpsUsed - 1);
      }

      if (attacker.slot === 0) {
        this.stats.p1DamageDealt += finalDmg;
        this.stats.p1MaxCombo = Math.max(this.stats.p1MaxCombo, attacker.comboCount);
        if (isOtgHit) this.stats.p1OtgHits++;
        if (weaponType) this.stats.p1WeaponHits++;

        // Survival Cultivation: Life Steal (吸星灵诀)
        const stealLv = this.getUpgradeLevel(attacker, 'life_steal');
        if (stealLv > 0 && attacker.hp > 0 && attacker.hp < attacker.maxHp) {
          const heal = Math.max(2, Math.round(finalDmg * stealLv * 0.09));
          attacker.hp = Math.min(attacker.maxHp, attacker.hp + heal);
          attacker.displayHp = Math.max(attacker.displayHp, attacker.hp);
        }

        // Survival Cultivation: Nine-Heavens Thunder Call (九霄引雷诀) every 3rd hit!
        const thunderLv = this.getUpgradeLevel(attacker, 'thunder_call');
        if (thunderLv > 0 && attacker.comboCount % 3 === 0 && target.hp > 0) {
          this.summonSkyThunder(
            attacker,
            target.x,
            target.z,
            target.y,
            Math.round(28 + thunderLv * 14)
          );
        }
      } else if (attacker.slot === 1) {
        this.stats.p2DamageDealt += finalDmg;
        this.stats.p2MaxCombo = Math.max(this.stats.p2MaxCombo, attacker.comboCount);
      }
    }

    // Visual & Audio Juice
    const sparkColor =
      weaponType === 'broadsword'
        ? '#F8FAFC'
        : weaponType === 'bat'
          ? '#F59E0B'
          : isHeavy
            ? '#EF4444'
            : '#FDE68A';
    this.spawnSparkBurst(hitX, target.z, hitY, sparkColor, isHeavy ? 18 : 10);
    if (isHeavy) {
      this.spawnRingBurst(hitX, target.z, hitY, sparkColor, 54);
    }

    this.hitstopTimer = Math.max(this.hitstopTimer, hitstop);
    this.addCameraShake(isHeavy ? 10 : 4);

    if (isOtgHit) {
      target.otgCount++;
      this.spawnCallout('倒地追击!', hitX, target.z - hitY - 45, '#F59E0B', 1.25, `-${finalDmg}`);
      this.recordFx({ k: 'otg', x: hitX, z: target.z, y: hitY, txt: '倒地追击!' });
    } else {
      this.spawnCallout(`-${finalDmg}`, hitX + (Math.random() * 20 - 10), target.z - hitY - 25, isHeavy ? '#EF4444' : '#F8FAFC', isHeavy ? 1.15 : 0.92);
    }

    // Play weight-scaled SFX
    const fxKind: P2PEventFx['k'] =
      weaponType === 'broadsword'
        ? 'slash'
        : weaponType === 'bat'
          ? 'bat'
          : isHeavy
            ? 'hit_h'
            : 'hit_l';
    this.recordFx({ k: fxKind, x: hitX, z: target.z, y: hitY, c: sparkColor });
    if (!this.isDemoMode) {
      if (weaponType === 'broadsword') soundEngine.playHitSlash();
      else if (weaponType === 'bat') soundEngine.playHitBat();
      else if (isHeavy) soundEngine.playHitHeavy();
      else soundEngine.playHitLight();
    }

    // Check KO!
    if (target.hp <= 0) {
      target.state = 'KO';
      target.vx = (kbX || target.facing * -300) * 1.1;
      target.vy = Math.max(360, kbY);
      target.weapon = null;
      this.hitstopTimer = 0.095;
      this.slowMoTimer = 0.65;
      this.addCameraShake(16);
      this.spawnRingBurst(hitX, target.z, hitY, '#EF4444', 96);
      this.spawnCallout('K.O.!', hitX, target.z - hitY - 52, '#EF4444', 1.6);
      this.recordFx({ k: 'ko', x: hitX, z: target.z, y: hitY, txt: 'K.O.!' });
      if (target.team === 1) {
        this.stats.koCount++;
        const p1Ref = this.fighters.find((ft) => ft.team === 0 && ft.state !== 'KO');
        if (p1Ref) {
          if (p1Ref.awakenTimer <= 0) {
            p1Ref.awakenGauge = Math.min(100, p1Ref.awakenGauge + 16);
          }
          // 神通 · 九天星陨术: KO instantly calls down a blazing meteor onto the next living foe!
          if (this.getUpgradeLevel(p1Ref, 'meteor_rain') >= 1) {
            const nextFoe = this.fighters.find((ft) => ft.team === 1 && ft.state !== 'KO');
            if (nextFoe) {
              this.spawnSkyMeteor(p1Ref, nextFoe);
            }
          }
        }
        // Survival Cultivation Reward: Killing any enemy immediately grants Breakthrough Upgrade Points!
        if (this.mode === 'SURVIVAL' && !this.isDemoMode) {
          const pts = target.isBoss ? 2 : 1;
          this.upgradePoints += pts;
          this.spawnCallout(
            `斩敌得道 · 突破点 +${pts}`,
            hitX,
            target.z - hitY - 92,
            '#FDE047',
            1.22,
            '按 E 立即突破'
          );
        }
      }
      if (!this.isDemoMode) soundEngine.playKO();
      return true;
    }

    // Super armor or Armor Buff (resists light hitstun!) absorbs hitstun
    if (
      (target.superArmorTimer > 0 || (target.activeBuff?.type === 'armor' && !isHeavy)) &&
      !forceDizzy
    ) {
      this.spawnCallout('霸体', hitX, target.z - hitY - 46, '#F59E0B', 0.9);
      return true;
    }

    // Drop held weapon if launched hard
    if ((isHeavy || forceDizzy) && target.weapon && Math.random() < 0.65) {
      this.dropWeaponFromFighter(target);
    }

    // Determine Knockback / Launch / Dizzy / Hitstun + Forced Combo Protection (连击保护)
    const targetGroundY = this.getFloorHeightAt(target.x, target.z, target.y + 4);
    const isAirborne = target.y - targetGroundY > 12;
    const hitProtectionCap =
      target.hurtComboHits >= 6 || (isOtgHit && target.otgCount >= 1 && target.hurtComboHits >= 4);

    if (hitProtectionCap) {
      // Forced Protection Blowback (DNF/LF2 style): blasts target safely away with invulnerability!
      const pushDir =
        Math.sign(kbX) || (attacker ? (target.x >= attacker.x ? 1 : -1) : -target.facing);
      target.state = 'LAUNCHED';
      target.stateTimer = 0;
      target.vx = pushDir * 420;
      target.vy = 390;
      target.invulnTimer = 1.15;
      target.otgVulnerable = false;
      target.otgCount = 1;
      target.juggleGravityScale = 1.6;
      this.spawnRingBurst(hitX, target.z, hitY, '#38BDF8', 68);
      this.spawnCallout('连击保护!', hitX, target.z - hitY - 52, '#38BDF8', 1.2);
      this.recordFx({ k: 'ukemi', x: hitX, z: target.z, y: hitY, txt: '连击保护!' });
    } else if (forceDizzy) {
      target.state = 'DIZZY';
      target.stateTimer = 0;
      target.stateDuration = 1.35;
      target.vx = (kbX / targetWeight) * 0.45;
      this.spawnCallout('眩晕!', hitX, target.z - hitY - 46, '#F59E0B', 1.25);
    } else if (kbY > 150 || isAirborne || isOtgHit) {
      target.state = 'LAUNCHED';
      target.stateTimer = 0;
      target.vx = kbX / targetWeight;
      // Progressive juggle gravity prevents infinite air loops
      const effectiveKbY = isOtgHit ? Math.min(kbY, 270) : kbY;
      target.vy = Math.max(220, effectiveKbY / (targetWeight * Math.sqrt(target.juggleGravityScale)));
      target.juggleGravityScale = Math.min(2.4, target.juggleGravityScale + 0.28);
      target.otgVulnerable = false;
    } else {
      target.state = 'HURT';
      target.stateTimer = 0;
      // Progressive hitstun decay prevents standing infinite jab-locks
      const baseStun = isHeavy ? 0.40 : 0.28;
      target.stateDuration = Math.max(0.16, baseStun - Math.max(0, target.hurtComboHits - 2) * 0.03);
      target.vx = kbX / targetWeight;
    }

    return true;
  }

  private triggerBurstEscape(f: FighterEntity, mpCost: number): void {
    f.mp = Math.max(0, f.mp - mpCost);
    f.bufferedAction = null;
    f.state = 'IDLE';
    f.stateTimer = 0;
    f.invulnTimer = 0.72;
    f.otgVulnerable = false;
    f.otgCount = 0;
    f.hurtComboHits = 0;
    f.juggleGravityScale = 1;
    f.wallBounceCount = 0;
    f.vx = 0;
    f.vz = 0;
    f.vy = Math.max(0, f.vy);

    // Push nearby attackers safely away without dealing damage (classic Burst neutral reset!)
    for (const other of this.fighters) {
      if (other.team === f.team || other.state === 'KO') continue;
      const dx = other.x - f.x;
      const dz = other.z - f.z;
      if (Math.abs(dx) < 175 && Math.abs(dz) < 88) {
        const dir = dx >= 0 ? 1 : -1;
        other.vx = dir * 480;
        other.vy = Math.max(other.vy, 240);
        other.state = 'LAUNCHED';
        other.stateTimer = 0;
        other.invulnTimer = Math.max(other.invulnTimer, 0.25);
      }
    }

    this.hitstopTimer = Math.max(this.hitstopTimer, 0.06);
    this.addCameraShake(10);
    this.spawnRingBurst(f.x, f.z, f.y + 42, '#F59E0B', 145);
    this.spawnSparkBurst(f.x, f.z, f.y + 42, '#FDE68A', 22);
    this.spawnCallout('真气反震!', f.x, f.z - f.y - 86, '#F59E0B', 1.3);
    this.recordFx({ k: 'ukemi', x: f.x, z: f.z, y: f.y + 42, txt: '真气反震!' });
    if (!this.isDemoMode) soundEngine.playGuardBreak();
  }

  private triggerAbsorbRebound(f: FighterEntity): void {
    const energy = Math.max(20, Math.round(f.absorbEnergy));
    f.absorbEnergy = 0;
    f.guardHoldTimer = 0;
    f.bufferedAction = null;
    f.invulnTimer = Math.max(f.invulnTimer, 0.42);
    const flNow = this.getFloorHeightAt(f.x, f.z, f.y + 4, f.vy);
    f.state = f.y - flNow > 10 ? 'JUMP' : 'IDLE';
    f.stateTimer = 0;

    // Heal 20% of absorbed damage!
    const heal = Math.round(energy * 0.2);
    if (heal > 0 && f.hp > 0) {
      f.hp = Math.min(f.maxHp, f.hp + heal);
      f.displayHp = Math.max(f.displayHp, f.hp);
    }

    const blastDmg = Math.round(energy * 1.75);
    const target = this.findAutoLockTarget(f);
    if (target) {
      f.facing = target.x >= f.x ? 1 : -1;
    }

    // 1. Expanding Golden Bagua Rebound Shockwave (hits all surrounding enemies!)
    for (const other of this.fighters) {
      if (other.team === f.team || other.state === 'KO' || other.invulnTimer > 0) continue;
      const dist = Math.hypot(other.x - f.x, (other.z - f.z) * 1.3, (other.y - f.y) * 0.7);
      if (dist < 250) {
        const dir = other.x >= f.x ? 1 : -1;
        this.applyHit({
          attacker: f,
          target: other,
          damage: blastDmg,
          kbX: dir * 560,
          kbY: 420,
          guardDmg: 80,
          hitstop: 0.075,
          isHeavy: true,
          weaponType: null,
          isOtgHit: other.state === 'KNOCKDOWN',
        });
      }
    }

    // 2. Also fire a blazing golden Auto-Homing Rebound Orb at the locked enemy (for ranged counters!)
    const speed = 780;
    let vx = f.facing * speed;
    let vz = 0;
    let vy = 0;
    if (target) {
      const dx = target.x - f.x;
      const dz = target.z - f.z;
      const dy = target.y + 44 - (f.y + 46);
      const dist = Math.max(1, Math.hypot(dx, dz, dy));
      vx = (dx / dist) * speed;
      vz = (dz / dist) * speed * 0.7;
      vy = (dy / dist) * speed;
    }
    this.projectiles.push({
      id: nextId('pr'),
      kind: 'fireball',
      ownerUid: f.uid,
      ownerTeam: f.team,
      x: f.x + f.facing * 40,
      z: f.z,
      y: f.y + 46,
      vx,
      vz,
      vy,
      radius: 38,
      damage: Math.round(energy * 1.5),
      knockbackX: 480,
      knockbackY: 360,
      hitOtg: true,
      color: '#FDE047',
      accent: '#FFFFFF',
      life: 1.6,
      maxLife: 1.6,
      pierce: false,
      homing: true,
      reflected: true,
      hitUids: [],
    });

    this.triggerSpellCinematic(f, '乾坤反震', 'gold', 1.12, 0.105, 16);
    this.spawnRingBurst(f.x, f.z, f.y + 44, '#FDE047', 175);
    this.spawnCallout(
      `乾坤反弹 · ${blastDmg}!`,
      f.x,
      f.z - f.y - 94,
      '#FDE047',
      1.36,
      heal > 0 ? `回血 +${heal}` : undefined
    );
    this.recordFx({ k: 'reflect', x: f.x, z: f.z, y: f.y + 44, txt: '乾坤反弹!' });
    if (!this.isDemoMode) soundEngine.playGuardBreak();
  }

  private triggerUkemi(f: FighterEntity, inp: InputState): void {
    f.bufferedAction = null;
    f.state = 'UKEMI';
    f.stateTimer = 0;
    f.stateDuration = 0.34;
    f.invulnTimer = 0.62;
    f.otgVulnerable = false;
    f.otgCount = 0;
    f.hurtComboHits = 0;
    f.juggleGravityScale = 1;
    f.wallBounceCount = 0;
    const rollDir = inp.left ? -1 : inp.right ? 1 : -f.facing;
    f.vx = rollDir * 480;
    f.vz = (inp.down ? 1 : inp.up ? -1 : 0) * 185;
    f.y = this.getFloorHeightAt(f.x, f.z, f.y + 18);
    f.vy = 0;
    this.spawnRingBurst(f.x, f.z, f.y + 18, '#38BDF8', 48);
    this.spawnCallout('受身翻滚!', f.x, f.z - f.y - 80, '#38BDF8', 1.15);
    this.recordFx({ k: 'ukemi', x: f.x, z: f.z, y: f.y + 18, txt: '受身翻滚!' });
    if (!this.isDemoMode) soundEngine.playUkemi();
  }

  private updateFighterPhysics(f: FighterEntity, dt: number, inp?: InputState): void {
    const prevX = f.x;
    const prevZ = f.z;
    f.x += f.vx * dt;
    f.z += f.vz * dt;

    // Z-depth arena clamp
    if (f.z < ARENA_MIN_Z) {
      f.z = ARENA_MIN_Z;
      f.vz = 0;
    } else if (f.z > ARENA_MAX_Z) {
      f.z = ARENA_MAX_Z;
      f.vz = 0;
    }

    // Solid 2.5D Structure Side-Wall Collision & Building Wall-Bounce (skip one-way sky clouds!)
    const structures = this.getActiveStructures();
    for (let i = 0; i < structures.length; i++) {
      const s = structures[i];
      if (s.isOneWay) continue;
      const baseH = s.baseHeight ?? 0;
      if (f.y >= s.height - 22 || f.y < baseH - 12) continue; // Above deck or below stacked upper tier

      const insideZ = f.z >= s.zMin + 4 && f.z <= s.zMax - 4;
      const insideX = f.x >= s.x - 16 && f.x <= s.x + s.width + 16;

      if (insideZ && insideX) {
        const hitFromLeft = prevX < s.x - 8;
        const hitFromRight = prevX > s.x + s.width + 8;
        const hitFromFront = prevZ > s.zMax - 4;
        const hitFromBack = prevZ < s.zMin + 4;

        // If approaching via a climbable ramp, let ramp lift them smoothly instead of blocking!
        if (hitFromLeft && s.rampLeft) continue;
        if (hitFromRight && s.rampRight) continue;

        if (hitFromFront) {
          f.z = s.zMax + 2;
          f.vz = Math.max(0, f.vz);
        } else if (hitFromBack) {
          f.z = s.zMin - 2;
          f.vz = Math.min(0, f.vz);
        } else if (hitFromLeft || hitFromRight) {
          f.x = hitFromLeft ? s.x - 18 : s.x + s.width + 18;
          if (
            (f.state === 'LAUNCHED' || f.state === 'HURT') &&
            Math.abs(f.vx) > 310 &&
            f.wallBounceCount < 1 &&
            f.hp > 0
          ) {
            f.wallBounceCount++;
            f.state = 'LAUNCHED';
            f.vx = (hitFromLeft ? -1 : 1) * Math.min(340, Math.abs(f.vx) * 0.62);
            f.vy = Math.max(360, f.vy + 220);
            this.hitstopTimer = Math.max(this.hitstopTimer, 0.055);
            this.addCameraShake(11);
            this.spawnRingBurst(f.x, f.z, f.y + 44, '#F59E0B', 64);
            this.spawnSparkBurst(f.x, f.z, f.y + 44, '#F59E0B', 16);
            this.spawnCallout('建筑弹射!', f.x, f.z - f.y - 68, '#F59E0B', 1.25);
            this.recordFx({ k: 'bounce', x: f.x, z: f.z, y: f.y + 44, txt: '建筑弹射!' });
            this.damageStructure(s, 75, f.x, f.z, f.y + 44, 1.3);
            if (!this.isDemoMode) soundEngine.playWallBounce();
          } else {
            f.vx = 0;
          }
        }
      }
    }

    // World edge walls & Hardcore WALL BOUNCE physics!
    if (f.x < ARENA_MIN_X || f.x > ARENA_MAX_X) {
      const hitLeft = f.x < ARENA_MIN_X;
      f.x = hitLeft ? ARENA_MIN_X : ARENA_MAX_X;

      if (
        (f.state === 'LAUNCHED' || f.state === 'HURT') &&
        Math.abs(f.vx) > 340 &&
        f.wallBounceCount < 1 &&
        f.hp > 0
      ) {
        f.wallBounceCount++;
        f.state = 'LAUNCHED';
        f.vx = (hitLeft ? 1 : -1) * Math.min(340, Math.abs(f.vx) * 0.62);
        f.vy = Math.max(360, f.vy + 220);
        this.hitstopTimer = Math.max(this.hitstopTimer, 0.055);
        this.addCameraShake(11);
        this.spawnRingBurst(f.x, f.z, f.y + 44, '#F59E0B', 64);
        this.spawnSparkBurst(f.x, f.z, f.y + 44, '#F59E0B', 16);
        this.spawnCallout('墙面弹射!', f.x + (hitLeft ? 55 : -55), f.z - f.y - 68, '#F59E0B', 1.25);
        this.recordFx({ k: 'bounce', x: f.x, z: f.z, y: f.y + 44, txt: '墙面弹射!' });
        if (!this.isDemoMode) soundEngine.playWallBounce();
      } else {
        f.vx = 0;
      }
    }

    // Dynamic 2.5D Floor Elevation (Grand Stage, Ramps, Sky Cloud Platforms, Ground)
    const groundY = this.getFloorHeightAt(f.x, f.z, f.y, f.vy);

    // Smooth stair/ramp walk-up when grounded on a slope
    if (f.vy === 0 && groundY > f.y && groundY - f.y <= 26) {
      f.y = groundY;
    }

    // Vertical Y altitude & gravity (True Sky Hover + Cultivation-scaled float time!)
    f.isHovering = false;
    if (f.y > groundY || f.vy !== 0) {
      const skyMasteryLv = this.getUpgradeLevel(f, 'sky_mastery');
      const isAwakened = f.awakenTimer > 0;
      const canHover =
        f.y > groundY + 12 &&
        f.state !== 'LAUNCHED' &&
        f.state !== 'KO' &&
        f.state !== 'HURT' &&
        f.state !== 'DIZZY' &&
        (isAwakened || f.airHoverEnergy > 0);

      const wantsHover =
        canHover &&
        ((inp?.jump && (isAwakened || f.vy <= 60)) || f.state === 'DEFEND');

      if (wantsHover) {
        // 御空悬停 (True Xianxia Sky Levitation — infinite flight & upward ascent during 法相真身!)
        f.isHovering = true;
        if (isAwakened) {
          if (inp?.jump) {
            f.vy = Math.min(340, Math.max(85, f.vy + 1350 * dt));
          } else {
            f.vy *= Math.pow(0.004, dt);
          }
        } else {
          f.airHoverEnergy = Math.max(0, f.airHoverEnergy - dt);
          f.vy *= Math.pow(0.004, dt);
          if (f.vy < -14) f.vy = -14;
        }
        // Subtle spirit mist under feet while hovering
        if (this.frameCount % 5 === 0) {
          this.particles.push({
            x: f.x + (Math.random() - 0.5) * 26,
            z: f.z,
            y: f.y,
            vx: (Math.random() - 0.5) * 32,
            vz: 0,
            vy: -30,
            size: 4 + Math.random() * 3,
            color: isAwakened ? '#FDE047' : '#A7F3D0',
            alpha: 0.72,
            life: 0.25,
            maxLife: 0.25,
            gravity: 0,
            kind: 'dust',
          });
        }
      } else {
        const cultFloatReduction =
          f.team === 0 && this.mode === 'SURVIVAL' && !this.isDemoMode
            ? Math.min(0.32, this.cultivationLevel * 0.03)
            : 0;
        const hangScale =
          f.airHangTimer > 0
            ? 0.18
            : f.state !== 'LAUNCHED' && f.state !== 'KO'
              ? Math.max(0.36, 1 - skyMasteryLv * 0.12 - cultFloatReduction)
              : 1;
        const effGrav =
          GRAVITY * (f.state === 'LAUNCHED' ? f.juggleGravityScale : hangScale);
        f.vy -= effGrav * dt;
      }

      f.y += f.vy * dt;

      if (f.y > WORLD_MAX_Y) {
        f.y = WORLD_MAX_Y;
        f.vy = Math.min(0, f.vy);
      }

      if (f.y <= groundY) {
        const impactVy = Math.abs(f.vy);
        f.y = groundY;
        f.airJumpsUsed = 0;
        f.airComboCount = 0;
        f.airHangTimer = 0;
        f.airHoverEnergy = f.maxAirHoverEnergy;
        f.isHovering = false;

        if (f.state === 'LAUNCHED') {
          if (f.bufferedAction === 'UKEMI' && f.hp > 0) {
            this.triggerUkemi(f, inp ?? createEmptyInput());
            return;
          }

          if (impactVy > 560 && f.otgCount === 0 && f.invulnTimer <= 0) {
            f.vy = impactVy * 0.34;
            f.vx *= 0.6;
            this.spawnDustBurst(f.x, f.z, 10);
            this.addCameraShake(5);
            if (!this.isDemoMode) soundEngine.playLand();
          } else {
            f.vy = 0;
            f.vx *= 0.35;
            f.state = 'KNOCKDOWN';
            f.stateTimer = 0;
            // Faster getup if already hit OTG or under protection!
            const protectedFall = f.otgCount >= 1 || f.invulnTimer > 0;
            f.stateDuration = protectedFall ? 0.42 : 0.62;
            f.otgVulnerable = !protectedFall;
            if (protectedFall) {
              f.invulnTimer = Math.max(f.invulnTimer, 0.95);
            }
            f.squashX = 1.25;
            f.squashY = 0.72;
            this.spawnDustBurst(f.x, f.z, 10);
            if (!this.isDemoMode) soundEngine.playLand();
          }
        } else if (f.state === 'KO') {
          if (impactVy > 220) {
            f.vy = impactVy * 0.3;
            f.vx *= 0.55;
            this.spawnDustBurst(f.x, f.z, 8);
          } else {
            f.vy = 0;
            f.vx *= 0.4;
          }
        } else {
          f.vy = 0;
          if (impactVy > 220) {
            f.squashX = 1.18;
            f.squashY = 0.84;
            this.spawnDustBurst(f.x, f.z, 5);
            if (!this.isDemoMode) soundEngine.playLand();
          }
          if (f.state === 'JUMP' || f.state === 'JUMP_ATTACK') {
            f.state = 'IDLE';
            f.stateTimer = 0;
          }
        }
      }
    } else {
      f.airJumpsUsed = 0;
      f.airComboCount = 0;
      if (f.state === 'KNOCKDOWN' || f.state === 'HURT' || f.state === 'KO') {
        f.vx *= Math.pow(0.004, dt);
        f.vz *= Math.pow(0.004, dt);
      }
    }
  }

  private summonSkyThunder(
    owner: FighterEntity,
    x: number,
    z: number,
    y: number,
    damage: number
  ): void {
    this.projectiles.push({
      id: nextId('pr'),
      kind: 'thunder_bolt',
      ownerUid: owner.uid,
      ownerTeam: owner.team,
      x,
      z,
      y,
      vx: 0,
      vz: 0,
      vy: 0,
      radius: 64,
      damage,
      knockbackX: 120,
      knockbackY: 340,
      hitOtg: true,
      color: '#FBBF24',
      accent: '#FEF08A',
      life: 0.34,
      maxLife: 0.34,
      pierce: true,
      hitUids: [],
    });
    this.damageStructuresInRadius(x, z, y + 36, 102, damage, 1.55);
    this.spawnRingBurst(x, z, y + 18, '#FBBF24', 94);
    this.spawnXianxiaSpellBurst(x, z, y + 40, 'thunder', '#FBBF24', '#FEF08A', 24);
    this.hitstopTimer = Math.max(this.hitstopTimer, 0.045);
    this.addCameraShake(12);
    this.recordFx({ k: 'thunder', x, z, y: y + 24, c: '#FBBF24' });
    if (!this.isDemoMode) soundEngine.playGuardBreak();
  }

  private resolveFighterSoftSeparation(dt: number): void {
    for (let i = 0; i < this.fighters.length; i++) {
      for (let j = i + 1; j < this.fighters.length; j++) {
        const a = this.fighters[i];
        const b = this.fighters[j];
        if (a.state === 'KO' || b.state === 'KO') continue;
        if (Math.abs(a.y - b.y) > 65) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        if (Math.abs(dx) < 42 && Math.abs(dz) < 22) {
          const push = (dx >= 0 ? 1 : -1) * 140 * dt;
          a.x = Math.max(ARENA_MIN_X, Math.min(ARENA_MAX_X, a.x - push));
          b.x = Math.max(ARENA_MIN_X, Math.min(ARENA_MAX_X, b.x + push));
        }
      }
    }
  }

  private findNearestPickupItem(f: FighterEntity): ArenaItem | null {
    let best: ArenaItem | null = null;
    let bestDist = 68;
    for (const it of this.items) {
      if (it.state !== 'GROUNDED' || Math.abs(it.y - f.y) > 34) continue;
      const d = Math.hypot(it.x - f.x, (it.z - f.z) * 1.4);
      if (d < bestDist) {
        bestDist = d;
        best = it;
      }
    }
    return best;
  }

  private findNearbyDownedEnemy(f: FighterEntity): FighterEntity | null {
    for (const target of this.fighters) {
      if (target.team === f.team || target.state !== 'KNOCKDOWN' || !target.otgVulnerable) continue;
      if (Math.abs(target.x - f.x) < 115 && Math.abs(target.z - f.z) < 44) {
        return target;
      }
    }
    return null;
  }

  private pickupItem(f: FighterEntity, item: ArenaItem): void {
    const idx = this.items.indexOf(item);
    if (idx !== -1) this.items.splice(idx, 1);

    const spec = WEAPON_SPECS[item.type];
    if (spec.isConsumable) {
      f.state = 'DRINK';
      f.stateTimer = 0;
      f.stateDuration = 0.3;
      f.vx = 0;
      f.vz = 0;
      if (item.type === 'hp_potion') {
        const heal = Math.round(f.maxHp * 0.35);
        f.hp = Math.min(f.maxHp, f.hp + heal);
        f.displayHp = Math.max(f.displayHp, f.hp);
        this.spawnPlusBurst(f.x, f.z, f.y + 42, '#EF4444');
        this.spawnCallout(`+${heal} HP`, f.x, f.z - f.y - 88, '#4ADE80', 1.15);
      } else {
        const mpGain = Math.round(f.maxMp * 0.65);
        f.mp = Math.min(f.maxMp, f.mp + mpGain);
        this.spawnPlusBurst(f.x, f.z, f.y + 42, '#38BDF8');
        this.spawnCallout(`+${mpGain} MP`, f.x, f.z - f.y - 88, '#38BDF8', 1.15);
      }
      this.recordFx({ k: 'drink', x: f.x, z: f.z, y: f.y + 42 });
      if (!this.isDemoMode) soundEngine.playDrink();
      return;
    }

    // Swap currently held weapon to floor if already holding one
    if (f.weapon) {
      this.dropWeaponFromFighter(f);
    }

    f.weapon = {
      type: item.type,
      durability: item.durability,
      maxDurability: item.maxDurability,
    };
    f.state = 'PICKUP';
    f.stateTimer = 0;
    f.stateDuration = 0.16;
    f.vx *= 0.2;
    f.vz = 0;
    this.spawnCallout(spec.name, f.x, f.z - f.y - 86, spec.accent, 0.92);
    this.recordFx({ k: 'pickup', x: f.x, z: f.z, y: f.y + 24 });
    if (!this.isDemoMode) soundEngine.playPickup();
  }

  private dropWeaponFromFighter(f: FighterEntity): void {
    if (!f.weapon) return;
    const w = f.weapon;
    f.weapon = null;
    this.items.push({
      id: nextId('it'),
      type: w.type,
      x: f.x,
      z: f.z,
      y: f.y + 38,
      vx: -f.facing * (90 + Math.random() * 60),
      vz: (Math.random() - 0.5) * 40,
      vy: 260,
      rotation: 0,
      vRot: f.facing * 9,
      durability: w.durability,
      maxDurability: w.maxDurability,
      state: 'GROUNDED',
      ownerUid: null,
      ownerTeam: null,
      returnTimer: 0,
      hitUids: [],
      lifeTimer: 22,
    });
  }

  private throwHeldWeapon(f: FighterEntity): void {
    if (!f.weapon) return;
    const w = f.weapon;
    const spec = WEAPON_SPECS[w.type];
    f.weapon = null;
    f.state = 'THROW';
    f.stateTimer = 0;
    f.stateDuration = 0.24;
    f.vx *= 0.25;
    f.vz = 0;

    const isBoomerang = w.type === 'boomerang';
    const isCrate = w.type === 'crate';

    this.items.push({
      id: nextId('it'),
      type: w.type,
      x: f.x + f.facing * 32,
      z: f.z,
      y: f.y + (isCrate ? 66 : 46),
      vx: f.facing * (isCrate ? 480 : isBoomerang ? 640 : 710),
      vz: 0,
      vy: isCrate ? 290 : isBoomerang ? 0 : 90,
      rotation: 0,
      vRot: f.facing * (isCrate ? 7 : 22),
      durability: w.durability,
      maxDurability: w.maxDurability,
      state: 'THROWN',
      ownerUid: f.uid,
      ownerTeam: f.team,
      returnTimer: isBoomerang ? 0.52 : 0,
      hitUids: [],
      lifeTimer: 20,
    });

    this.spawnCallout(`投掷 ${spec.name}`, f.x, f.z - f.y - 88, spec.accent, 0.9);
    if (!this.isDemoMode) soundEngine.playThrow();
  }

  private updateItems(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      const spec = WEAPON_SPECS[it.type];

      if (it.state === 'GROUNDED') {
        it.lifeTimer -= dt;
        if (it.lifeTimer <= 0) {
          this.items.splice(i, 1);
          continue;
        }
        const itemFloor = this.getFloorHeightAt(it.x, it.z, it.y);
        if (it.y > itemFloor || it.vy !== 0) {
          it.vy -= GRAVITY * 0.85 * dt;
          it.y += it.vy * dt;
          it.x += it.vx * dt;
          it.z = Math.max(ARENA_MIN_Z, Math.min(ARENA_MAX_Z, it.z + it.vz * dt));
          it.rotation += it.vRot * dt;
          if (it.y <= itemFloor) {
            it.y = itemFloor;
            if (Math.abs(it.vy) > 170) {
              it.vy = Math.abs(it.vy) * 0.34;
              it.vx *= 0.55;
            } else {
              it.vy = 0;
              it.vx = 0;
              it.vz = 0;
              it.vRot = 0;
              it.rotation = 0;
            }
          }
        }

        // Seamless Touch Auto-Pickup: consumables heal instantly; weapons auto-equip when empty-handed!
        for (const f of this.fighters) {
          if (f.state === 'KO') continue;
          if (
            Math.abs(f.x - it.x) < 48 &&
            Math.abs(f.z - it.z) < 36 &&
            Math.abs(f.y + 28 - (it.y + 14)) < 54
          ) {
            if (spec.isConsumable) {
              if (it.type === 'hp_potion') {
                const heal = Math.round(f.maxHp * 0.35);
                f.hp = Math.min(f.maxHp, f.hp + heal);
                f.displayHp = Math.max(f.displayHp, f.hp);
                this.spawnPlusBurst(f.x, f.z, f.y + 42, '#EF4444');
                this.spawnCallout(`+${heal} 气血`, f.x, f.z - f.y - 88, '#4ADE80', 1.15);
              } else {
                const mpGain = Math.round(f.maxMp * 0.65);
                f.mp = Math.min(f.maxMp, f.mp + mpGain);
                this.spawnPlusBurst(f.x, f.z, f.y + 42, '#38BDF8');
                this.spawnCallout(`+${mpGain} 灵力`, f.x, f.z - f.y - 88, '#38BDF8', 1.15);
              }
              this.recordFx({ k: 'drink', x: f.x, z: f.z, y: f.y + 42 });
              if (!this.isDemoMode) soundEngine.playDrink();
              this.items.splice(i, 1);
              break;
            } else if (!f.weapon) {
              f.weapon = {
                type: it.type,
                durability: it.durability,
                maxDurability: it.maxDurability,
              };
              this.spawnRingBurst(f.x, f.z, f.y + 38, spec.color, 66);
              this.spawnCallout(
                `装备 · ${spec.name}`,
                f.x,
                f.z - f.y - 94,
                spec.accent,
                1.08,
                spec.jSkillName ? `技能变招: ${spec.jSkillName}` : undefined
              );
              this.recordFx({ k: 'pickup', x: f.x, z: f.z, y: f.y + 24 });
              if (!this.isDemoMode) soundEngine.playPickup();
              this.items.splice(i, 1);
              break;
            }
          }
        }
        continue;
      }

      // THROWN or RETURNING weapon projectile physics!
      it.x += it.vx * dt;
      it.z = Math.max(ARENA_MIN_Z, Math.min(ARENA_MAX_Z, it.z + it.vz * dt));
      it.rotation += it.vRot * dt;

      if (it.type === 'boomerang') {
        if (it.state === 'THROWN') {
          it.returnTimer -= dt;
          if (it.returnTimer <= 0) {
            it.state = 'RETURNING';
            it.hitUids = []; // Can hit again on return trip!
          }
        } else {
          // Curve back toward owner
          const owner = this.fighters.find((f) => f.uid === it.ownerUid && f.state !== 'KO');
          if (owner) {
            const dx = owner.x - it.x;
            const dz = owner.z - it.z;
            const dist = Math.hypot(dx, dz);
            if (dist < 46) {
              if (!owner.weapon) {
                owner.weapon = {
                  type: 'boomerang',
                  durability: Math.max(1, it.durability - 1),
                  maxDurability: it.maxDurability,
                };
                if (!this.isDemoMode) soundEngine.playPickup();
                this.items.splice(i, 1);
                continue;
              } else {
                it.state = 'GROUNDED';
                it.vx = 0;
                it.vy = 0;
                continue;
              }
            }
            it.vx = (dx / dist) * 620;
            it.vz = (dz / dist) * 280;
          } else {
            it.state = 'GROUNDED';
            it.vy = -80;
          }
        }
      } else {
        // Gravity arc for crate / sword / bat
        it.vy -= GRAVITY * (it.type === 'crate' ? 0.85 : 0.45) * dt;
        it.y += it.vy * dt;
      }

      // Collision against fighters (can even OTG hit downed enemies with heavy crate!)
      let shattered = false;
      const ownerFighter = this.fighters.find((f) => f.uid === it.ownerUid) ?? null;
      for (const target of this.fighters) {
        if (target.team === it.ownerTeam || target.state === 'KO') continue;
        if (target.invulnTimer > 0 || it.hitUids.includes(target.uid)) continue;
        const canHitDowned = it.type === 'crate' && target.otgVulnerable;
        if (target.state === 'KNOCKDOWN' && !canHitDowned) continue;

        const hitRadius = it.type === 'crate' ? 68 : 48;
        if (
          Math.abs(target.x - it.x) < hitRadius &&
          Math.abs(target.z - it.z) < 40 &&
          Math.abs(target.y + 38 - it.y) < 62
        ) {
          it.hitUids.push(target.uid);
          this.applyHit({
            attacker: ownerFighter,
            target,
            damage: spec.damage,
            kbX: Math.sign(it.vx || 1) * spec.knockbackX,
            kbY: spec.knockbackY,
            guardDmg: it.type === 'crate' ? 75 : 32,
            hitstop: it.type === 'crate' ? 0.08 : 0.052,
            isHeavy: true,
            weaponType: it.type,
            isOtgHit: target.state === 'KNOCKDOWN',
            forceDizzy: it.type === 'crate',
          });

          if (it.type === 'crate') {
            this.shatterCrate(it.x, it.z, it.y, ownerFighter);
            this.items.splice(i, 1);
            shattered = true;
            break;
          } else if (it.type !== 'boomerang') {
            it.durability--;
            if (it.durability <= 0) {
              this.spawnSparkBurst(it.x, it.z, it.y, spec.color, 12);
              this.items.splice(i, 1);
              shattered = true;
              break;
            }
            // Deflect off target onto ground
            it.state = 'GROUNDED';
            it.vx = -it.vx * 0.25;
            it.vy = 210;
            break;
          }
        }
      }
      if (shattered) continue;

      // Ground / Stage Deck impact for thrown items
      const thrownFloor = this.getFloorHeightAt(it.x, it.z, it.y);
      if (it.y <= thrownFloor && it.type !== 'boomerang') {
        it.y = thrownFloor;
        if (it.type === 'crate') {
          this.shatterCrate(it.x, it.z, thrownFloor + 18, ownerFighter);
          this.items.splice(i, 1);
          continue;
        }
        it.state = 'GROUNDED';
        it.vx *= 0.3;
        it.vy = 140;
      }

      if (it.x < ARENA_MIN_X - 40 || it.x > ARENA_MAX_X + 40) {
        if (it.type === 'boomerang' && it.state === 'THROWN') {
          it.state = 'RETURNING';
          it.hitUids = [];
        } else {
          this.items.splice(i, 1);
        }
      }
    }
  }

  private shatterCrate(x: number, z: number, y: number, owner: FighterEntity | null): void {
    this.spawnRingBurst(x, z, y, '#F59E0B', 96);
    this.spawnSparkBurst(x, z, y, '#D97706', 22);
    this.addCameraShake(12);
    if (!this.isDemoMode) soundEngine.playWallBounce();

    // Small AoE shockwave splash for nearby enemies
    for (const target of this.fighters) {
      if (owner && target.team === owner.team) continue;
      if (target.state === 'KO' || target.invulnTimer > 0) continue;
      const dist = Math.hypot(target.x - x, (target.z - z) * 1.4);
      if (dist < 115 && dist > 62) {
        this.applyHit({
          attacker: owner,
          target,
          damage: 34,
          kbX: (target.x >= x ? 1 : -1) * 320,
          kbY: 320,
          guardDmg: 45,
          hitstop: 0.04,
          isHeavy: true,
          weaponType: 'crate',
          isOtgHit: target.state === 'KNOCKDOWN',
        });
      }
    }
  }

  private detonateWaveClash(
    mx: number,
    mz: number,
    my: number,
    dmg: number,
    colorA: string,
    colorB: string
  ): void {
    this.clashCount++;
    this.hitstopTimer = Math.max(this.hitstopTimer, 0.042);
    this.addCameraShake(11);

    // Lavish twin-element shockwave explosion at midpoint!
    this.spawnRingBurst(mx, mz, my, '#FFFFFF', 140);
    this.spawnRingBurst(mx, mz, my, colorA, 110);
    this.spawnRingBurst(mx, mz, my, colorB, 85);
    this.spawnXianxiaSpellBurst(mx, mz, my, 'gold', colorA, colorB, 28);
    this.spawnCallout('灵波对轰 · 爆裂!', mx, mz - my - 46, '#FEF08A', 1.18);
    this.recordFx({ k: 'clash', x: mx, z: mz, y: my, c: '#FDE047', txt: '灵波对轰!' });
    this.damageStructuresInRadius(mx, mz, my, 175, dmg, 1.5);
    if (!this.isDemoMode) soundEngine.playWallBounce();

    // Award Awaken Gauge to P1 for thrilling aerial wave clashes!
    const p1 = this.fighters.find((f) => f.team === 0 && f.state !== 'KO');
    if (p1 && p1.awakenTimer <= 0) {
      p1.awakenGauge = Math.min(100, p1.awakenGauge + 12);
    }

    // Explosive AoE splash damages nearby enemies caught in the blast!
    const splashDmg = Math.max(24, Math.round(dmg * 0.55));
    for (const target of this.fighters) {
      if (target.state === 'KO' || target.invulnTimer > 0) continue;
      if (target.team === 0 && this.mode === 'SURVIVAL') continue; // Protect P1 from own clash splash in Survival
      const dist = Math.hypot(target.x - mx, (target.z - mz) * 1.35, target.y + 42 - my);
      if (dist < 165) {
        this.applyHit({
          attacker: p1 ?? null,
          target,
          damage: splashDmg,
          kbX: (target.x >= mx ? 1 : -1) * 340,
          kbY: 280,
          guardDmg: 26,
          hitstop: 0.04,
          isHeavy: true,
          weaponType: null,
          isOtgHit: target.state === 'KNOCKDOWN',
        });
      }
    }
  }

  private resolveProjectileClashes(): void {
    const dead = new Set<number>();
    for (let i = 0; i < this.projectiles.length; i++) {
      if (dead.has(i)) continue;
      const a = this.projectiles[i];
      if (a.kind === 'ice_pillar' || a.kind === 'thunder_bolt') continue;

      for (let j = i + 1; j < this.projectiles.length; j++) {
        if (dead.has(j)) continue;
        const b = this.projectiles[j];
        if (a.ownerTeam === b.ownerTeam) continue;
        if (b.kind === 'ice_pillar' || b.kind === 'thunder_bolt') continue;

        const dist = Math.hypot(a.x - b.x, (a.z - b.z) * 1.4, a.y - b.y);
        if (dist < a.radius + b.radius + 18) {
          const mx = (a.x + b.x) * 0.5;
          const mz = (a.z + b.z) * 0.5;
          const my = (a.y + b.y) * 0.5;
          const aDominates =
            (a.kind === 'celestial_beam' || a.reflected) &&
            b.kind !== 'celestial_beam' &&
            a.damage >= b.damage * 1.5;
          const bDominates =
            (b.kind === 'celestial_beam' || b.reflected) &&
            a.kind !== 'celestial_beam' &&
            b.damage >= a.damage * 1.5;

          if (aDominates) {
            dead.add(j);
          } else if (bDominates) {
            dead.add(i);
          } else {
            dead.add(i);
            dead.add(j);
          }

          this.detonateWaveClash(mx, mz, my, Math.max(a.damage, b.damage), a.color, b.color);
          if (dead.has(i)) break;
        }
      }
    }

    if (dead.size > 0) {
      this.projectiles = this.projectiles.filter((_, idx) => !dead.has(idx));
    }
  }

  private updateOrbitSwords(dt: number): void {
    // Decay per-enemy orbit hit cooldowns
    for (const [uid, rem] of this.orbitHitCooldowns.entries()) {
      if (rem - dt <= 0) this.orbitHitCooldowns.delete(uid);
      else this.orbitHitCooldowns.set(uid, rem - dt);
    }

    const p1 = this.fighters.find((f) => f.team === 0 && f.state !== 'KO');
    if (!p1) return;
    const lv = this.getUpgradeLevel(p1, 'orbit_swords');
    if (lv <= 0) return;

    const swordCount = lv * 2;
    const orbitR = 78;
    const swordDmg = Math.round((24 + lv * 10) * (1 + this.getUpgradeLevel(p1, 'sword_might') * 0.16));

    for (let s = 0; s < swordCount; s++) {
      const ang = p1.orbitAngle + (s * Math.PI * 2) / swordCount;
      const sx = p1.x + Math.cos(ang) * orbitR;
      const sy = p1.y + 48 + Math.sin(ang) * (orbitR * 0.56);
      const sz = p1.z;

      // 1. Intercept & Clash-Detonate incoming enemy airborne projectiles!
      for (let pi = this.projectiles.length - 1; pi >= 0; pi--) {
        const pr = this.projectiles[pi];
        if (pr.ownerTeam === p1.team) continue;
        if (pr.kind === 'ice_pillar' || pr.kind === 'thunder_bolt') continue;
        const d = Math.hypot(pr.x - sx, (pr.z - sz) * 1.4, pr.y - sy);
        if (d < pr.radius + 32) {
          this.detonateWaveClash(pr.x, pr.z, pr.y, pr.damage, '#22D3EE', pr.color);
          this.projectiles.splice(pi, 1);
          break;
        }
      }

      // 2. Auto-slice nearby enemies
      for (const e of this.fighters) {
        if (e.team === p1.team || e.state === 'KO' || e.invulnTimer > 0) continue;
        if (this.orbitHitCooldowns.has(e.uid)) continue;
        const d = Math.hypot(e.x - sx, (e.z - sz) * 1.35, e.y + 42 - sy);
        if (d < 56) {
          this.orbitHitCooldowns.set(e.uid, 0.36);
          this.applyHit({
            attacker: p1,
            target: e,
            damage: swordDmg,
            kbX: (e.x >= p1.x ? 1 : -1) * 180,
            kbY: 160,
            guardDmg: 14,
            hitstop: 0.02,
            isHeavy: false,
            weaponType: 'broadsword',
            isOtgHit: e.state === 'KNOCKDOWN',
          });
          this.spawnSparkBurst(sx, sz, sy, '#22D3EE', 8);
        }
      }
    }
  }

  private updateVortexes(dt: number): void {
    for (let i = this.vortexes.length - 1; i >= 0; i--) {
      const v = this.vortexes[i];
      v.life -= dt;
      const owner = this.fighters.find((f) => f.uid === v.ownerUid) ?? null;

      // Pull enemies toward the black hole center!
      for (const e of this.fighters) {
        if (e.team === v.ownerTeam || e.state === 'KO') continue;
        const dx = v.x - e.x;
        const dz = v.z - e.z;
        const dy = v.y - (e.y + 42);
        const dist = Math.hypot(dx, dz * 1.4, dy);
        if (dist < v.radius && dist > 18) {
          const pull = (1 - dist / v.radius) * 420 * dt;
          e.x = Math.max(ARENA_MIN_X, Math.min(ARENA_MAX_X, e.x + (dx / dist) * pull));
          e.z = Math.max(ARENA_MIN_Z, Math.min(ARENA_MAX_Z, e.z + (dz / dist) * pull * 0.65));
          e.y = Math.max(0, Math.min(WORLD_MAX_Y - 20, e.y + (dy / dist) * pull * 0.7));
        }
      }

      // Swallow & absorb opposing projectiles into the singularity!
      for (let pi = this.projectiles.length - 1; pi >= 0; pi--) {
        const pr = this.projectiles[pi];
        if (pr.ownerTeam === v.ownerTeam || pr.kind === 'ice_pillar' || pr.kind === 'thunder_bolt') {
          continue;
        }
        const dx = v.x - pr.x;
        const dz = v.z - pr.z;
        const dy = v.y - pr.y;
        const dist = Math.hypot(dx, dz * 1.4, dy);
        if (dist < v.radius) {
          if (dist < 42) {
            this.spawnSparkBurst(pr.x, pr.z, pr.y, '#C084FC', 10);
            this.projectiles.splice(pi, 1);
            v.damage += 12;
          } else {
            pr.vx += (dx / dist) * 1400 * dt;
            pr.vy += (dy / dist) * 1400 * dt;
          }
        }
      }

      if (v.life <= 0) {
        // Supernova Vortex Implosion!
        this.spawnRingBurst(v.x, v.z, v.y, '#A855F7', v.radius * 0.85);
        this.spawnXianxiaSpellBurst(v.x, v.z, v.y, 'gold', '#A855F7', '#FDE047', 34);
        this.hitstopTimer = Math.max(this.hitstopTimer, 0.065);
        this.addCameraShake(14);
        this.damageStructuresInRadius(v.x, v.z, v.y, v.radius * 0.9, v.damage, 1.4);
        if (!this.isDemoMode) soundEngine.playGuardBreak();

        for (const e of this.fighters) {
          if (e.team === v.ownerTeam || e.state === 'KO' || e.invulnTimer > 0) continue;
          const dist = Math.hypot(e.x - v.x, (e.z - v.z) * 1.35, e.y + 42 - v.y);
          if (dist < v.radius * 0.95) {
            this.applyHit({
              attacker: owner,
              target: e,
              damage: v.damage,
              kbX: (e.x >= v.x ? 1 : -1) * 420,
              kbY: 480,
              guardDmg: 75,
              hitstop: 0.06,
              isHeavy: true,
              weaponType: null,
              isOtgHit: e.state === 'KNOCKDOWN',
            });
          }
        }
        this.vortexes.splice(i, 1);
      }
    }
  }

  private updateSkyHazards(dt: number): void {
    for (let i = this.skyHazards.length - 1; i >= 0; i--) {
      const h = this.skyHazards[i];
      h.timer -= dt;
      if (h.timer <= 0) {
        // Sky Tribulation Thunder Strike! Hits enemies AND carelessly standing players (telegraphed 1.35s!)
        this.spawnXianxiaSpellBurst(h.x, h.z, h.y + 42, 'thunder', '#FACC15', '#FFFFFF', 28);
        this.spawnRingBurst(h.x, h.z, h.y + 12, '#FACC15', h.radius * 1.15);
        this.damageStructuresInRadius(h.x, h.z, h.y + 42, h.radius * 1.15, 96, 1.65);
        this.addCameraShake(12);
        if (!this.isDemoMode) soundEngine.playGuardBreak();

        const p1 = this.fighters.find((f) => f.team === 0) ?? null;
        for (const f of this.fighters) {
          if (f.state === 'KO' || f.invulnTimer > 0) continue;
          const dist = Math.hypot(f.x - h.x, (f.z - h.z) * 1.4);
          if (dist < h.radius && Math.abs(f.y - h.y) < 150) {
            this.applyHit({
              attacker: f.team === 1 ? p1 : null,
              target: f,
              damage: f.team === 1 ? 82 : 42,
              kbX: (f.x >= h.x ? 1 : -1) * 320,
              kbY: 440,
              guardDmg: 60,
              hitstop: 0.05,
              isHeavy: true,
              weaponType: null,
              isOtgHit: f.state === 'KNOCKDOWN',
            });
          }
        }
        this.skyHazards.splice(i, 1);
      }
    }
  }

  private spawnSkyMeteor(owner: FighterEntity, target: FighterEntity): void {
    const lv = Math.max(1, this.getUpgradeLevel(owner, 'meteor_rain'));
    const startX = target.x - owner.facing * 260;
    const startY = Math.min(WORLD_MAX_Y - 30, target.y + 520);
    const dx = target.x - startX;
    const dz = target.z - target.z;
    const dy = target.y + 24 - startY;
    const dist = Math.max(1, Math.hypot(dx, dz, dy));
    const spd = 880;

    this.projectiles.push({
      id: nextId('pr'),
      kind: 'meteor',
      ownerUid: owner.uid,
      ownerTeam: owner.team,
      x: startX,
      z: target.z,
      y: startY,
      vx: (dx / dist) * spd,
      vz: 0,
      vy: (dy / dist) * spd,
      radius: 42,
      damage: Math.round((78 + lv * 30) * (1 + this.getUpgradeLevel(owner, 'sword_might') * 0.16)),
      knockbackX: 380,
      knockbackY: 420,
      hitOtg: true,
      color: '#F97316',
      accent: '#FEF08A',
      life: 2.2,
      maxLife: 2.2,
      pierce: false,
      homing: false,
      hitUids: [],
    });
  }

  private updateWaveEventsAndMeteors(dt: number): void {
    if (this.isDemoMode) return;
    const p1 = this.fighters.find((f) => f.team === 0 && f.state !== 'KO');

    // 1. 神通 · 九天星陨术 periodic celestial meteor shower onto enemies
    if (p1) {
      const meteorLv = this.getUpgradeLevel(p1, 'meteor_rain');
      if (meteorLv >= 1) {
        this.meteorTimer -= dt;
        if (this.meteorTimer <= 0) {
          this.meteorTimer = Math.max(1.8, 4.4 - meteorLv * 0.65);
          const foe = this.findAutoLockTarget(p1);
          if (foe) {
            this.spawnSkyMeteor(p1, foe);
          }
        }
      }
    }

    // 2. Dynamic Wave Events (天象奇遇)
    if (!this.waveEvent) return;

    if (this.waveEvent.type === 'tribulation_storm') {
      this.hazardTimer -= dt;
      if (this.hazardTimer <= 0) {
        this.hazardTimer = 3.2;
        const living = this.fighters.filter((f) => f.state !== 'KO');
        const anchor = living[Math.floor(Math.random() * living.length)];
        if (anchor && this.skyHazards.length < 3) {
          const hx = Math.max(ARENA_MIN_X + 80, Math.min(ARENA_MAX_X - 80, anchor.x + (Math.random() - 0.5) * 180));
          const hz = Math.max(ARENA_MIN_Z + 18, Math.min(ARENA_MAX_Z - 18, anchor.z + (Math.random() - 0.5) * 60));
          const hy = this.getFloorHeightAt(hx, hz, anchor.y + 40);
          this.skyHazards.push({
            id: nextId('hz'),
            x: hx,
            z: hz,
            y: hy,
            radius: 92,
            timer: 1.35,
            maxTimer: 1.35,
          });
        }
      }
    } else if (this.waveEvent.type === 'sky_treasure') {
      this.eventRainTimer -= dt;
      if (this.eventRainTimer <= 0) {
        this.eventRainTimer = 4.2;
        if (this.buffDrops.length < 4) {
          const rx = Math.max(ARENA_MIN_X + 120, Math.min(ARENA_MAX_X - 120, this.cameraX + 120 + Math.random() * (ARENA_WIDTH - 240)));
          this.spawnRandomBuffDrop(rx, undefined, Math.min(WORLD_MAX_Y - 120, (p1?.y ?? 200) + 420));
        }
      }
    }
  }

  private detonateCauldronBomb(p: Projectile, owner: FighterEntity | null): void {
    const blastRadius = Math.max(128, p.radius * 3.1);
    this.spawnXianxiaSpellBurst(p.x, p.z, p.y, 'fire', '#EA580C', '#FEF08A', 28);
    this.spawnRingBurst(p.x, p.z, p.y, '#F97316', blastRadius);
    this.addCameraShake(12);
    this.damageStructuresInRadius(p.x, p.z, p.y, blastRadius * 1.05, p.damage, p.structureDmgMult ?? 2.6);
    if (!this.isDemoMode) soundEngine.playWallBounce();

    for (const target of this.fighters) {
      if (target.team === p.ownerTeam || target.state === 'KO' || target.invulnTimer > 0) continue;
      if (p.hitUids.includes(target.uid)) continue;
      const d = Math.hypot(target.x - p.x, (target.z - p.z) * 1.35, target.y + 38 - p.y);
      if (d < blastRadius) {
        p.hitUids.push(target.uid);
        this.applyHit({
          attacker: owner,
          target,
          damage: Math.round(p.damage * (d < blastRadius * 0.55 ? 1.0 : 0.72)),
          kbX: (target.x >= p.x ? 1 : -1) * p.knockbackX,
          kbY: p.knockbackY,
          guardDmg: 52,
          hitstop: 0.052,
          isHeavy: true,
          weaponType: 'crate',
          isOtgHit: target.state === 'KNOCKDOWN',
        });
      }
    }
  }

  private updateProjectiles(dt: number): void {
    // Hard cap active projectiles so intense bullet curtains stay silky smooth
    while (this.projectiles.length > MAX_PROJECTILES) {
      const trimIdx = this.projectiles.findIndex(
        (pr) => pr.kind !== 'ice_pillar' && pr.kind !== 'thunder_bolt' && pr.kind !== 'celestial_beam'
      );
      this.projectiles.splice(trimIdx >= 0 ? trimIdx : 0, 1);
    }

    const activeStructures = this.getActiveStructures();

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      const owner = this.fighters.find((f) => f.uid === p.ownerUid) ?? null;

      // Returning Bagua Chakram steering (flies out, reverses back to caster, hits on both passes!)
      if (p.kind === 'chakram') {
        if (!p.returning) {
          p.returnTimer = (p.returnTimer ?? 0.44) - dt;
          if (p.returnTimer <= 0) {
            p.returning = true;
            p.hitUids = [];
          }
        } else if (owner && owner.state !== 'KO') {
          const dx = owner.x - p.x;
          const dz = owner.z - p.z;
          const dy = owner.y + 46 - p.y;
          const dist = Math.max(1, Math.hypot(dx, dz, dy));
          if (dist < 46) {
            this.projectiles.splice(i, 1);
            continue;
          }
          const spd = 840;
          p.vx += ((dx / dist) * spd - p.vx) * Math.min(1, dt * 10);
          p.vz += ((dz / dist) * spd * 0.7 - p.vz) * Math.min(1, dt * 10);
          p.vy += ((dy / dist) * spd - p.vy) * Math.min(1, dt * 10);
        }
      }

      // Gravity arc for explosive molten cauldron cannonballs
      if (p.kind === 'cauldron_bomb') {
        p.vy -= GRAVITY * 0.52 * dt;
      }

      // 3D Auto-Homing Steering (自动追踪飞剑/仙术 — curves in X, Z, and Sky Altitude Y!)
      if (
        p.homing &&
        p.kind !== 'ice_pillar' &&
        p.kind !== 'thunder_bolt' &&
        p.kind !== 'celestial_beam' &&
        p.kind !== 'meteor' &&
        p.kind !== 'chakram' &&
        p.kind !== 'cauldron_bomb'
      ) {
        let bestTarget: FighterEntity | null = null;
        let bestDist = Infinity;
        for (const cand of this.fighters) {
          if (cand.team === p.ownerTeam || cand.state === 'KO') continue;
          if (p.hitUids.includes(cand.uid)) continue;
          const d = Math.hypot(cand.x - p.x, (cand.z - p.z) * 1.4, cand.y + 42 - p.y);
          if (d < bestDist) {
            bestDist = d;
            bestTarget = cand;
          }
        }
        if (bestTarget && bestDist > 12) {
          const curSpeed = Math.max(540, Math.hypot(p.vx, p.vz, p.vy));
          const desVx = ((bestTarget.x - p.x) / bestDist) * curSpeed;
          const desVz = ((bestTarget.z - p.z) / bestDist) * curSpeed * 0.72;
          const desVy = ((bestTarget.y + 44 - p.y) / bestDist) * curSpeed;
          const turn = Math.min(1, dt * (p.reflected ? 11.0 : 8.2));
          p.vx += (desVx - p.vx) * turn;
          p.vz += (desVz - p.vz) * turn;
          p.vy += (desVy - p.vy) * turn;
        }
      }

      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y += p.vy * dt;

      if (p.kind !== 'ice_pillar') {
        const trailKind: Particle['kind'] = p.reflected
          ? 'rune'
          : p.kind === 'celestial_beam' || p.kind === 'thunder_orb' || p.kind === 'thunder_bolt'
            ? 'bolt_arc'
            : p.kind === 'meteor' || p.kind === 'fireball' || p.kind === 'cauldron_bomb'
              ? this.frameCount % 3 === 0
                ? 'petal'
                : 'flame'
              : p.kind === 'ice_shard'
                ? 'shard'
                : p.kind === 'chakram'
                  ? 'rune'
                  : 'sword_mote';
        if (this.particles.length > 340) this.particles.shift();
        this.particles.push({
          x: p.x + (Math.random() - 0.5) * 14,
          z: p.z,
          y: p.y + (Math.random() - 0.5) * 14,
          vx: -p.vx * 0.14 + (Math.random() - 0.5) * 65,
          vz: (Math.random() - 0.5) * 28,
          vy: -p.vy * 0.1 + (Math.random() - 0.5) * 55 + 25,
          size: p.kind === 'celestial_beam' || p.kind === 'meteor' || p.kind === 'cauldron_bomb' ? 10 + Math.random() * 7 : p.reflected ? 8 + Math.random() * 6 : 6 + Math.random() * 6,
          color: p.reflected ? '#FEF08A' : this.frameCount % 2 === 0 ? p.color : p.accent,
          alpha: 0.92,
          life: 0.28 + Math.random() * 0.14,
          maxLife: 0.42,
          gravity: p.kind === 'fireball' || p.kind === 'meteor' || p.kind === 'cauldron_bomb' ? -80 : 40,
          kind: trailKind,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 10,
        });
      }

      let remove =
        p.life <= 0 ||
        p.x < ARENA_MIN_X - 100 ||
        p.x > ARENA_MAX_X + 100 ||
        p.y < -40 ||
        p.y > WORLD_MAX_Y + 240;

      // Cauldron Bomb floor impact detonation!
      if (!remove && p.kind === 'cauldron_bomb') {
        const flY = this.getFloorHeightAt(p.x, p.z, p.y + 12);
        if (p.y <= flY + 14) {
          p.y = flY + 14;
          this.detonateCauldronBomb(p, owner);
          remove = true;
        }
      }

      // Meteor ground impact detonation!
      if (!remove && p.kind === 'meteor') {
        const flY = this.getFloorHeightAt(p.x, p.z, p.y + 12);
        if (p.y <= flY + 14) {
          this.spawnXianxiaSpellBurst(p.x, p.z, flY + 24, 'fire', '#F97316', '#FEF08A', 28);
          this.spawnRingBurst(p.x, p.z, flY + 16, '#F59E0B', 130);
          this.damageStructuresInRadius(p.x, p.z, flY + 24, 150, p.damage, p.structureDmgMult ?? 2.2);
          this.addCameraShake(12);
          if (!this.isDemoMode) soundEngine.playWallBounce();
          for (const target of this.fighters) {
            if (target.team === p.ownerTeam || target.state === 'KO' || target.invulnTimer > 0) continue;
            const d = Math.hypot(target.x - p.x, (target.z - p.z) * 1.4, target.y - flY);
            if (d < 135) {
              this.applyHit({
                attacker: owner,
                target,
                damage: p.damage,
                kbX: (target.x >= p.x ? 1 : -1) * p.knockbackX,
                kbY: p.knockbackY,
                guardDmg: 48,
                hitstop: 0.055,
                isHeavy: true,
                weaponType: null,
                isOtgHit: target.state === 'KNOCKDOWN',
              });
            }
          }
          remove = true;
        }
      }

      // Destructible Arena Structure Impact Check (projectiles chip & shatter buildings and sky cloud platforms!)
      if (!remove && p.kind !== 'ice_pillar' && p.kind !== 'thunder_bolt') {
        for (let si = 0; si < activeStructures.length; si++) {
          const s = activeStructures[si];
          const st = this.structureStates.get(s.id);
          if (!st || st.destroyed) continue;
          const hitKey = `st_${s.id}`;
          if (p.hitUids.includes(hitKey)) continue;

          const inX = p.x >= s.x - p.radius * 0.5 && p.x <= s.x + s.width + p.radius * 0.5;
          const inZ = p.z >= s.zMin - 24 && p.z <= s.zMax + 24;
          const inY = s.isOneWay
            ? Math.abs(p.y - s.height) <= 28 + p.radius * 0.4
            : p.y >= (s.baseHeight ?? 0) - 10 && p.y <= s.height + p.radius * 0.45;

          if (inX && inZ && inY) {
            p.hitUids.push(hitKey);
            if (p.kind === 'cauldron_bomb') {
              this.detonateCauldronBomb(p, owner);
              remove = true;
              break;
            }
            this.damageStructure(s, p.damage, p.x, p.z, p.y, p.structureDmgMult ?? 1.0);
            if (!p.pierce && !s.isOneWay) {
              this.spawnSparkBurst(p.x, p.z, p.y, p.color, 12);
              remove = true;
              break;
            }
          }
        }
      }

      if (!remove) {
        for (const target of this.fighters) {
          if (target.team === p.ownerTeam || target.state === 'KO') continue;
          if (target.invulnTimer > 0 || p.hitUids.includes(target.uid)) continue;
          if (target.state === 'KNOCKDOWN' && (!p.hitOtg || !target.otgVulnerable)) continue;

          const hitZ =
            p.kind === 'wind_slash' ||
            p.kind === 'ice_pillar' ||
            p.kind === 'thunder_bolt' ||
            p.kind === 'celestial_beam' ||
            p.kind === 'chakram'
              ? 62
              : 44;
          const hitY = p.kind === 'thunder_bolt' ? 160 : p.radius + 48;
          if (
            Math.abs(target.x - p.x) < p.radius + 28 &&
            Math.abs(target.z - p.z) < hitZ &&
            Math.abs(target.y + 38 - p.y) < hitY
          ) {
            // Defend vs Projectile -> Absorb & Rebound right back with 1.6x Auto-Homing!
            if (
              target.state === 'DEFEND' &&
              p.kind !== 'ice_pillar' &&
              p.kind !== 'thunder_bolt' &&
              p.kind !== 'celestial_beam'
            ) {
              p.ownerUid = target.uid;
              p.ownerTeam = target.team;
              p.hitUids = [];
              p.homing = true;
              p.reflected = true;
              p.returning = false;
              p.damage = Math.round(p.damage * 1.6);
              p.life = Math.max(p.life, 1.45);
              p.color = '#FDE047';
              p.accent = '#FEF9C3';
              p.vx = -p.vx * 1.25;
              p.vy = -p.vy * 0.5;
              target.mp = Math.min(target.maxMp, target.mp + 15);
              if (target.awakenTimer <= 0) {
                target.awakenGauge = Math.min(100, target.awakenGauge + 14);
              }
              const gain = Math.round(p.damage * 0.45);
              target.absorbEnergy = Math.min(target.maxAbsorbEnergy, target.absorbEnergy + gain);
              this.hitstopTimer = Math.max(this.hitstopTimer, 0.055);
              this.addCameraShake(7);
              this.spawnRingBurst(p.x, p.z, p.y, '#FDE047', 74);
              this.spawnSparkBurst(p.x, p.z, p.y, '#FFFFFF', 18);
              this.spawnCallout('乾坤反弹!', target.x, target.z - target.y - 96, '#FDE047', 1.3);
              this.recordFx({ k: 'reflect', x: p.x, z: p.z, y: p.y, txt: '乾坤反弹!' });
              if (!this.isDemoMode) soundEngine.playGuardBreak();
              break;
            }

            if (p.kind === 'cauldron_bomb') {
              this.detonateCauldronBomb(p, owner);
              remove = true;
              break;
            }

            p.hitUids.push(target.uid);
            this.applyHit({
              attacker: owner,
              target,
              damage: p.damage,
              kbX: (p.vx !== 0 ? Math.sign(p.vx) : target.x >= p.x ? 1 : -1) * p.knockbackX,
              kbY: p.knockbackY,
              guardDmg:
                p.kind === 'celestial_beam'
                  ? 55
                  : p.kind === 'thunder_orb'
                    ? 42
                    : 26,
              hitstop: p.kind === 'celestial_beam' ? 0.062 : 0.044,
              isHeavy: p.kind === 'celestial_beam' || p.kind === 'thunder_orb' || p.kind === 'meteor' || p.damage >= 42,
              weaponType: null,
              isOtgHit: target.state === 'KNOCKDOWN',
            });
            if (!p.pierce) {
              const hitElem: SpellScreenEffect['element'] = p.reflected
                ? 'gold'
                : p.kind === 'fireball' || p.kind === 'meteor'
                  ? 'fire'
                  : p.kind === 'ice_shard'
                    ? 'ice'
                    : p.kind === 'thunder_bolt' || p.kind === 'thunder_orb'
                      ? 'thunder'
                      : 'wind';
              this.spawnXianxiaSpellBurst(p.x, p.z, p.y, hitElem, p.color, p.accent, 20);
              this.addCameraShake(8);
              remove = true;
              break;
            } else {
              this.spawnRingBurst(p.x, p.z, p.y, p.color, 58);
              this.addCameraShake(6);
            }
          }
        }
      }

      if (remove) {
        this.projectiles.splice(i, 1);
      }
    }

    // Resolve Mid-Air Opposing Wave Clash Cancellation & Explosions!
    this.resolveProjectileClashes();
  }

  private checkMatchConditions(): void {
    const team0Alive = this.fighters.some((f) => f.team === 0 && f.state !== 'KO');
    const team1Alive = this.fighters.some((f) => f.team === 1 && f.state !== 'KO');

    if (this.isDemoMode) {
      if (!team0Alive || !team1Alive) {
        this.startDemoAttract();
      }
      return;
    }

    if (this.mode === 'SURVIVAL') {
      if (!team0Alive) {
        this.phase = 'MATCH_OVER';
        this.winnerTeam = 1;
        this.winnerText = `止步第 ${this.wave} 波`;
        this.saveBestWave(Math.max(this.stats.wavesCleared, this.wave - 1));
        return;
      }
      if (!team1Alive) {
        this.stats.wavesCleared = this.wave;
        this.saveBestWave(this.wave);
        // Clearing a wave guarantees at least 1 cultivation breakthrough upgrade pick!
        if (this.upgradePoints <= 0) this.upgradePoints = 1;
        this.phase = 'WAVE_CLEAR';
        this.transitionTimer = 1.25;
        this.setBanner(`第 ${this.wave} 关大捷 · 即将破境升级!`, 1.2);
        soundEngine.playWaveClear();
      }
      return;
    }

    // VERSUS (P2P or LOCAL_VS): Best of 3 rounds
    let roundWinner: 0 | 1 | null = null;
    if (!team1Alive) roundWinner = 0;
    else if (!team0Alive) roundWinner = 1;
    else if (this.matchTimer <= 0) {
      const p1 = this.fighters.find((f) => f.team === 0);
      const p2 = this.fighters.find((f) => f.team === 1);
      const r1 = p1 ? p1.hp / p1.maxHp : 0;
      const r2 = p2 ? p2.hp / p2.maxHp : 0;
      roundWinner = r1 >= r2 ? 0 : 1;
    }

    if (roundWinner !== null) {
      if (roundWinner === 0) this.p1RoundsWon++;
      else this.p2RoundsWon++;

      if (this.p1RoundsWon >= 2 || this.p2RoundsWon >= 2) {
        this.phase = 'MATCH_OVER';
        this.winnerTeam = roundWinner;
        const winFighter = this.fighters.find((f) => f.team === roundWinner);
        this.winnerText =
          roundWinner === 0
            ? `P1 ${winFighter?.name ?? ''} 获胜!`
            : `P2 ${winFighter?.name ?? ''} 获胜!`;
        soundEngine.playWaveClear();
      } else {
        this.phase = 'ROUND_END';
        this.transitionTimer = 2.2;
        this.setBanner(roundWinner === 0 ? 'P1 拿下本局!' : 'P2 拿下本局!', 2.1);
      }
    }
  }

  private addCameraShake(amount: number): void {
    this.shakeIntensity = Math.min(26, Math.max(this.shakeIntensity, amount));
  }

  private getElementForFighter(id: FighterId): SpellScreenEffect['element'] {
    if (id === 'blaze') return 'fire';
    if (id === 'frost') return 'ice';
    if (id === 'zephyr') return 'wind';
    return 'thunder';
  }

  private triggerSpellCinematic(
    caster: FighterEntity,
    skillName: string,
    element: SpellScreenEffect['element'],
    intensity: number,
    freezeSec: number,
    shakeAmount: number
  ): void {
    const profile = FIGHTER_ROSTER[caster.fighterId];
    const primaryColor =
      element === 'gold'
        ? '#F59E0B'
        : element === 'thunder'
          ? '#FACC15'
          : profile.palette.primary;
    const accentColor =
      element === 'gold'
        ? '#FEF9C3'
        : element === 'thunder'
          ? '#FEF08A'
          : profile.palette.accent;

    // 1. Lavish multi-layered Xianxia world-space particle fountain
    const count = Math.round(28 + intensity * 26);
    this.spawnXianxiaSpellBurst(
      caster.x,
      caster.z,
      caster.y + 46,
      element,
      primaryColor,
      accentColor,
      count
    );

    // 2. Skip screen-level hitstop/flash during background title attract demo
    if (this.isDemoMode) return;

    // 3. Brief time-freeze feedback + punchy directional camera shake
    this.hitstopTimer = Math.max(this.hitstopTimer, freezeSec);
    this.addCameraShake(shakeAmount);

    // 4. Full-screen Xianxia spell spectacle (Player spells, Boss spells, or P2P duels)
    if (caster.team === 0 || caster.isBoss || this.mode === 'P2P') {
      const dur = 0.42 + intensity * 0.28;
      this.spellScreenFx = {
        id: nextId('sfx'),
        fighterId: caster.fighterId,
        skillName,
        element,
        primaryColor,
        accentColor,
        originX: caster.x,
        originZ: caster.z,
        originY: caster.y + 48,
        intensity,
        life: dur,
        maxLife: dur,
        freezeFlash: Math.max(0.08, freezeSec * 1.45),
      };
    }
  }

  private spawnXianxiaSpellBurst(
    x: number,
    z: number,
    y: number,
    element: SpellScreenEffect['element'],
    primaryColor: string,
    accentColor: string,
    count: number
  ): void {
    // Double concentric shockwave rings for crisp spatial pop
    this.spawnRingBurst(x, z, y, primaryColor, 118);
    this.spawnRingBurst(x, z, y, accentColor, 74);

    for (let i = 0; i < count; i++) {
      if (this.particles.length > 360) this.particles.shift();
      const ang = (i / Math.max(1, count)) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const spd = 130 + Math.random() * 420;
      const roll = Math.random();
      let kind: Particle['kind'] = 'spark';
      let gravity = 240;
      let size = 5 + Math.random() * 7;

      if (element === 'fire') {
        kind = roll < 0.36 ? 'petal' : roll < 0.72 ? 'flame' : roll < 0.88 ? 'rune' : 'spark';
        gravity = kind === 'flame' || kind === 'petal' ? -130 : 320;
        size = kind === 'flame' ? 8 + Math.random() * 10 : 6 + Math.random() * 7;
      } else if (element === 'ice') {
        kind = roll < 0.45 ? 'shard' : roll < 0.75 ? 'sword_mote' : roll < 0.9 ? 'rune' : 'spark';
        gravity = 90;
        size = 6 + Math.random() * 8;
      } else if (element === 'wind') {
        kind = roll < 0.45 ? 'sword_mote' : roll < 0.8 ? 'petal' : 'rune';
        gravity = -70;
        size = 6 + Math.random() * 8;
      } else if (element === 'thunder') {
        kind = roll < 0.48 ? 'bolt_arc' : roll < 0.76 ? 'rune' : 'spark';
        gravity = 40;
        size = 8 + Math.random() * 9;
      } else {
        // Gold (Shukuchi teleport / Bagua rebound)
        kind = roll < 0.4 ? 'rune' : roll < 0.75 ? 'sword_mote' : 'bolt_arc';
        gravity = -40;
        size = 7 + Math.random() * 8;
      }

      const life = 0.28 + Math.random() * 0.34;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 26,
        z: z + (Math.random() - 0.5) * 18,
        y: y + (Math.random() - 0.5) * 26,
        vx: Math.cos(ang) * spd,
        vz: (Math.random() - 0.5) * 85,
        vy: Math.sin(ang) * spd + (element === 'fire' ? 120 : 60),
        size,
        color: roll < 0.45 ? primaryColor : roll < 0.82 ? accentColor : '#FFFFFF',
        alpha: 1,
        life,
        maxLife: life,
        gravity,
        kind,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 14,
      });
    }
  }

  private spawnSparkBurst(x: number, z: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length > 360) this.particles.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = 120 + Math.random() * 340;
      this.particles.push({
        x,
        z,
        y,
        vx: Math.cos(ang) * spd,
        vz: (Math.random() - 0.5) * 60,
        vy: Math.sin(ang) * spd + 80,
        size: 3 + Math.random() * 5,
        color,
        alpha: 1,
        life: 0.18 + Math.random() * 0.22,
        maxLife: 0.4,
        gravity: 900,
        kind: 'spark',
      });
    }
  }

  private spawnDustBurst(x: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length > 180) this.particles.shift();
      this.particles.push({
        x: x + (Math.random() - 0.5) * 28,
        z: z + (Math.random() - 0.5) * 10,
        y: 4,
        vx: (Math.random() - 0.5) * 130,
        vz: (Math.random() - 0.5) * 30,
        vy: 30 + Math.random() * 75,
        size: 6 + Math.random() * 9,
        color: '#94A3B8',
        alpha: 0.5,
        life: 0.25 + Math.random() * 0.2,
        maxLife: 0.45,
        gravity: 120,
        kind: 'dust',
      });
    }
  }

  private spawnRingBurst(x: number, z: number, y: number, color: string, maxSize: number): void {
    this.particles.push({
      x,
      z,
      y,
      vx: 0,
      vz: 0,
      vy: 0,
      size: maxSize,
      color,
      alpha: 0.9,
      life: 0.22,
      maxLife: 0.22,
      gravity: 0,
      kind: 'ring',
    });
  }

  private spawnPlusBurst(x: number, z: number, y: number, color: string): void {
    for (let i = 0; i < 8; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 44,
        z,
        y: y + (Math.random() - 0.5) * 30,
        vx: (Math.random() - 0.5) * 30,
        vz: 0,
        vy: 70 + Math.random() * 60,
        size: 7,
        color,
        alpha: 1,
        life: 0.55,
        maxLife: 0.55,
        gravity: -20,
        kind: 'plus',
      });
    }
  }

  private spawnCallout(
    text: string,
    x: number,
    y: number,
    color: string,
    scale = 1,
    subtext?: string
  ): void {
    if (this.callouts.length > 16) this.callouts.shift();
    this.callouts.push({
      id: nextId('co'),
      text,
      subtext,
      x,
      y,
      vy: -55,
      color,
      scale,
      life: 0.85,
      maxLife: 0.85,
    });
  }

  private updateParticlesAndVfx(dt: number): void {
    if (this.spellScreenFx) {
      this.spellScreenFx.life -= dt;
      if (this.spellScreenFx.life <= 0) {
        this.spellScreenFx = null;
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.vy -= pt.gravity * dt;
      pt.x += pt.vx * dt;
      pt.z += pt.vz * dt;
      pt.y = Math.max(0, pt.y + pt.vy * dt);
      if (pt.rot !== undefined && pt.vrot !== undefined) {
        pt.rot += pt.vrot * dt;
      }
      pt.alpha = Math.max(0, pt.life / pt.maxLife);
    }

    for (let i = this.slashArcs.length - 1; i >= 0; i--) {
      const s = this.slashArcs[i];
      s.life -= dt;
      if (s.life <= 0) this.slashArcs.splice(i, 1);
    }

    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.life -= dt;
      c.y += c.vy * dt;
      c.vy *= 0.94;
      if (c.life <= 0) this.callouts.splice(i, 1);
    }
  }

  private recordFx(fx: P2PEventFx): void {
    if (this.mode === 'P2P' && !this.isP2PGuest) {
      this.pendingFx.push(fx);
    }
  }

  // Export authoritative compact snapshot for P2P Guest
  public exportP2PState(): P2PStatePacket {
    const fx = this.pendingFx.slice();
    this.pendingFx.length = 0;
    return {
      t: 'st',
      f: this.frameCount,
      ph: this.phase,
      rd: this.round,
      r1: this.p1RoundsWon,
      r2: this.p2RoundsWon,
      tm: Math.round(this.matchTimer * 10) / 10,
      wt: this.winnerTeam,
      wtx: this.winnerText,
      sbr: this.stageBuffCooldown <= 0,
      ft: this.fighters.map((f) => ({
        u: f.uid,
        s: f.slot,
        tm: f.team,
        id: f.fighterId,
        x: Math.round(f.x),
        z: Math.round(f.z),
        y: Math.round(f.y),
        vx: Math.round(f.vx),
        vz: Math.round(f.vz),
        vy: Math.round(f.vy),
        fc: f.facing,
        hp: Math.round(f.hp),
        dhp: Math.round(f.displayHp),
        mp: Math.round(f.mp),
        gd: Math.round(f.guard),
        st: f.state,
        stt: Math.round(f.stateTimer * 100) / 100,
        std: Math.round(f.stateDuration * 100) / 100,
        cb: f.comboCount,
        cd: Math.round(f.comboDamage),
        cr: Math.round(Math.max(0, Math.min(1, f.comboResetTimer / 1.9)) * 100) / 100,
        lch: f.lastComboHits,
        lcd: Math.round(f.lastComboDamage),
        cft: Math.round(f.comboFinishTimer * 100) / 100,
        hf: Math.round(f.hitFlashTimer * 100) / 100,
        iv: Math.round(f.invulnTimer * 100) / 100,
        sa: Math.round(f.superArmorTimer * 100) / 100,
        otg: f.otgVulnerable,
        wp: f.weapon,
        ab: f.activeBuff
          ? {
              type: f.activeBuff.type,
              remaining: Math.round(f.activeBuff.remaining * 10) / 10,
              maxDuration: f.activeBuff.maxDuration,
            }
          : null,
      })),
      it: this.items.map((it) => ({
        id: it.id,
        tp: it.type,
        x: Math.round(it.x),
        z: Math.round(it.z),
        y: Math.round(it.y),
        rot: Math.round(it.rotation * 100) / 100,
        st: it.state,
        du: it.durability,
      })),
      bf: this.buffDrops.map((b) => ({
        id: b.id,
        tp: b.type,
        x: Math.round(b.x),
        z: Math.round(b.z),
        y: Math.round(b.y),
      })),
      pr: this.projectiles.map((p) => ({
        id: p.id,
        kd: p.kind,
        x: Math.round(p.x),
        z: Math.round(p.z),
        y: Math.round(p.y),
        vx: Math.round(p.vx),
        r: p.radius,
        c: p.color,
        ac: p.accent,
      })),
      ds: Array.from(this.structureStates.values())
        .filter((s) => s.destroyed)
        .map((s) => s.id),
      fx,
    };
  }

  // Apply authoritative host packet on Guest client + replay impact SFX & particles locally!
  public applyP2PState(pkt: P2PStatePacket): void {
    this.phase = pkt.ph;
    this.round = pkt.rd;
    this.p1RoundsWon = pkt.r1;
    this.p2RoundsWon = pkt.r2;
    this.matchTimer = pkt.tm;
    this.winnerTeam = pkt.wt;
    this.winnerText = pkt.wtx;
    if (pkt.sbr !== undefined) {
      this.stageBuffCooldown = pkt.sbr ? 0 : 1;
    }
    if (pkt.ds) {
      const brokenSet = new Set(pkt.ds);
      let count = 0;
      for (const [id, st] of this.structureStates.entries()) {
        st.destroyed = brokenSet.has(id);
        if (st.destroyed) {
          st.hp = 0;
          count++;
        }
      }
      this.structuresBroken = count;
    }

    const existingMap = new Map(this.fighters.map((f) => [f.uid, f]));
    this.fighters = pkt.ft.map((sf) => {
      const prev = existingMap.get(sf.u);
      const base =
        prev ??
        this.createFighter(sf.id, sf.s, sf.tm, sf.x, sf.z, sf.fc, true, false);
      base.uid = sf.u;
      base.x = prev ? prev.x + (sf.x - prev.x) * 0.65 : sf.x;
      base.z = prev ? prev.z + (sf.z - prev.z) * 0.65 : sf.z;
      base.y = sf.y;
      base.vx = sf.vx;
      base.vz = sf.vz;
      base.vy = sf.vy;
      base.facing = sf.fc;
      base.hp = sf.hp;
      base.displayHp = sf.dhp;
      base.mp = sf.mp;
      base.guard = sf.gd;
      base.state = sf.st;
      base.stateTimer = sf.stt;
      base.stateDuration = sf.std;
      base.comboCount = sf.cb;
      base.comboDamage = sf.cd;
      base.comboResetTimer = sf.cr * 1.9;
      base.lastComboHits = sf.lch;
      base.lastComboDamage = sf.lcd;
      base.comboFinishTimer = sf.cft;
      base.hitFlashTimer = sf.hf;
      base.invulnTimer = sf.iv;
      base.superArmorTimer = sf.sa;
      base.otgVulnerable = sf.otg;
      base.weapon = sf.wp;
      base.activeBuff = sf.ab ?? null;
      return base;
    });

    this.items = pkt.it.map((si) => ({
      id: si.id,
      type: si.tp,
      x: si.x,
      z: si.z,
      y: si.y,
      vx: 0,
      vz: 0,
      vy: 0,
      rotation: si.rot,
      vRot: 0,
      durability: si.du,
      maxDurability: WEAPON_SPECS[si.tp].durability,
      state: si.st,
      ownerUid: null,
      ownerTeam: null,
      returnTimer: 0,
      hitUids: [],
      lifeTimer: 20,
    }));

    this.buffDrops = (pkt.bf ?? []).map((sb) => ({
      id: sb.id,
      type: sb.tp,
      x: sb.x,
      z: sb.z,
      y: sb.y,
      vx: 0,
      vy: 0,
      lifeTimer: 15,
      bobPhase: performance.now() * 0.004,
    }));

    this.projectiles = pkt.pr.map((sp) => ({
      id: sp.id,
      kind: sp.kd,
      ownerUid: '',
      ownerTeam: 0,
      x: sp.x,
      z: sp.z,
      y: sp.y,
      vx: sp.vx,
      vz: 0,
      vy: 0,
      radius: sp.r,
      damage: 0,
      knockbackX: 0,
      knockbackY: 0,
      hitOtg: false,
      color: sp.c,
      accent: sp.ac,
      life: 1,
      maxLife: 1,
      pierce: false,
      hitUids: [],
    }));

    // Replay juicy FX & SFX on Guest side
    for (const fx of pkt.fx) {
      if (fx.k === 'hit_l') {
        this.spawnSparkBurst(fx.x, fx.z, fx.y, fx.c ?? '#FDE68A', 10);
        this.addCameraShake(4);
        soundEngine.playHitLight();
      } else if (fx.k === 'hit_h') {
        this.spawnSparkBurst(fx.x, fx.z, fx.y, fx.c ?? '#EF4444', 16);
        this.spawnRingBurst(fx.x, fx.z, fx.y, fx.c ?? '#EF4444', 52);
        this.addCameraShake(9);
        soundEngine.playHitHeavy();
      } else if (fx.k === 'slash') {
        this.spawnSparkBurst(fx.x, fx.z, fx.y, '#F8FAFC', 14);
        this.addCameraShake(6);
        soundEngine.playHitSlash();
      } else if (fx.k === 'bat') {
        this.spawnSparkBurst(fx.x, fx.z, fx.y, '#F59E0B', 18);
        this.addCameraShake(11);
        soundEngine.playHitBat();
      } else if (fx.k === 'block') {
        this.spawnSparkBurst(fx.x, fx.z, fx.y, '#38BDF8', 8);
        soundEngine.playBlock();
      } else if (fx.k === 'break') {
        this.spawnRingBurst(fx.x, fx.z, fx.y, '#F59E0B', 72);
        this.spawnCallout('破防!', fx.x, fx.z - fx.y - 40, '#F59E0B', 1.3);
        this.addCameraShake(11);
        soundEngine.playGuardBreak();
      } else if (fx.k === 'bounce') {
        this.spawnRingBurst(fx.x, fx.z, fx.y, '#F59E0B', 64);
        this.spawnCallout('墙面弹射!', fx.x, fx.z - fx.y - 60, '#F59E0B', 1.25);
        this.addCameraShake(10);
        soundEngine.playWallBounce();
      } else if (fx.k === 'ukemi') {
        this.spawnRingBurst(fx.x, fx.z, fx.y, '#38BDF8', 42);
        this.spawnCallout('受身!', fx.x, fx.z - 80, '#38BDF8', 1.1);
        soundEngine.playUkemi();
      } else if (fx.k === 'otg') {
        this.spawnCallout('倒地追击!', fx.x, fx.z - fx.y - 45, '#F59E0B', 1.25);
      } else if (fx.k === 'pickup') {
        soundEngine.playPickup();
      } else if (fx.k === 'drink') {
        this.spawnPlusBurst(fx.x, fx.z, fx.y, '#4ADE80');
        soundEngine.playDrink();
      } else if (fx.k === 'ko') {
        this.spawnRingBurst(fx.x, fx.z, fx.y, '#EF4444', 96);
        this.spawnCallout('K.O.!', fx.x, fx.z - fx.y - 50, '#EF4444', 1.6);
        this.addCameraShake(16);
        soundEngine.playKO();
      } else if (fx.k === 'skill') {
        const col = fx.c ?? '#F59E0B';
        const el: SpellScreenEffect['element'] =
          col === '#38BDF8' ? 'ice' : col === '#34D399' ? 'wind' : col === '#FACC15' ? 'thunder' : 'fire';
        this.spawnXianxiaSpellBurst(fx.x, fx.z, fx.y, el, col, '#FEF08A', 28);
        this.addCameraShake(10);
        this.spellScreenFx = {
          id: nextId('sfx'),
          fighterId: 'blaze',
          skillName: fx.txt ?? '九霄仙术',
          element: el,
          primaryColor: col,
          accentColor: '#FEF08A',
          originX: fx.x,
          originZ: fx.z,
          originY: fx.y,
          intensity: 0.9,
          life: 0.56,
          maxLife: 0.56,
          freezeFlash: 0.1,
        };
      } else if (fx.k === 'buff') {
        this.spawnRingBurst(fx.x, fx.z, fx.y, fx.c ?? '#F59E0B', 90);
        this.spawnCallout(fx.txt ?? '获得仙缘增益!', fx.x, fx.z - fx.y - 54, fx.c ?? '#F59E0B', 1.25);
        soundEngine.playDrink();
      } else if (fx.k === 'qinggong') {
        this.spawnRingBurst(fx.x, fx.z, fx.y, fx.c ?? '#6EE7B7', 54);
        soundEngine.playJump();
      } else if (fx.k === 'thunder') {
        this.spawnXianxiaSpellBurst(fx.x, fx.z, fx.y, 'thunder', '#FBBF24', '#FEF08A', 24);
        this.addCameraShake(12);
        soundEngine.playGuardBreak();
      } else if (fx.k === 'teleport') {
        this.spawnXianxiaSpellBurst(fx.x, fx.z, fx.y, 'gold', '#FDE047', '#FFFFFF', 22);
        this.addCameraShake(10);
        soundEngine.playJump();
      } else if (fx.k === 'reflect') {
        this.spawnXianxiaSpellBurst(fx.x, fx.z, fx.y, 'gold', '#F59E0B', '#FEF9C3', 32);
        this.addCameraShake(14);
        this.spellScreenFx = {
          id: nextId('sfx'),
          fighterId: 'titan',
          skillName: fx.txt ?? '乾坤反震',
          element: 'gold',
          primaryColor: '#F59E0B',
          accentColor: '#FEF9C3',
          originX: fx.x,
          originZ: fx.z,
          originY: fx.y,
          intensity: 1.05,
          life: 0.58,
          maxLife: 0.58,
          freezeFlash: 0.12,
        };
        soundEngine.playGuardBreak();
      } else if (fx.k === 'clash') {
        this.clashCount++;
        this.spawnRingBurst(fx.x, fx.z, fx.y, '#FFFFFF', 140);
        this.spawnXianxiaSpellBurst(fx.x, fx.z, fx.y, 'gold', '#FDE047', '#38BDF8', 26);
        this.spawnCallout(fx.txt ?? '灵波对轰!', fx.x, fx.z - fx.y - 46, '#FEF08A', 1.18);
        this.addCameraShake(11);
        soundEngine.playWallBounce();
      } else if (fx.k === 'awaken') {
        this.spawnRingBurst(fx.x, fx.z, fx.y, '#FDE047', 200);
        this.spawnXianxiaSpellBurst(fx.x, fx.z, fx.y, 'gold', '#F59E0B', '#FFFFFF', 40);
        this.addCameraShake(16);
        soundEngine.playWaveClear();
      } else if (fx.k === 'dash') {
        this.spawnRingBurst(fx.x, fx.z, fx.y, '#FDE047', 66);
        this.spawnSparkBurst(fx.x, fx.z, fx.y, fx.c ?? '#FEF08A', 12);
        soundEngine.playWhoosh(1.55);
      } else if (fx.k === 'shatter') {
        this.spawnDebrisBurst(fx.x, fx.z, fx.y, fx.c ?? '#78716C', '#FDE047', 24);
        this.spawnRingBurst(fx.x, fx.z, fx.y, '#F59E0B', 150);
        this.spawnCallout(`${fx.txt ?? '建筑'} 崩塌!`, fx.x, fx.z - fx.y - 34, '#F59E0B', 1.25);
        this.addCameraShake(14);
        soundEngine.playWallBounce();
      }
    }
  }

  private tickGuestSmoothing(dt: number): void {
    for (const f of this.fighters) {
      f.animTime += dt;
      f.x = Math.max(ARENA_MIN_X, Math.min(ARENA_MAX_X, f.x + f.vx * dt * 0.45));
      f.z = Math.max(ARENA_MIN_Z, Math.min(ARENA_MAX_Z, f.z + f.vz * dt * 0.45));
    }
  }

  private getStatusTag(f: FighterEntity): string | null {
    if (f.state === 'KO') return '道消身陨';
    if (f.awakenTimer > 0) return `法相真身 ${f.awakenTimer.toFixed(1)}s`;
    if (f.state === 'DASH') return '缩地闪身';
    if (f.state === 'DIZZY') return '破防眩晕';
    if (f.state === 'UKEMI') return '凌波受身';
    if (f.absorbEnergy >= 15) return `吸能蓄势 ${Math.round(f.absorbEnergy)}`;
    if (f.state === 'DEFEND') return '乾坤护盾';
    if (f.isHovering) return '御空悬停';
    if (f.invulnTimer > 0.25 && f.state !== 'KNOCKDOWN') return '护体无敌';
    if (f.state === 'KNOCKDOWN' && f.otgVulnerable) return '可受身 / 倒地';
    if (f.state === 'KNOCKDOWN') return '倒地保护';
    if (f.superArmorTimer > 0) return '金刚霸体';
    if (f.y > 260) return '九霄御空';
    return null;
  }

  private toHudFighter(f: FighterEntity): HudFighterSnapshot {
    const lockedEntity = f.lockedTargetUid
      ? this.fighters.find((e) => e.uid === f.lockedTargetUid && e.state !== 'KO') ?? null
      : null;
    const orbitCount = this.getUpgradeLevel(f, 'orbit_swords') * 2;
    const maxDashCd = f.awakenTimer > 0 ? 0.35 : 0.62;
    return {
      uid: f.uid,
      slot: f.slot,
      team: f.team,
      fighterId: f.fighterId,
      name: f.name,
      isBoss: f.isBoss,
      hp: Math.ceil(f.hp),
      maxHp: f.maxHp,
      displayHp: Math.ceil(f.displayHp),
      mp: Math.floor(f.mp),
      maxMp: f.maxMp,
      guard: Math.round(f.guard),
      maxGuard: f.maxGuard,
      state: f.state,
      comboCount: f.comboCount,
      comboDamage: Math.round(f.comboDamage),
      comboTimerRatio: Math.max(0, Math.min(1, f.comboResetTimer / 1.9)),
      lastComboHits: f.lastComboHits,
      lastComboDamage: Math.round(f.lastComboDamage),
      comboFinishTimer: f.comboFinishTimer,
      weapon: f.weapon ? { ...f.weapon } : null,
      activeBuff: f.activeBuff ? { ...f.activeBuff } : null,
      airJumpsLeft: Math.max(0, f.maxAirJumps - f.airJumpsUsed),
      maxAirJumps: f.maxAirJumps,
      airHoverRatio: Math.max(0, Math.min(1, f.airHoverEnergy / Math.max(0.1, f.maxAirHoverEnergy))),
      maxAirHoverSec: Number(f.maxAirHoverEnergy.toFixed(1)),
      absorbEnergy: Math.round(f.absorbEnergy),
      maxAbsorbEnergy: f.maxAbsorbEnergy,
      awakenGauge: Math.round(f.awakenGauge),
      awakenActive: f.awakenTimer > 0,
      awakenRatio: Math.max(0, Math.min(1, f.awakenTimer / Math.max(0.1, f.maxAwakenDuration))),
      orbitSwordCount: orbitCount,
      lockedTargetName: lockedEntity ? lockedEntity.name : null,
      altitude: Math.round(f.y),
      statusTag: this.getStatusTag(f),
      dashReady: f.dashCooldown <= 0,
      dashCooldownRatio: Math.max(0, Math.min(1, f.dashCooldown / maxDashCd)),
    };
  }

  public getHudSnapshot(): HudSnapshot {
    const p1 = this.fighters.find((f) => f.team === 0) ?? null;
    const livingEnemies = this.fighters.filter((f) => f.team === 1 && f.state !== 'KO');
    const p2 =
      livingEnemies.find((e) => e.isBoss) ??
      livingEnemies[0] ??
      this.fighters.find((f) => f.team === 1) ??
      null;

    return {
      mode: this.mode,
      localSubMode: this.localSubMode,
      phase: this.phase,
      stageId: this.stageId,
      wave: this.wave,
      round: this.round,
      p1RoundsWon: this.p1RoundsWon,
      p2RoundsWon: this.p2RoundsWon,
      timer: Math.ceil(this.matchTimer),
      remainingEnemies: livingEnemies.length,
      p1: p1 ? this.toHudFighter(p1) : null,
      p2: p2 ? this.toHudFighter(p2) : null,
      winnerText: this.winnerText,
      winnerTeam: this.winnerTeam,
      bannerText: this.phaseBanner,
      minimap: {
        worldWidth: WORLD_WIDTH,
        viewportWidth: ARENA_WIDTH,
        cameraX: Math.round(this.cameraX),
        cameraY: Math.round(this.cameraY),
        maxSkyY: WORLD_MAX_Y,
        stageBuffReady: this.stageBuffCooldown <= 0,
        structures: this.getActiveStructures().map((s) => ({
          x: s.x,
          width: s.width,
          y: s.height,
          isGrandStage: s.kind === 'grand_stage',
          isUpperDeck: s.kind === 'upper_deck',
          isCloud: s.kind === 'cloud_platform',
        })),
        fighters: this.fighters.map((f) => ({
          x: Math.round(f.x),
          y: Math.round(f.y),
          team: f.team,
          isBoss: f.isBoss,
          alive: f.state !== 'KO',
        })),
        items: this.items
          .filter((it) => it.state === 'GROUNDED')
          .map((it) => ({ x: Math.round(it.x), y: Math.round(it.y) })),
        buffs: this.buffDrops.map((b) => ({
          x: Math.round(b.x),
          y: Math.round(b.y),
          color: BUFF_SPECS[b.type].color,
        })),
      },
      stats: { ...this.stats },
      realmName: this.getRealmName(),
      cultivationLevel: this.cultivationLevel,
      upgradePoints: this.upgradePoints,
      upgradeLevels: { ...this.upgradeLevels },
      upgradeChoices: this.upgradeChoices ? [...this.upgradeChoices] : null,
      waveEvent: this.waveEvent ? { ...this.waveEvent } : null,
      clashCount: this.clashCount,
      structuresBroken: this.structuresBroken,
    };
  }
}
