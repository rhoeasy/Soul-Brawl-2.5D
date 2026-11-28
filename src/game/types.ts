export type GameMode = 'SURVIVAL' | 'P2P' | 'LOCAL_VS';

export type LocalSubMode = 'VS_AI' | 'LOCAL_2P';

export type GameScreen = 'TITLE_MENU' | 'CHARACTER_SELECT' | 'P2P_LOBBY' | 'PLAYING';

export type MatchPhase =
  | 'FIGHT'
  | 'PAUSED'
  | 'UPGRADE_PICK'
  | 'WAVE_CLEAR'
  | 'ROUND_END'
  | 'MATCH_OVER';

export type FighterId = 'blaze' | 'frost' | 'zephyr' | 'titan';

export type StageId = 'nekketsu' | 'rooftop' | 'dockyard' | 'temple';

export type WeaponType =
  | 'broadsword'
  | 'bat'
  | 'boomerang'
  | 'crate'
  | 'hp_potion'
  | 'mp_potion';

export type FighterActionState =
  | 'IDLE'
  | 'WALK'
  | 'RUN'
  | 'DASH'
  | 'JUMP'
  | 'DEFEND'
  | 'ATTACK_1'
  | 'ATTACK_2'
  | 'ATTACK_3'
  | 'ATTACK_4'
  | 'RUN_ATTACK'
  | 'JUMP_ATTACK'
  | 'OTG_ATTACK'
  | 'SKILL_FWD'
  | 'SKILL_UP'
  | 'SKILL_DOWN'
  | 'PICKUP'
  | 'THROW'
  | 'DRINK'
  | 'HURT'
  | 'DIZZY'
  | 'LAUNCHED'
  | 'KNOCKDOWN'
  | 'UKEMI'
  | 'KO';

export interface SkillSpec {
  key: 'fwd' | 'up' | 'down';
  name: string;
  command: string;
  shortcut: string;
  mpCost: number;
  description: string;
}

export interface FighterProfile {
  id: FighterId;
  name: string;
  codename: string;
  title: string;
  archetype: string;
  maxHp: number;
  maxMp: number;
  moveSpeed: number;
  runSpeed: number;
  jumpForce: number;
  attackPower: number;
  weight: number;
  weaponBonus: string;
  stats: {
    power: number;
    speed: number;
    combo: number;
    defense: number;
  };
  palette: {
    primary: string;
    secondary: string;
    accent: string;
    skin: string;
    hair: string;
    aura: string;
  };
  skills: [SkillSpec, SkillSpec, SkillSpec];
}

export type BuffType = 'atk' | 'spd' | 'armor' | 'fury';

export interface BuffSpec {
  type: BuffType;
  name: string;
  shortName: string;
  duration: number;
  color: string;
  accent: string;
  description: string;
}

export interface ActiveBuff {
  type: BuffType;
  remaining: number;
  maxDuration: number;
}

export interface BuffDrop {
  id: string;
  type: BuffType;
  x: number;
  z: number;
  y: number;
  vx: number;
  vy: number;
  lifeTimer: number;
  bobPhase: number;
}

export type UpgradeId =
  | 'sword_might'
  | 'qinggong_wing'
  | 'spirit_sea'
  | 'immortal_body'
  | 'multi_sword'
  | 'thunder_call'
  | 'life_steal'
  | 'sky_mastery'
  | 'spell_haste'
  | 'golden_bell'
  | 'orbit_swords'
  | 'black_hole'
  | 'celestial_beam'
  | 'astral_clone'
  | 'meteor_rain';

export interface UpgradeSpec {
  id: UpgradeId;
  name: string;
  category: '剑意' | '轻功' | '仙术' | '体魄' | '神通';
  maxLevel: number;
  color: string;
  shortEffect: string;
  description: string;
}

export type WaveEventType =
  | 'spirit_surge'
  | 'tribulation_storm'
  | 'sky_treasure'
  | 'danmaku_raid';

export interface WaveEventInfo {
  type: WaveEventType;
  name: string;
  description: string;
  color: string;
}

