import React from 'react';
import { BookOpen, Flame, Pause, Shield, Sparkles, Volume2, VolumeX, Wifi, Wind, Zap } from 'lucide-react';
import { BUFF_SPECS, FIGHTER_ROSTER, STAGE_MAP, WEAPON_SPECS } from '../game/roster';
import { HudFighterSnapshot, HudSnapshot } from '../game/types';
import { ComboCounter } from './ComboCounter';

export type QuickSkillAction =
  | 'PRIMARY'
  | 'DASH'
  | 'SKILL_FWD'
  | 'SKILL_UP'
  | 'SKILL_DOWN'
  | 'REBOUND'
  | 'AWAKEN';

interface CombatHudProps {
  hud: HudSnapshot;
  muted: boolean;
  p2pRtt: number | null;
  p2pRole: 'host' | 'guest' | null;
  onToggleMute: () => void;
  onPause: () => void;
  onOpenMoveList: () => void;
  onOpenUpgrade: () => void;
  onCastSkill: (action: QuickSkillAction) => void;
}

export const CombatHud: React.FC<CombatHudProps> = ({
  hud,
  muted,
  p2pRtt,
  p2pRole,
  onToggleMute,
  onPause,
  onOpenMoveList,
  onOpenUpgrade,
  onCastSkill,
}) => {
  const p1Profile = hud.p1 ? FIGHTER_ROSTER[hud.p1.fighterId] : null;
  const p1Weapon = hud.p1?.weapon ?? null;
  const p1WeaponSpec = p1Weapon ? WEAPON_SPECS[p1Weapon.type] : null;
  const p1Mp = hud.p1?.mp ?? 0;
  const p1Absorb = hud.p1?.absorbEnergy ?? 0;
  const reboundReady = p1Absorb >= 15;
  const p1Awaken = hud.p1?.awakenGauge ?? 0;
  const awakenActive = Boolean(hud.p1?.awakenActive);
  const awakenReady = p1Awaken >= 100 && !awakenActive;
  const dashReady = hud.p1?.dashReady ?? true;
  const dashCdRatio = hud.p1?.dashCooldownRatio ?? 0;

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-4 md:p-6">
      {/* TOP PERIMETER HUD BAR (Low-occlusion, zero backdrop-filter over active canvas) */}
      <div className="grid grid-cols-12 items-start gap-3 max-w-[1360px] w-full mx-auto">
        {/* P1 Status Cluster (Left 5 cols) */}
        <div className="col-span-5">
          {hud.p1 && (
            <FighterMeter
              fighter={hud.p1}
              align="left"
              tag={hud.mode === 'P2P' ? (p2pRole === 'host' ? 'P1 你' : 'P1 房主') : 'P1'}
              roundsWon={hud.mode === 'SURVIVAL' ? undefined : hud.p1RoundsWon}
              accentColor="#EF4444"
            />
          )}
        </div>

        {/* Center Crest: Wave / Cultivation Realm / Timer / Utility buttons (2 cols) */}
        <div className="col-span-2 flex flex-col items-center">
          <div className="bg-[#0F141D]/92 border border-amber-400/25 px-4 py-1.5 text-center min-w-[126px]">
            <div className="text-[11px] font-bold tracking-wider text-amber-400">
              {hud.mode === 'SURVIVAL' ? `第 ${hud.wave} 重劫` : `第 ${hud.round} 回合`}
            </div>
            <div className="font-display font-extrabold text-3xl leading-none text-white font-mono-num mt-0.5">
              {String(hud.timer).padStart(2, '0')}
            </div>
            {hud.mode === 'SURVIVAL' && (
              <div className="flex items-center justify-center gap-1.5 text-[11px] mt-0.5 whitespace-nowrap">
                <span className="text-emerald-300 font-bold">{hud.realmName}</span>
                <span className="text-slate-500">·</span>
                <span className="text-slate-300 font-mono-num">余敌 {hud.remainingEnemies}</span>
              </div>
            )}
            {hud.mode === 'P2P' && (
              <div className="flex items-center justify-center gap-1 text-[11px] text-emerald-400 font-mono-num mt-0.5">
                <Wifi className="w-3 h-3" />
                <span>{p2pRtt !== null ? `${p2pRtt}ms` : 'P2P'}</span>
              </div>
            )}
          </div>

          {/* Interactive utility icons (pointer-events-auto) */}
          <div className="flex items-center gap-1.5 mt-2 pointer-events-auto">
            <button
              type="button"
              onClick={onOpenMoveList}
              title="仙术与出招表"
              className="p-1.5 bg-[#0F141D]/88 border border-white/15 hover:border-amber-400/60 text-slate-200 hover:text-amber-300 transition-colors cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              title={muted ? '开启音效' : '静音'}
              className="p-1.5 bg-[#0F141D]/88 border border-white/15 hover:border-white/40 text-slate-200 transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="w-3.5 h-3.5 text-slate-400" /> : <Volume2 className="w-3.5 h-3.5 text-amber-400" />}
            </button>
            <button
              type="button"
              onClick={onPause}
              title="暂停 (Esc)"
              className="p-1.5 bg-[#0F141D]/88 border border-white/15 hover:border-white/40 text-slate-200 transition-colors cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Dynamic Wave Event Indicator (Zero static pill, crisp flat border strip) */}
          {hud.waveEvent && hud.mode === 'SURVIVAL' && (
            <div
              className="mt-1.5 bg-[#0C111B]/92 border px-2.5 py-0.5 text-center whitespace-nowrap"
              style={{ borderColor: `${hud.waveEvent.color}66` }}
              title={hud.waveEvent.description}
            >
              <span
                className="text-[11px] font-extrabold tracking-wide"
                style={{ color: hud.waveEvent.color }}
              >
                ★ 天象 · {hud.waveEvent.name}
              </span>
            </div>
          )}

          {/* Instant Kill/Wave Breakthrough Upgrade Button (Mid-wave clickable or press E!) */}
          {hud.mode === 'SURVIVAL' && hud.upgradePoints > 0 && hud.phase === 'FIGHT' && (
            <button
              type="button"
              onClick={onOpenUpgrade}
              className="pointer-events-auto mt-2 flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs tracking-wide border border-amber-200 shadow-lg shadow-amber-950/50 transition-colors cursor-pointer whitespace-nowrap animate-pulse"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>境界突破 +{hud.upgradePoints} [按 E]</span>
            </button>
          )}
        </div>

        {/* P2 / Enemy Status Cluster (Right 5 cols) */}
        <div className="col-span-5">
          {hud.p2 && (
            <FighterMeter
              fighter={hud.p2}
              align="right"
              tag={
                hud.mode === 'SURVIVAL'
                  ? hud.p2.isBoss
                    ? 'BOSS'
                    : 'AI'
                  : hud.mode === 'P2P'
                    ? p2pRole === 'guest'
                      ? 'P2 你'
                      : 'P2 客机'
                    : hud.localSubMode === 'LOCAL_2P'
                      ? 'P2'
                      : 'AI'
              }
              roundsWon={hud.mode === 'SURVIVAL' ? undefined : hud.p2RoundsWon}
              accentColor={hud.p2.isBoss ? '#F59E0B' : '#38BDF8'}
            />
          )}
        </div>
      </div>

      {/* CENTER PHASE BANNER (ROUND 1 / WAVE CLEAR) */}
      {hud.bannerText && (
        <div className="my-auto flex justify-center">
          <div className="px-10 py-3 bg-[#0B0F17]/92 border-y-2 border-amber-400/80 text-center">
            <div className="font-display text-4xl md:text-5xl font-extrabold italic tracking-wider text-white">
              {hud.bannerText}
            </div>
          </div>
        </div>
      )}

      {/* SIDE COMBO COUNTERS + 1-KEY XIANXIA SPELL BAR + SKY RADAR MINIMAP */}
      <div className="flex items-end justify-between max-w-[1360px] w-full mx-auto pb-1 gap-4">
        <ComboCounter fighter={hud.p1} align="left" />

        <div className="flex flex-col items-center gap-1.5">
          {/* Clickable Immortal Ranged, Flash-Step, Weapon-Transformed Spell & Guard Bar */}
          {p1Profile && hud.phase === 'FIGHT' && (
            <div className="flex items-stretch gap-1 pointer-events-auto flex-wrap justify-center">
              {/* Slot 0: J = Immortal Ranged Primary Attack (Transformed by held Weapon!) */}
              <button
                type="button"
                onClick={() => onCastSkill('PRIMARY')}
                className="flex flex-col justify-between px-2 py-1 min-w-[88px] sm:min-w-[104px] text-left border transition-colors cursor-pointer whitespace-nowrap bg-[#0E1522]/94 hover:bg-[#162033]"
                style={{
                  borderColor: p1WeaponSpec ? `${p1WeaponSpec.accent}99` : 'rgba(52, 211, 153, 0.45)',
                }}
                title="J 键御气远程主攻（0灵力消耗），拾取不同法宝会立刻改变 J / U / O 技能！"
              >
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className="font-mono-num font-extrabold text-emerald-300 flex items-center gap-0.5">
                    <Zap className="w-2.5 h-2.5 shrink-0" />
                    J 仙攻
                  </span>
                  <span
                    className="font-mono-num font-bold"
                    style={{ color: p1WeaponSpec ? p1WeaponSpec.accent : '#94A3B8' }}
                  >
                    {p1Weapon ? `耐久${p1Weapon.durability}` : '0耗'}
                  </span>
                </div>
                <div className="text-[11px] font-extrabold text-white mt-0.5 truncate max-w-[96px]">
                  {p1WeaponSpec?.jSkillName ?? '御气灵弹'}
                </div>
              </button>

              {/* Slot 1: Shift / Space = 1-Tap Invulnerable Flash-Step (闪身) */}
              <button
                type="button"
                onClick={() => onCastSkill('DASH')}
                className={`relative overflow-hidden flex flex-col justify-between px-2 py-1 min-w-[78px] sm:min-w-[88px] text-left border transition-colors cursor-pointer whitespace-nowrap ${
                  dashReady
                    ? 'bg-[#0E1522]/94 border-yellow-300/50 hover:border-yellow-200 hover:bg-[#162033]'
                    : 'bg-[#0B0F17]/82 border-white/10 opacity-60'
                }`}
                title="Shift 或 Space 键发动无敌闪身，地面与空中皆可瞬间拉扯身位！"
              >
                <div
                  className="absolute left-0 bottom-0 h-[2px] bg-yellow-300 transition-all"
                  style={{ width: `${Math.round((1 - dashCdRatio) * 100)}%` }}
                />
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className="font-mono-num font-extrabold text-yellow-300 flex items-center gap-0.5">
                    <Wind className="w-2.5 h-2.5 shrink-0" />
                    Shift
                  </span>
                  <span className="font-mono-num font-bold text-emerald-300">
                    {dashReady ? '就绪' : '冷却'}
                  </span>
                </div>
                <div className="text-[11px] font-extrabold text-white mt-0.5">无敌闪身</div>
              </button>

              {(
                [
                  {
                    action: 'SKILL_FWD' as const,
                    keyLabel: 'U / 1',
                    tag: p1WeaponSpec?.uSkillName ? '法宝变招' : '追踪',
                    name: p1WeaponSpec?.uSkillName ?? p1Profile.skills[0].name,
                    mpCost: p1Profile.skills[0].mpCost,
                    transformed: Boolean(p1WeaponSpec?.uSkillName),
                  },
                  {
                    action: 'SKILL_UP' as const,
                    keyLabel: 'I / Q',
                    tag: '缩地瞬移',
                    name: p1Profile.skills[1].name,
                    mpCost: p1Profile.skills[1].mpCost,
                    transformed: false,
                  },
                  {
                    action: 'SKILL_DOWN' as const,
                    keyLabel: 'O / 3',
                    tag: p1WeaponSpec?.oSkillName ? '法宝大招' : '锁敌大招',
                    name: p1WeaponSpec?.oSkillName ?? p1Profile.skills[2].name,
                    mpCost: p1Profile.skills[2].mpCost,
                    transformed: Boolean(p1WeaponSpec?.oSkillName),
                  },
                ]
              ).map(({ action, keyLabel, tag, name, mpCost, transformed }) => {
                const ready = awakenActive || p1Mp >= mpCost;
                return (
                  <button
                    key={action}
                    type="button"
                    onClick={() => onCastSkill(action)}
                    className={`flex flex-col justify-between px-2 py-1 min-w-[88px] sm:min-w-[104px] text-left border transition-colors cursor-pointer whitespace-nowrap ${
                      ready
                        ? transformed
                          ? 'bg-[#171625]/95 border-amber-300/75 hover:border-amber-200 hover:bg-[#221F36]'
                          : 'bg-[#0E1522]/94 border-amber-400/45 hover:border-amber-300 hover:bg-[#162033]'
                        : 'bg-[#0B0F17]/82 border-white/10 opacity-55'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px]">
                      <span className="font-mono-num font-extrabold text-amber-300">{keyLabel}</span>
                      <span
                        className={`font-bold ${
                          transformed ? 'text-yellow-300' : 'text-emerald-300'
                        }`}
                      >
                        {tag}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-1 mt-0.5">
                      <span className="text-[11px] font-extrabold text-white truncate max-w-[72px]">
                        {name}
                      </span>
                      <span className="text-[10px] font-mono-num text-sky-300 shrink-0">
                        {awakenActive ? 0 : mpCost}
                      </span>
                    </div>
                  </button>
                );
              })}

              {/* Guard Absorb & Rebound Trigger */}
              <button
                type="button"
                onClick={() => onCastSkill('REBOUND')}
                className={`flex flex-col justify-between px-2 py-1 min-w-[84px] sm:min-w-[98px] text-left border transition-colors cursor-pointer whitespace-nowrap ${
                  reboundReady
                    ? 'bg-amber-500/95 border-amber-200 text-slate-950 animate-pulse'
                    : 'bg-[#0E1522]/92 border-sky-400/35 hover:border-sky-300 text-slate-200'
                }`}
                title="按住 L 360° 格挡吸收伤害并弹反飞剑，松开 L 或点此释放高额反弹"
              >
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span
                    className={`font-mono-num font-extrabold flex items-center gap-0.5 ${
                      reboundReady ? 'text-slate-950' : 'text-sky-300'
                    }`}
                  >
                    <Shield className="w-2.5 h-2.5 shrink-0" />
                    L 盾反
                  </span>
                  <span className={`font-mono-num font-bold ${reboundReady ? 'text-slate-950' : 'text-amber-300'}`}>
                    {p1Absorb > 0 ? `+${p1Absorb}` : '吸能'}
                  </span>
                </div>
                <div className="text-[11px] font-extrabold mt-0.5">
                  {reboundReady ? '松L反弹!' : '格挡弹反'}
                </div>
              </button>

              {/* Nine-Heavens Awaken Avatar Transformation (R / Click!) */}
              <button
                type="button"
                onClick={() => onCastSkill('AWAKEN')}
                className={`relative overflow-hidden flex flex-col justify-between px-2 py-1 min-w-[86px] sm:min-w-[100px] text-left border transition-colors cursor-pointer whitespace-nowrap ${
                  awakenActive
                    ? 'bg-gradient-to-r from-amber-500 to-yellow-400 border-yellow-100 text-slate-950'
                    : awakenReady
                      ? 'bg-amber-400 border-yellow-100 text-slate-950 animate-pulse'
                      : 'bg-[#0E1522]/92 border-purple-400/35 hover:border-amber-300 text-slate-200'
                }`}
                title="灵波对轰或连击积满100%，按 R 化身九霄法相真身：无限御空飞行、仙术零消耗、齐发诛仙光炮！"
              >
                <div
                  className="absolute left-0 bottom-0 h-[3px] transition-all"
                  style={{
                    width: `${awakenActive ? Math.round((hud.p1?.awakenRatio ?? 0) * 100) : p1Awaken}%`,
                    backgroundColor: awakenActive ? '#FFFFFF' : '#FACC15',
                  }}
                />
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span
                    className={`font-mono-num font-extrabold flex items-center gap-0.5 ${
                      awakenReady || awakenActive ? 'text-slate-950' : 'text-amber-300'
                    }`}
                  >
                    <Flame className="w-2.5 h-2.5 shrink-0" />
                    R 法相
                  </span>
                  <span
                    className={`font-mono-num font-bold ${
                      awakenReady || awakenActive ? 'text-slate-950' : 'text-purple-300'
                    }`}
                  >
                    {awakenActive ? '降临中' : `${p1Awaken}%`}
                  </span>
                </div>
                <div className="text-[11px] font-extrabold mt-0.5">
                  {awakenActive ? '无限御空' : awakenReady ? '按R变身!' : '九霄法相'}
                </div>
              </button>
            </div>
          )}

          {/* Sleek Wide-Map Radar Strip */}
          <CampusMinimap hud={hud} />

          {/* Quiet 1-line bottom control reminder */}
          <div className="hidden lg:block text-[11px] font-mono-num text-slate-300/85 bg-[#0C1017]/84 px-3 py-0.5 border border-white/10">
            J 远程仙攻(捡法宝变招 · 轰碎建筑掉秘宝!) · Shift/Space 闪身 · L 格挡盾反 · K 连跳御空 · U/I/O 仙术 · R 法相
          </div>
        </div>

        <ComboCounter fighter={hud.p2} align="right" />
      </div>
    </div>
  );
};

const CampusMinimap: React.FC<{ hud: HudSnapshot }> = ({ hud }) => {
  const {
    worldWidth,
    viewportWidth,
    cameraX,
    maxSkyY,
    stageBuffReady,
    structures,
    fighters,
    items,
    buffs,
  } = hud.minimap;
  const stageName = STAGE_MAP[hud.stageId].name;
  const pctX = (val: number) => `${Math.max(0, Math.min(100, (val / worldWidth) * 100))}%`;
  const pctY = (val: number) =>
    `${Math.max(4, Math.min(92, (val / Math.max(1, maxSkyY)) * 86 + 4))}%`;

  return (
    <div className="w-[250px] sm:w-[360px] md:w-[440px] bg-[#0B0F17]/90 border border-amber-400/20 px-2.5 py-1.5">
      <div className="flex items-center justify-between text-[10px] leading-none mb-1 gap-2">
        <span className="font-bold text-amber-300/95 tracking-wide truncate">{stageName}</span>
        <div className="flex items-center gap-2 shrink-0">
          {hud.clashCount > 0 && (
            <span className="font-mono-num font-bold text-amber-300">对轰 {hud.clashCount}</span>
          )}
          {hud.structuresBroken > 0 && (
            <span className="font-mono-num font-bold text-orange-300">破拆 {hud.structuresBroken}</span>
          )}
          {stageBuffReady && <span className="font-bold text-yellow-300">★ 仙缘就绪</span>}
          <span className="font-mono-num text-emerald-300/90">
            空高 {Math.round((hud.p1?.altitude ?? 0) / 4)}丈
          </span>
          <span className="font-mono-num text-slate-400">
            {Math.round(cameraX + viewportWidth * 0.5)} / {worldWidth}
          </span>
        </div>
      </div>

      {/* 2D Horizontal + Vertical Nine-Heavens 4200x1650 Sky Radar */}
      <div className="relative w-full h-11 bg-gradient-to-t from-[#192232] via-[#121A2B] to-[#080D1A] border border-white/10 overflow-hidden">
        {/* Subtle cloud horizon divider line */}
        <div
          className="absolute left-0 right-0 border-t border-dashed border-sky-300/15"
          style={{ bottom: '42%' }}
        />

        {/* Ground Structures + Elevated 2F Stage + Floating Sky Cloud Islands */}
        {structures.map((st, idx) =>
          st.isCloud ? (
            <div
              key={idx}
              className="absolute h-[3px]"
              style={{
                left: pctX(st.x),
                width: pctX(st.width),
                bottom: pctY(st.y),
                backgroundColor: 'rgba(226, 232, 240, 0.85)',
                boxShadow: '0 0 4px rgba(56, 189, 248, 0.5)',
              }}
            />
          ) : (
            <div
              key={idx}
              className="absolute bottom-0"
              style={{
                left: pctX(st.x),
                width: pctX(st.width),
                height: st.isUpperDeck ? '32%' : st.isGrandStage ? '22%' : '15%',
                backgroundColor: st.isUpperDeck
                  ? stageBuffReady
                    ? 'rgba(250, 204, 21, 0.78)'
                    : 'rgba(245, 158, 11, 0.45)'
                  : st.isGrandStage
                    ? 'rgba(245, 158, 11, 0.42)'
                    : 'rgba(148, 163, 184, 0.34)',
                borderTop: st.isUpperDeck
                  ? '1.5px solid #FEF08A'
                  : st.isGrandStage
                    ? '1px solid #FDE68A'
                    : '1px solid rgba(255,255,255,0.28)',
              }}
            />
          )
        )}

        {/* Active Camera Viewport Bracket */}
        <div
          className="absolute top-0 bottom-0 border-x border-white/50 bg-white/[0.05]"
          style={{
            left: pctX(cameraX),
            width: pctX(viewportWidth),
          }}
        />

        {/* Weapons / Elixirs */}
        {items.map((it, idx) => (
          <div
            key={`it_${idx}`}
            className="absolute w-1 h-1 bg-emerald-300"
            style={{ left: pctX(it.x), bottom: pctY(it.y) }}
          />
        ))}

        {/* Dropped Random Buff Orbs */}
        {buffs.map((bf, idx) => (
          <div
            key={`bf_${idx}`}
            className="absolute -translate-x-1/2 w-1.5 h-1.5 rotate-45"
            style={{
              left: pctX(bf.x),
              bottom: pctY(bf.y),
              backgroundColor: bf.color,
              boxShadow: '0 0 0 1px #090D14',
            }}
          />
        ))}

        {/* Live Cultivators (tracks both horizontal position & sky altitude!) */}
        {fighters
          .filter((f) => f.alive)
          .map((f, idx) => (
            <div
              key={`f_${idx}`}
              className="absolute -translate-x-1/2"
              style={{
                left: pctX(f.x),
                bottom: pctY(f.y),
                width: f.isBoss ? '7px' : '5px',
                height: f.isBoss ? '7px' : '5px',
                backgroundColor: f.team === 0 ? '#EF4444' : f.isBoss ? '#F59E0B' : '#38BDF8',
                boxShadow: '0 0 0 1px #090D14',
              }}
            />
          ))}
      </div>
    </div>
  );
};

interface FighterMeterProps {
  fighter: HudFighterSnapshot;
  align: 'left' | 'right';
  tag: string;
  roundsWon?: number;
  accentColor: string;
}

const FighterMeter: React.FC<FighterMeterProps> = ({
  fighter,
  align,
  tag,
  roundsWon,
  accentColor,
}) => {
  const isRight = align === 'right';
  const hpPct = Math.max(0, Math.min(100, (fighter.hp / fighter.maxHp) * 100));
  const lagPct = Math.max(hpPct, Math.min(100, (fighter.displayHp / fighter.maxHp) * 100));
  const mpPct = Math.max(0, Math.min(100, (fighter.mp / fighter.maxMp) * 100));
  const guardPct = Math.max(0, Math.min(100, (fighter.guard / fighter.maxGuard) * 100));

  const weaponInfo = fighter.weapon ? WEAPON_SPECS[fighter.weapon.type] : null;

  return (
    <div className={`flex flex-col ${isRight ? 'items-end' : 'items-start'}`}>
      {/* Top Name + Numeric HP + Status text (No static pill boxes!) */}
      <div
        className={`w-full flex items-baseline justify-between gap-2 mb-1 ${
          isRight ? 'flex-row-reverse' : 'flex-row'
        }`}
      >
        <div className={`flex items-baseline gap-2 ${isRight ? 'flex-row-reverse' : 'flex-row'}`}>
          <span
            className="text-xs font-extrabold tracking-wider"
            style={{ color: accentColor }}
          >
            {tag}
          </span>
          <span className="font-display text-lg md:text-xl font-extrabold text-white tracking-wide drop-shadow-[0_2px_0_rgba(0,0,0,0.85)]">
            {fighter.name}
          </span>
          {fighter.statusTag && (
            <span className="text-xs font-bold text-amber-300 drop-shadow-[0_1px_0_rgba(0,0,0,0.9)]">
              · {fighter.statusTag}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5 text-xs font-mono-num text-slate-200 drop-shadow-[0_1px_0_rgba(0,0,0,0.9)]">
          <span>
            HP {fighter.hp}/{fighter.maxHp}
          </span>
          {roundsWon !== undefined && (
            <span className="flex items-center gap-1" aria-label={`胜场 ${roundsWon}`}>
              {[0, 1].map((idx) => (
                <span
                  key={idx}
                  className={`inline-block w-2.5 h-2.5 border ${
                    idx < roundsWon
                      ? 'bg-amber-400 border-amber-200'
                      : 'bg-black/50 border-white/30'
                  }`}
                />
              ))}
            </span>
          )}
        </div>
      </div>

      {/* Skewed Arcade Health Bar with Red Lag Drain */}
      <div className="w-full h-5 bg-[#0C1018]/92 border border-white/20 p-[2px] skew-bar overflow-hidden">
        <div className="relative w-full h-full bg-[#19202C]">
          {/* Delayed damage red trail */}
          <div
            className="absolute top-0 bottom-0 bg-red-600/85"
            style={{
              width: `${lagPct}%`,
              right: isRight ? 0 : undefined,
              left: isRight ? undefined : 0,
            }}
          />
          {/* Actual current HP */}
          <div
            className="absolute top-0 bottom-0"
            style={{
              width: `${hpPct}%`,
              right: isRight ? 0 : undefined,
              left: isRight ? undefined : 0,
              background:
                hpPct < 25
                  ? 'linear-gradient(90deg, #DC2626, #F97316)'
                  : isRight
                    ? 'linear-gradient(90deg, #0284C7, #38BDF8)'
                    : 'linear-gradient(90deg, #EAB308, #F59E0B)',
            }}
          />
        </div>
      </div>

      {/* MP (灵力) Bar + Guard (护体) + Qinggong Air Jumps + Sky Hover Bar + Held Weapon */}
      <div
        className={`w-full mt-1.5 flex items-center gap-2.5 flex-wrap ${
          isRight ? 'flex-row-reverse' : 'flex-row'
        }`}
      >
        {/* 灵力 Bar */}
        <div className="w-[44%] min-w-[130px] flex items-center gap-1.5">
          <div className="flex-1 h-2.5 bg-[#0C1018]/90 border border-white/15 skew-bar overflow-hidden">
            <div
              className="h-full bg-sky-400"
              style={{
                width: `${mpPct}%`,
                marginLeft: isRight ? 'auto' : 0,
              }}
            />
          </div>
          <span className="text-[11px] font-mono-num text-sky-300 shrink-0 drop-shadow-[0_1px_0_rgba(0,0,0,0.9)]">
            灵力 {fighter.mp}
          </span>
        </div>

        {/* Qinggong Multi-Jump Count + Sky Hover Duration Bar (轻功与御空滞空) */}
        <div
          className={`flex items-center gap-1.5 shrink-0 drop-shadow-[0_1px_0_rgba(0,0,0,0.9)] ${
            isRight ? 'flex-row-reverse' : 'flex-row'
          }`}
          title="轻功空中连跳剩余次数与御空悬停时长（随境界提升增加）"
        >
          <span className="text-[11px] font-mono-num font-bold text-emerald-300">
            轻功 {fighter.airJumpsLeft}/{fighter.maxAirJumps}
          </span>
          <div className="w-16 h-2 bg-[#0C1018]/90 border border-emerald-400/30 overflow-hidden">
            <div
              className="h-full bg-emerald-400"
              style={{
                width: `${Math.max(0, Math.min(100, fighter.airHoverRatio * 100))}%`,
                marginLeft: isRight ? 'auto' : 0,
              }}
            />
          </div>
          <span className="text-[10px] font-mono-num text-emerald-200/90">
            滞空 {fighter.maxAirHoverSec.toFixed(1)}s
          </span>
        </div>

        {/* Guard Stability Readout */}
        <div className="text-[11px] font-mono-num text-slate-300 shrink-0 drop-shadow-[0_1px_0_rgba(0,0,0,0.9)]">
          护体 {Math.round(guardPct)}%
        </div>

        {/* P1 Auto-Lock Target Readout */}
        {!isRight && fighter.lockedTargetName && (
          <div className="text-[11px] font-bold text-amber-300 shrink-0 drop-shadow-[0_1px_0_rgba(0,0,0,0.9)]">
            · 锁敌:{fighter.lockedTargetName}
          </div>
        )}

        {/* Held Weapon Indicator */}
        {weaponInfo && fighter.weapon && (
          <div className="text-[11px] font-bold text-amber-300 shrink-0 drop-shadow-[0_1px_0_rgba(0,0,0,0.9)]">
            · {weaponInfo.name} ({fighter.weapon.durability})
          </div>
        )}
      </div>

      {/* Guard Absorb Energy Bar (Shown whenever player absorbs enemy hits with L shield!) */}
      {fighter.absorbEnergy > 0 && (
        <div
          className={`mt-1 flex items-center gap-2 bg-[#0B0F17]/90 border border-amber-400/45 px-2 py-0.5 max-w-[260px] w-full ${
            isRight ? 'flex-row-reverse' : 'flex-row'
          }`}
        >
          <span className="text-[11px] font-extrabold text-amber-300 shrink-0">
            吸能反弹
          </span>
          <div className="flex-1 h-1.5 bg-[#19202C] overflow-hidden">
            <div
              className="h-full bg-amber-400"
              style={{
                width: `${Math.max(0, Math.min(100, (fighter.absorbEnergy / Math.max(1, fighter.maxAbsorbEnergy)) * 100))}%`,
                marginLeft: isRight ? 'auto' : 0,
              }}
            />
          </div>
          <span className="text-[10px] font-mono-num font-bold text-yellow-200 shrink-0">
            +{fighter.absorbEnergy}
          </span>
        </div>
      )}

      {/* Active Timed Buff Countdown Bar (Zero static pills, crisp telemetry readout) */}
      {fighter.activeBuff && (() => {
        const bSpec = BUFF_SPECS[fighter.activeBuff.type];
        const bPct = Math.max(
          0,
          Math.min(100, (fighter.activeBuff.remaining / Math.max(0.1, fighter.activeBuff.maxDuration)) * 100)
        );
        return (
          <div
            className={`mt-1.5 flex items-center gap-2 bg-[#0B0F17]/88 border border-white/15 px-2 py-0.5 max-w-[260px] w-full ${
              isRight ? 'flex-row-reverse' : 'flex-row'
            }`}
          >
            <span
              className="w-2 h-2 rotate-45 shrink-0"
              style={{ backgroundColor: bSpec.color }}
            />
            <span
              className="text-[11px] font-extrabold shrink-0"
              style={{ color: bSpec.color }}
            >
              {bSpec.name}
            </span>
            <div className="flex-1 h-1.5 bg-[#19202C] overflow-hidden">
              <div
                className="h-full"
                style={{
                  width: `${bPct}%`,
                  backgroundColor: bSpec.color,
                  marginLeft: isRight ? 'auto' : 0,
                }}
              />
            </div>
            <span className="text-[10px] font-mono-num text-slate-200 shrink-0">
              {fighter.activeBuff.remaining.toFixed(1)}s
            </span>
          </div>
        );
      })()}
    </div>
  );
};
