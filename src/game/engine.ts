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
  SlashArc,
  SpellScreenEffect,
  StageId,
  UpgradeId,
  UpgradeSpec,
  WeaponType,
} from './types';

const BEST_WAVE_STORAGE_KEY = 'soul_brawl_best_wave';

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
  public particles: Particle[] = [];
  public slashArcs: SlashArc[] = [];
  public callouts: FloatingCallout[] = [];
  public stageBuffCooldown = 0;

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
    this.fighters = [
      this.createFighter('blaze', 0, 0, 1210, 612, 1, false, false),
      this.createFighter('zephyr', 1, 1, 1670, 612, -1, false, false),
    ];
    this.spawnItem('broadsword', 1440, 535);
    this.spawnItem('bat', 1360, 632);
    this.spawnItem('crate', 1560, 540);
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

    // Shuffle and pick up to 3 distinct Xianxia cultivation upgrades
    const pool = [...available];
    const picked: UpgradeSpec[] = [];
    while (picked.length < 3 && pool.length > 0) {
      const idx = Math.floor(Math.random() * pool.length);
      picked.push(pool.splice(idx, 1)[0]);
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

    const p1 = this.createFighter(this.p1FighterId, 0, 0, 1180, 616, 1, true, false, 1.15);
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
    this.particles = [];
    this.slashArcs = [];
    this.callouts = [];
    this.pendingFx = [];
    this.spellScreenFx = null;
    this.stageBuffCooldown = 0;
    this.buffSpawnTimer = 2.8;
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
      lockedTargetUid: null,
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
    action: 'SKILL_FWD' | 'SKILL_UP' | 'SKILL_DOWN' | 'REBOUND'
  ): void {
    if (this.phase !== 'FIGHT' || this.isDemoMode) return;
    const p1 = this.fighters.find((f) => f.team === 0 && f.state !== 'KO');
    if (!p1) return;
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
    this.tryExecuteSkill(p1, action);
  }

  private setupVersusRound(roundNum: number): void {
    this.round = roundNum;
    this.phase = 'FIGHT';
    this.matchTimer = 99;
    this.transitionTimer = 0;
    this.cameraX = (WORLD_WIDTH - ARENA_WIDTH) / 2;
    this.cameraY = 0;
    this.resetWorldArrays();

    const p2IsHuman = this.mode === 'P2P' || (this.mode === 'LOCAL_VS' && this.localSubMode === 'LOCAL_2P');
    const p1 = this.createFighter(this.p1FighterId, 0, 0, 1140, 616, 1, true, false);
    const p2 = this.createFighter(this.p2FighterId, 1, 1, 1740, 616, -1, p2IsHuman, false);
    this.fighters = [p1, p2];

    // Spawn classic Kunio-kun / LF2 starting props on the Grand Stage & courtyard!
    const pool: WeaponType[] = ['broadsword', 'bat', 'boomerang', 'crate'];
    const first = pool[Math.floor(Math.random() * pool.length)];
    const second = pool[(pool.indexOf(first) + 1 + Math.floor(Math.random() * 2)) % pool.length];
    this.spawnItem(first, 1440, 535); // right on top of the Grand Stage!
    this.spawnItem(second, 1440, 636); // courtyard center
    this.spawnItem('crate', 440, 515); // left platform
    this.spawnItem('bat', 2380, 515); // right building roof
    this.itemSpawnTimer = 5.5;

    this.setBanner(`ROUND ${roundNum} · FIGHT!`, 1.4);
  }

  private setupSurvivalWave(waveNum: number, fullResetP1: boolean): void {
    this.wave = waveNum;
    this.phase = 'FIGHT';
    this.matchTimer = 120;
    this.transitionTimer = 0;
    this.projectiles = [];
    this.slashArcs = [];

    let p1 = this.fighters.find((f) => f.team === 0);
    if (fullResetP1 || !p1) {
      this.resetWorldArrays();
      p1 = this.createFighter(this.p1FighterId, 0, 0, 1180, 616, 1, true, false, 1.15);
      this.cameraX = Math.max(0, Math.min(WORLD_WIDTH - ARENA_WIDTH, p1.x - ARENA_WIDTH * 0.42));
    } else {
      // Carry over P1 seamlessly in place (or softly nudge inside safe zone) with wave reward!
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
      this.setBanner(`WAVE ${waveNum} · BOSS 降临!`, 1.8);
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
      this.setBanner(`WAVE ${waveNum} · 迎战!`, 1.5);
    }

    this.fighters = [p1, ...enemies];

    // Drop weapons on the Grand Stage & nearby campus zones!
    const weapons: WeaponType[] = ['broadsword', 'bat', 'boomerang', 'crate'];
    this.spawnItem(weapons[waveNum % weapons.length], 1440, 535);
    this.spawnItem(weapons[(waveNum + 2) % weapons.length], Math.max(220, Math.min(WORLD_WIDTH - 220, anchorX + 260)), 625);
    if (waveNum >= 2) {
      this.spawnItem('crate', 400, 515);
      this.spawnItem('bat', 2380, 515);
    }
    if (waveNum >= 3 && p1.hp < p1.maxHp * 0.72) {
      this.spawnItem('hp_potion', 1440, 575);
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

    // Periodic arena prop drops (LF2 brawl atmosphere!)
    this.itemSpawnTimer -= simDt;
    if (this.itemSpawnTimer <= 0) {
      this.itemSpawnTimer = this.mode === 'SURVIVAL' ? 6.2 : 7.5;
      if (this.items.length < 4) {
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

    const structures = STAGE_MAP[this.stageId].structures;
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
    this.updateProjectiles(simDt);
    this.updateCamera(simDt);
    this.checkMatchConditions();
  }

  public getStageBuffPadPos(): StageBuffPadGoal | null {
    if (this.stageBuffCooldown > 0) return null;
    const pad = STAGE_MAP[this.stageId].structures.find((s) => s.grantsBuffPad);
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
    // 1. Tick Stage Buff Pad recharge & claim check (Layer 2 Upper Stage!)
    if (this.stageBuffCooldown > 0) {
      this.stageBuffCooldown = Math.max(0, this.stageBuffCooldown - dt);
    } else {
      const padStruct = STAGE_MAP[this.stageId].structures.find((s) => s.grantsBuffPad);
      if (padStruct) {
        const padCx = padStruct.x + padStruct.width * 0.5;
        const padCz = (padStruct.zMin + padStruct.zMax) * 0.5;
        for (const f of this.fighters) {
          if (f.state === 'KO') continue;
          if (
            f.y >= padStruct.height - 14 &&
            Math.abs(f.x - padCx) < 76 &&
            Math.abs(f.z - padCz) < 36
          ) {
            const type: BuffType = BUFF_TYPES[Math.floor(Math.random() * BUFF_TYPES.length)];
            this.grantBuffToFighter(f, type, true);
            this.stageBuffCooldown = 11.5;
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
    const structures = STAGE_MAP[this.stageId].structures;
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

    // Passive MP, Guard regeneration & Active Buff tick (generous Xianxia灵力 recovery!)
    if (f.state !== 'KO') {
      const locked = this.findAutoLockTarget(f);
      f.lockedTargetUid = locked ? locked.uid : null;

      const furyBonus = f.activeBuff?.type === 'fury' ? 20 : 0;
      const spiritSeaBonus = this.getUpgradeLevel(f, 'spirit_sea') * 5.0;
      f.mp = Math.min(
        f.maxMp,
        f.mp + ((f.state === 'IDLE' ? 13.0 : 9.0) + furyBonus + spiritSeaBonus) * dt
      );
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
      (inp.defendPressed || inp.jumpPressed) &&
      (f.state === 'LAUNCHED' || f.state === 'KNOCKDOWN')
    ) {
      // Generous Ukemi trigger: either L (Defend) or K (Jump) rolls out safely!
      f.bufferedAction = 'UKEMI';
      f.bufferTimer = 0.28;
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

        // Allow combo cancel into next chain hit, aerial combo, Qinggong jump, or immortal skill!
        if (
          f.hitRegistered &&
          (f.state === 'ATTACK_1' ||
            f.state === 'ATTACK_2' ||
            f.state === 'ATTACK_3' ||
            f.state === 'JUMP_ATTACK') &&
          f.stateTimer >= f.stateDuration * 0.52
        ) {
          if (
            f.bufferedAction === 'SKILL_FWD' ||
            f.bufferedAction === 'SKILL_UP' ||
            f.bufferedAction === 'SKILL_DOWN'
          ) {
            this.tryExecuteSkill(f, f.bufferedAction);
            break;
          }
          if (f.state === 'JUMP_ATTACK') {
            if (f.bufferedAction === 'JUMP' && f.airJumpsUsed < f.maxAirJumps) {
              this.performQinggongAirJump(f, inp);
              break;
            }
            if (f.bufferedAction === 'ATTACK' && f.airComboCount < 3) {
              f.bufferedAction = null;
              f.airComboCount++;
              f.vy = Math.max(f.vy, 230);
              f.airHangTimer = 0.16;
              this.enterAttackState(f, 'JUMP_ATTACK', 0.27);
              if (!this.isDemoMode) soundEngine.playWhoosh(1.25 + f.airComboCount * 0.08);
              break;
            }
          } else if (f.bufferedAction === 'ATTACK') {
            this.startNextComboAttack(f, inp);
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
        const spdBuff = f.activeBuff?.type === 'spd' ? 1.24 : 1.0;
        const airSpeed = profile.moveSpeed * 1.04 * qgSpd * spdBuff;
        const maxAirVx = profile.runSpeed * 1.02 * qgSpd * spdBuff;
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

        // 0. Mid-Air Guard / Absorb Shield (空中亦可施展乾坤护盾吸收反弹!)
        if (inp.defend && !(f.weapon && WEAPON_SPECS[f.weapon.type].isHeavy)) {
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

        // 3. Multi-Hit Auto-Locked Aerial Sword Slash (空中自动锁敌连斩)
        if (f.bufferedAction === 'ATTACK') {
          f.bufferedAction = null;
          const lockT = this.findAutoLockTarget(f);
          if (lockT && !inp.left && !inp.right) {
            f.facing = lockT.x >= f.x ? 1 : -1;
          }
          f.airComboCount++;
          if (f.airComboCount <= 4) {
            f.vy = Math.max(f.vy, 240);
            f.airHangTimer = 0.22;
          }
          this.enterAttackState(f, 'JUMP_ATTACK', 0.27);
          if (!this.isDemoMode) soundEngine.playWhoosh(1.2);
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
    const carryHeavySlow =
      f.weapon && WEAPON_SPECS[f.weapon.type].isHeavy && f.fighterId !== 'titan' ? 0.72 : 1.0;

    // 1. Throw heavy crate or boomerang via SKILL_FWD if holding throwable, otherwise cast Skill
    if (
      f.bufferedAction === 'SKILL_FWD' ||
      f.bufferedAction === 'SKILL_UP' ||
      f.bufferedAction === 'SKILL_DOWN'
    ) {
      if (
        f.bufferedAction === 'SKILL_FWD' &&
        f.weapon &&
        (f.weapon.type === 'crate' || f.weapon.type === 'boomerang' || f.state === 'RUN')
      ) {
        f.bufferedAction = null;
        this.throwHeldWeapon(f);
        return;
      }
      if (this.tryExecuteSkill(f, f.bufferedAction)) {
        return;
      }
      f.bufferedAction = null;
    }

    // 2. Defend (cannot defend while carrying heavy crate)
    if (inp.defend && !(f.weapon && WEAPON_SPECS[f.weapon.type].isHeavy)) {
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
      f.vy = profile.jumpForce * carryHeavySlow * jumpMult;
      f.squashX = 0.82;
      f.squashY = 1.24;
      this.spawnDustBurst(f.x, f.z, 5);
      if (!this.isDemoMode) soundEngine.playJump();
      return;
    }

    // 4. Attack / Pickup / Throw Crate / OTG Ground Pursuit
    if (f.bufferedAction === 'ATTACK') {
      f.bufferedAction = null;

      // Carrying heavy crate -> attack throws it!
      if (f.weapon && WEAPON_SPECS[f.weapon.type].isHeavy) {
        this.throwHeldWeapon(f);
        return;
      }

      // Check nearby grounded item to pick up
      const nearbyItem = this.findNearestPickupItem(f);
      if (nearbyItem) {
        this.pickupItem(f, nearbyItem);
        return;
      }

      // Running attack (or throw weapon if running + holding boomerang)
      if (f.state === 'RUN') {
        if (f.weapon && f.weapon.type === 'boomerang') {
          this.throwHeldWeapon(f);
          return;
        }
        this.enterAttackState(f, 'RUN_ATTACK', 0.36);
        f.vx = f.facing * (profile.runSpeed * 1.15 * spdMult);
        if (!this.isDemoMode) soundEngine.playWhoosh(0.9);
        return;
      }

      // OTG Ground Pursuit if holding Down or enemy is knocked down right in front!
      const downedTarget = this.findNearbyDownedEnemy(f);
      if (downedTarget && (inp.down || Math.abs(downedTarget.x - f.x) < 92)) {
        f.facing = downedTarget.x >= f.x ? 1 : -1;
        this.enterAttackState(f, 'OTG_ATTACK', 0.34);
        if (!this.isDemoMode) soundEngine.playWhoosh(0.75);
        return;
      }

      this.startNextComboAttack(f, inp);
      return;
    }

    // 5. Movement: Double-tap Run or Walk
    const isRunning = f.state === 'RUN';
    if (inp.runTriggerDir !== 0 && carryHeavySlow > 0.8) {
      f.state = 'RUN';
      f.facing = inp.runTriggerDir;
      f.vx = inp.runTriggerDir * profile.runSpeed * spdMult;
      this.spawnDustBurst(f.x, f.z, 6);
      return;
    }

    const moveX = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    const moveZ = (inp.down ? 1 : 0) - (inp.up ? 1 : 0);

    if (isRunning) {
      // Continue running as long as holding same direction
      if (moveX === f.facing) {
        f.vx = f.facing * profile.runSpeed * carryHeavySlow * spdMult;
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
      f.vx = moveX * profile.moveSpeed * diag * carryHeavySlow * spdMult;
      f.vz = moveZ * profile.moveSpeed * 0.62 * diag * carryHeavySlow * spdMult;
    } else {
      f.state = 'IDLE';
      f.vx *= Math.pow(0.0008, dt);
      f.vz *= Math.pow(0.0008, dt);
    }
  }

  private startNextComboAttack(f: FighterEntity, inp: InputState): void {
    if (inp.left) f.facing = -1;
    else if (inp.right) f.facing = 1;
    else {
      // Auto-lock facing toward nearest enemy!
      const lockT = this.findAutoLockTarget(f);
      if (lockT) f.facing = lockT.x >= f.x ? 1 : -1;
    }

    const zephyrWeaponBoost = f.fighterId === 'zephyr' && f.weapon ? 0.86 : 1.0;
    const nextStep = f.comboWindowTimer > 0 ? (f.comboStep % 4) + 1 : 1;
    f.comboStep = nextStep;
    f.comboWindowTimer = 0.55;
    f.bufferedAction = null;

    const stateMap: Record<number, FighterActionState> = {
      1: 'ATTACK_1',
      2: 'ATTACK_2',
      3: 'ATTACK_3',
      4: 'ATTACK_4',
    };
    const durMap: Record<number, number> = {
      1: 0.24 * zephyrWeaponBoost,
      2: 0.25 * zephyrWeaponBoost,
      3: 0.30 * zephyrWeaponBoost,
      4: 0.42 * zephyrWeaponBoost,
    };

    this.enterAttackState(f, stateMap[nextStep], durMap[nextStep]);
    f.vx = f.facing * (nextStep === 4 ? 190 : 95);
    f.vz = 0;

    if (!this.isDemoMode) {
      soundEngine.playWhoosh(nextStep === 4 ? 0.82 : 1.0 + nextStep * 0.08);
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
    const mpCost = Math.max(6, Math.round(spec.mpCost * Math.max(0.35, 1 - hasteLv * 0.16)));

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
    const spellTitle = action === 'SKILL_UP' && target ? `缩地 · ${spec.name}` : spec.name;

    // Trigger crisp time-freeze hitstop, directional camera shake, full-screen Bagua/cut-in & lush Xianxia particles!
    if (action === 'SKILL_DOWN') {
      this.triggerSpellCinematic(f, spellTitle, elem, 1.18, 0.115, 16);
    } else if (action === 'SKILL_UP') {
      this.triggerSpellCinematic(f, spellTitle, target ? 'gold' : elem, 0.92, 0.075, 12);
    } else {
      this.triggerSpellCinematic(f, spellTitle, elem, 0.72, 0.055, 9);
    }

    this.spawnRingBurst(f.x, f.z, f.y + 38, profile.palette.aura, 64);
    this.spawnCallout(
      spellTitle,
      f.x,
      f.z - f.y - 96,
      profile.palette.accent,
      action === 'SKILL_DOWN' ? 1.18 : 0.98
    );
    this.recordFx({
      k: 'skill',
      x: f.x,
      z: f.z,
      y: f.y + 40,
      c: profile.palette.aura,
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
      const kind =
        f.fighterId === 'blaze' || f.fighterId === 'titan'
          ? 'fireball'
          : f.fighterId === 'frost'
            ? 'ice_shard'
            : 'wind_slash';
      const extraSwords = this.getUpgradeLevel(f, 'multi_sword');
      const totalShots = (f.fighterId === 'frost' ? 2 : 1) + extraSwords;
      const target = this.findAutoLockTarget(f);
      const speed = kind === 'ice_shard' ? 740 : kind === 'wind_slash' ? 680 : 640;

      for (let sIdx = 0; sIdx < totalShots; sIdx++) {
        const spreadOffset = (sIdx - (totalShots - 1) * 0.5) * 105;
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
          damage: Math.round(48 * profile.attackPower * swordMightMult * skyMult * atkBuffMultProj),
          knockbackX: 300,
          knockbackY: 230,
          hitOtg: true,
          color: profile.palette.primary,
          accent: profile.palette.accent,
          life: 1.65,
          maxLife: 1.65,
          pierce: kind === 'wind_slash',
          homing: true,
          hitUids: [],
        });
      }
      this.spawnXianxiaSpellBurst(
        f.x + f.facing * 52,
        f.z,
        f.y + 46,
        this.getElementForFighter(f.fighterId),
        profile.palette.primary,
        profile.palette.accent,
        24
      );
      this.addCameraShake(7);
      if (f.fighterId !== 'titan') return;
    }

    if (f.state === 'SKILL_DOWN') {
      // Auto-Locked Sky Ultimates — lock directly onto living enemies (up to 3 targets)!
      const targets = this.fighters
        .filter((e) => e.team !== f.team && e.state !== 'KO')
        .sort(
          (a, b) =>
            Math.hypot(a.x - f.x, a.y - f.y) - Math.hypot(b.x - f.x, b.y - f.y)
        )
        .slice(0, f.fighterId === 'titan' ? 3 : 2);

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
            hitUids: [],
          });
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
        // Auto-lock fire lotus explosion + thunder onto locked enemies!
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
        // Launch 3 homing emerald flying sword crescents!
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
    // Defender also gains a little comeback MP when taking hits (classic arcade fairness!)
    target.mp = Math.min(target.maxMp, target.mp + (isHeavy ? 6 : 3.5));

    // Combo & MP rewards for attacker
    if (attacker) {
      attacker.comboCount++;
      attacker.comboDamage += finalDmg;
      attacker.comboResetTimer = 1.9;
      if (attacker.comboCount >= 2) {
        attacker.comboFinishTimer = 0;
      }
      attacker.maxComboAchieved = Math.max(attacker.maxComboAchieved, attacker.comboCount);
      attacker.mp = Math.min(attacker.maxMp, attacker.mp + (isHeavy ? 10 : 6));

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
    const structures = STAGE_MAP[this.stageId].structures;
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
      const canHover =
        f.y > groundY + 12 &&
        f.state !== 'LAUNCHED' &&
        f.state !== 'KO' &&
        f.state !== 'HURT' &&
        f.state !== 'DIZZY' &&
        f.airHoverEnergy > 0;

      const wantsHover =
        canHover &&
        ((inp?.jump && f.vy <= 60) || f.state === 'DEFEND');

      if (wantsHover) {
        // 御空悬停 (True Xianxia Sky Levitation while holding K or guarding in mid-air!)
        f.isHovering = true;
        f.airHoverEnergy = Math.max(0, f.airHoverEnergy - dt);
        f.vy *= Math.pow(0.004, dt);
        if (f.vy < -14) f.vy = -14;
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
            color: '#A7F3D0',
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

  private updateProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;

      // 3D Auto-Homing Steering (自动追踪飞剑/仙术 — curves in X, Z, and Sky Altitude Y!)
      if (p.homing && p.kind !== 'ice_pillar' && p.kind !== 'thunder_bolt') {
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
          : p.kind === 'fireball'
            ? this.frameCount % 3 === 0
              ? 'petal'
              : 'flame'
            : p.kind === 'ice_shard'
              ? 'shard'
              : p.kind === 'thunder_bolt'
                ? 'bolt_arc'
                : 'sword_mote';
        if (this.particles.length > 340) this.particles.shift();
        this.particles.push({
          x: p.x + (Math.random() - 0.5) * 14,
          z: p.z,
          y: p.y + (Math.random() - 0.5) * 14,
          vx: -p.vx * 0.14 + (Math.random() - 0.5) * 65,
          vz: (Math.random() - 0.5) * 28,
          vy: -p.vy * 0.1 + (Math.random() - 0.5) * 55 + 25,
          size: p.reflected ? 8 + Math.random() * 6 : 6 + Math.random() * 6,
          color: p.reflected ? '#FEF08A' : this.frameCount % 2 === 0 ? p.color : p.accent,
          alpha: 0.92,
          life: 0.28 + Math.random() * 0.14,
          maxLife: 0.42,
          gravity: p.kind === 'fireball' ? -80 : 40,
          kind: trailKind,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 10,
        });
      }

      const owner = this.fighters.find((f) => f.uid === p.ownerUid) ?? null;
      let remove = p.life <= 0 || p.x < ARENA_MIN_X - 80 || p.x > ARENA_MAX_X + 80;

      if (!remove) {
        for (const target of this.fighters) {
          if (target.team === p.ownerTeam || target.state === 'KO') continue;
          if (target.invulnTimer > 0 || p.hitUids.includes(target.uid)) continue;
          if (target.state === 'KNOCKDOWN' && (!p.hitOtg || !target.otgVulnerable)) continue;

          const hitZ =
            p.kind === 'wind_slash' || p.kind === 'ice_pillar' || p.kind === 'thunder_bolt'
              ? 56
              : 42;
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
              p.kind !== 'thunder_bolt'
            ) {
              p.ownerUid = target.uid;
              p.ownerTeam = target.team;
              p.hitUids = [];
              p.homing = true;
              p.reflected = true;
              p.damage = Math.round(p.damage * 1.6);
              p.life = Math.max(p.life, 1.45);
              p.color = '#FDE047';
              p.accent = '#FEF9C3';
              p.vx = -p.vx * 1.25;
              p.vy = -p.vy * 0.5;
              target.mp = Math.min(target.maxMp, target.mp + 15);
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

            p.hitUids.push(target.uid);
            this.applyHit({
              attacker: owner,
              target,
              damage: p.damage,
              kbX: (p.vx !== 0 ? Math.sign(p.vx) : target.x >= p.x ? 1 : -1) * p.knockbackX,
              kbY: p.knockbackY,
              guardDmg: 30,
              hitstop: 0.048,
              isHeavy: true,
              weaponType: null,
              isOtgHit: target.state === 'KNOCKDOWN',
            });
            if (!p.pierce) {
              const hitElem: SpellScreenEffect['element'] = p.reflected
                ? 'gold'
                : p.kind === 'fireball'
                  ? 'fire'
                  : p.kind === 'ice_shard'
                    ? 'ice'
                    : p.kind === 'thunder_bolt'
                      ? 'thunder'
                      : 'wind';
              this.spawnXianxiaSpellBurst(p.x, p.z, p.y, hitElem, p.color, p.accent, 22);
              this.addCameraShake(9);
              remove = true;
              break;
            } else {
              this.spawnRingBurst(p.x, p.z, p.y, p.color, 64);
              this.addCameraShake(8);
            }
          }
        }
      }

      if (remove) {
        this.projectiles.splice(i, 1);
      }
    }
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
      lockedTargetName: lockedEntity ? lockedEntity.name : null,
      altitude: Math.round(f.y),
      statusTag: this.getStatusTag(f),
    };
  }

  public getHudSnapshot(): HudSnapshot {
    const p1 = this.fighters.find((f) => f.team === 0) ?? null;
    const livingEnemies = this.fighters.filter((f) => f.team === 1 && f.state !== 'KO');
    // Pick boss or highest-threat living enemy, else first enemy for P2 HUD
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
        structures: STAGE_MAP[this.stageId].structures.map((s) => ({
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
    };
  }
}