export interface SkyVortex {
  id: string;
  ownerUid: string;
  ownerTeam: 0 | 1;
  x: number;
  z: number;
  y: number;
  radius: number;
  damage: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface SkyHazard {
  id: string;
  x: number;
  z: number;
  y: number;
  radius: number;
  timer: number;
  maxTimer: number;
}

export interface StageStructure {
  id: string;
  kind:
    | 'grand_stage'
    | 'upper_deck'
    | 'cloud_platform'
    | 'bleacher'
    | 'kiosk'
    | 'speaker'
    | 'container'
    | 'dojo_deck'
    | 'altar';
  label: string;
  x: number;
  width: number;
  zMin: number;
  zMax: number;
  height: number;
  baseHeight?: number;
  isOneWay?: boolean;
  rampLeft?: number;
  rampRight?: number;
  grantsBuffPad?: boolean;
  topColor: string;
  frontColor: string;
  accentColor: string;
  trimColor: string;
  bannerText?: string;
}

export interface StageSpec {
  id: StageId;
  name: string;
  subtitle: string;
  imageUrl: string;
  fallbackGradient: [string, string, string];
  floorTint: string;
  ambientColor: string;
  groundColor: string;
  groundLineColor: string;
  structures: StageStructure[];
}

export interface StructureRuntimeState {
  id: string;
  hp: number;
  maxHp: number;
  destroyed: boolean;
  hitFlash: number;
  shakeTimer: number;
}

export interface WeaponSpec {
  type: WeaponType;
  name: string;
  isConsumable: boolean;
  isHeavy: boolean;
  damage: number;
  reachBonus: number;
  knockbackX: number;
  knockbackY: number;
  durability: number;
  color: string;
  accent: string;
  description: string;
  jSkillName?: string;
  uSkillName?: string;
  oSkillName?: string;
}

export interface HeldWeapon {
  type: WeaponType;
  durability: number;
  maxDurability: number;
}

export interface InputState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  attack: boolean;
  jump: boolean;
  defend: boolean;
  dash: boolean;
  skillFwd: boolean;
  skillUp: boolean;
  skillDown: boolean;
  // Edge triggers (just pressed this tick)
  attackPressed: boolean;
  jumpPressed: boolean;
  defendPressed: boolean;
  dashPressed: boolean;
  skillFwdPressed: boolean;
  skillUpPressed: boolean;
  skillDownPressed: boolean;
  runTriggerDir: -1 | 0 | 1;
}

export interface FighterEntity {
  uid: string;
  slot: number; // 0 = P1, 1 = P2 / AI, 2+ = Survival extras
  team: 0 | 1;
  fighterId: FighterId;
  name: string;
  isPlayer: boolean;
  isBoss: boolean;
  x: number;
  z: number;
  y: number; // altitude >= 0
  vx: number;
  vz: number;
  vy: number;
  facing: -1 | 1;
  hp: number;
  maxHp: number;
  displayHp: number; // red lag bar
  mp: number;
  maxMp: number;
  guard: number;
  maxGuard: number;
  state: FighterActionState;
  stateTimer: number;
  stateDuration: number;
  hitRegistered: boolean;
  comboStep: number;
  comboWindowTimer: number;
  comboCount: number;
  comboDamage: number;
  comboResetTimer: number;
  lastComboHits: number;
  lastComboDamage: number;
  comboFinishTimer: number;
  maxComboAchieved: number;
  hitFlashTimer: number;
  invulnTimer: number;
  superArmorTimer: number;
  otgVulnerable: boolean;
  otgCount: number;
  hurtComboHits: number;
  juggleGravityScale: number;
  wallBounceCount: number;
  squashX: number;
  squashY: number;
  weapon: HeldWeapon | null;
  activeBuff: ActiveBuff | null;
  airJumpsUsed: number;
  maxAirJumps: number;
  airComboCount: number;
  airHangTimer: number;
  airHoverEnergy: number;
  maxAirHoverEnergy: number;
  isHovering: boolean;
  absorbEnergy: number;
  maxAbsorbEnergy: number;
  guardHoldTimer: number;
  lockedTargetUid: string | null;
  awakenGauge: number;
  awakenTimer: number;
  maxAwakenDuration: number;
  orbitAngle: number;
  spellCastCounter: number;
  dashCooldown: number;
  primaryShotCooldown: number;
  animTime: number;
  afterimages: Array<{ x: number; z: number; y: number; facing: -1 | 1; state: FighterActionState; alpha: number; color: string }>;
  // Buffered inputs (ms remaining)
  bufferedAction: 'ATTACK' | 'JUMP' | 'DASH' | 'SKILL_FWD' | 'SKILL_UP' | 'SKILL_DOWN' | 'UKEMI' | null;
  bufferTimer: number;
  lastHitBy: string | null;
}

export interface ArenaItem {
  id: string;
  type: WeaponType;
  x: number;
  z: number;
  y: number;
  vx: number;
  vz: number;
  vy: number;
  rotation: number;
  vRot: number;
  durability: number;
  maxDurability: number;
  state: 'GROUNDED' | 'THROWN' | 'RETURNING';
  ownerUid: string | null;
  ownerTeam: 0 | 1 | null;
  returnTimer: number;
  hitUids: string[];
  lifeTimer: number;
}

export interface Projectile {
  id: string;
  kind:
    | 'fireball'
    | 'ice_shard'
    | 'wind_slash'
    | 'shockwave'
    | 'ice_pillar'
    | 'thunder_bolt'
    | 'celestial_beam'
    | 'meteor'
    | 'chakram'
    | 'thunder_orb'
    | 'cauldron_bomb';
  ownerUid: string;
  ownerTeam: 0 | 1;
  x: number;
  z: number;
  y: number;
  vx: number;
  vz: number;
  vy: number;
  radius: number;
  damage: number;
  knockbackX: number;
  knockbackY: number;
  hitOtg: boolean;
  color: string;
  accent: string;
  life: number;
  maxLife: number;
  pierce: boolean;
  homing?: boolean;
  reflected?: boolean;
  returning?: boolean;
  returnTimer?: number;
  structureDmgMult?: number;
  hitUids: string[];
}

export interface Particle {
  x: number;
  z: number;
  y: number;
  vx: number;
  vz: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  kind:
    | 'spark'
    | 'dust'
    | 'ring'
    | 'shard'
    | 'flame'
    | 'plus'
    | 'petal'
    | 'rune'
    | 'sword_mote'
    | 'bolt_arc'
    | 'debris';
  rot?: number;
  vrot?: number;
}

export interface SpellScreenEffect {
  id: string;
  fighterId: FighterId;
  skillName: string;
  element: 'fire' | 'ice' | 'wind' | 'thunder' | 'gold';
  primaryColor: string;
  accentColor: string;
  originX: number;
  originZ: number;
  originY: number;
  intensity: number;
  life: number;
  maxLife: number;
  freezeFlash: number;
}

export interface SlashArc {
  x: number;
  z: number;
  y: number;
  facing: -1 | 1;
  radius: number;
  startAngle: number;
  endAngle: number;
  color: string;
  life: number;
  maxLife: number;
  thickness: number;
}

export interface FloatingCallout {
  id: string;
  text: string;
  subtext?: string;
  x: number;
  y: number;
  vy: number;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

export interface MatchStats {
  p1DamageDealt: number;
  p2DamageDealt: number;
  p1MaxCombo: number;
  p2MaxCombo: number;
  p1OtgHits: number;
  p1WeaponHits: number;
  wavesCleared: number;
  koCount: number;
  bestSurvivalWave: number;
}

export interface HudFighterSnapshot {
  uid: string;
  slot: number;
  team: 0 | 1;
  fighterId: FighterId;
  name: string;
  isBoss: boolean;
  hp: number;
  maxHp: number;
  displayHp: number;
  mp: number;
  maxMp: number;
  guard: number;
  maxGuard: number;
  state: FighterActionState;
  comboCount: number;
  comboDamage: number;
  comboTimerRatio: number;
  lastComboHits: number;
  lastComboDamage: number;
  comboFinishTimer: number;
  weapon: HeldWeapon | null;
  activeBuff: ActiveBuff | null;
  airJumpsLeft: number;
  maxAirJumps: number;
  airHoverRatio: number;
  maxAirHoverSec: number;
  absorbEnergy: number;
  maxAbsorbEnergy: number;
  lockedTargetName: string | null;
  awakenGauge: number;
  awakenActive: boolean;
  awakenRatio: number;
  orbitSwordCount: number;
  dashReady: boolean;
  dashCooldownRatio: number;
  altitude: number;
  statusTag: string | null;
}

export interface MinimapSnapshot {
  worldWidth: number;
  viewportWidth: number;
  cameraX: number;
  cameraY: number;
  maxSkyY: number;
  stageBuffReady: boolean;
  structures: Array<{
    x: number;
    width: number;
    y: number;
    isGrandStage: boolean;
    isUpperDeck?: boolean;
    isCloud?: boolean;
  }>;
  fighters: Array<{ x: number; y: number; team: 0 | 1; isBoss: boolean; alive: boolean }>;
  items: Array<{ x: number; y: number }>;
  buffs: Array<{ x: number; y: number; color: string }>;
}

export interface HudSnapshot {
  mode: GameMode;
  localSubMode: LocalSubMode;
  phase: MatchPhase;
  stageId: StageId;
  wave: number;
  round: number;
  p1RoundsWon: number;
  p2RoundsWon: number;
  timer: number;
  remainingEnemies: number;
  p1: HudFighterSnapshot | null;
  p2: HudFighterSnapshot | null;
  winnerText: string;
  winnerTeam: 0 | 1 | null;
  bannerText: string | null;
  minimap: MinimapSnapshot;
  stats: MatchStats;
  realmName: string;
  cultivationLevel: number;
  upgradePoints: number;
  upgradeLevels: Partial<Record<UpgradeId, number>>;
  upgradeChoices: UpgradeSpec[] | null;
  waveEvent: WaveEventInfo | null;
  clashCount: number;
  structuresBroken: number;
}

// Compact P2P Network Payloads
export interface P2PInputPacket {
  t: 'in';
  f: number;
  b: number; // held bitmask
  e: number; // edge bitmask
  r: -1 | 0 | 1; // run trigger dir
}

export interface P2PEventFx {
  k:
    | 'hit_l'
    | 'hit_h'
    | 'slash'
    | 'bat'
    | 'block'
    | 'break'
    | 'ukemi'
    | 'bounce'
    | 'otg'
    | 'pickup'
    | 'drink'
    | 'ko'
    | 'skill'
    | 'buff'
    | 'qinggong'
    | 'thunder'
    | 'teleport'
    | 'reflect'
    | 'clash'
    | 'awaken'
    | 'dash'
    | 'shatter';
  x: number;
  z: number;
  y: number;
  c?: string;
  txt?: string;
}

export interface P2PStatePacket {
  t: 'st';
  f: number;
  ph: MatchPhase;
  rd: number;
  r1: number;
  r2: number;
  tm: number;
  wt: 0 | 1 | null;
  wtx: string;
  sbr?: boolean;
  ds?: string[];
  ft: Array<{
    u: string;
    s: number;
    tm: 0 | 1;
    id: FighterId;
    x: number;
    z: number;
    y: number;
    vx: number;
    vz: number;
    vy: number;
    fc: -1 | 1;
    hp: number;
    dhp: number;
    mp: number;
    gd: number;
    st: FighterActionState;
    stt: number;
    std: number;
    cb: number;
    cd: number;
    cr: number;
    lch: number;
    lcd: number;
    cft: number;
    hf: number;
    iv: number;
    sa: number;
    otg: boolean;
    wp: HeldWeapon | null;
    ab?: ActiveBuff | null;
  }>;
  it: Array<{
    id: string;
    tp: WeaponType;
    x: number;
    z: number;
    y: number;
    rot: number;
    st: 'GROUNDED' | 'THROWN' | 'RETURNING';
    du: number;
  }>;
  bf?: Array<{
    id: string;
    tp: BuffType;
    x: number;
    z: number;
    y: number;
  }>;
  pr: Array<{
    id: string;
    kd: Projectile['kind'];
    x: number;
    z: number;
    y: number;
    vx: number;
    r: number;
    c: string;
    ac: string;
  }>;
  fx: P2PEventFx[];
}

export type P2PControlMessage =
  | { type: 'LOBBY_SYNC'; hostFighter: FighterId; stageId: StageId; hostReady: boolean }
  | { type: 'GUEST_SYNC'; guestFighter: FighterId; guestReady: boolean }
  | { type: 'START_MATCH'; hostFighter: FighterId; guestFighter: FighterId; stageId: StageId }
  | { type: 'REMATCH' }
  | { type: 'RETURN_LOBBY' }
  | { type: 'PAUSE_TOGGLE'; paused: boolean };

export type P2PConnectionStatus =
  | 'IDLE'
  | 'GATHERING_OFFER'
  | 'WAITING_ANSWER'
  | 'GATHERING_ANSWER'
  | 'WAITING_HOST'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'ERROR';
