import React, { useState } from 'react';
import { Home, Play, RotateCcw, Swords, Trophy, Users, X } from 'lucide-react';
import { soundEngine } from '../game/audio';
import { FIGHTER_LIST, WEAPON_SPECS } from '../game/roster';
import { HudSnapshot, WeaponType } from '../game/types';

interface PauseModalProps {
  onResume: () => void;
  onRestart: () => void;
  onOpenMoveList: () => void;
  onQuitToTitle: () => void;
  isP2P: boolean;
}

export const PauseModal: React.FC<PauseModalProps> = ({
  onResume,
  onRestart,
  onOpenMoveList,
  onQuitToTitle,
  isP2P,
}) => (
  <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4">
    <div className="w-full max-w-sm bg-[#131924] border border-white/15 p-6">
      <h2 className="font-display text-3xl font-extrabold text-white tracking-wide">
        对局暂停
      </h2>
      <p className="text-xs text-slate-400 mt-1 mb-6">
        {isP2P ? '联机模式下暂停会同步至双方客户端' : '随时调整状态或查看角色出招表'}
      </p>

      <div className="flex flex-col gap-2.5">
        <button
          type="button"
          onClick={() => {
            soundEngine.playUiClick();
            onResume();
          }}
          className="arcade-cut-sm flex items-center justify-center gap-2 py-3 bg-red-600 hover:bg-red-500 text-white font-bold text-sm cursor-pointer"
        >
          <Play className="w-4 h-4 fill-current" />
          继续战斗
        </button>

        <button
          type="button"
          onClick={() => {
            soundEngine.playUiClick();
            onOpenMoveList();
          }}
          className="flex items-center justify-center gap-2 py-2.5 bg-white/8 hover:bg-white/14 text-slate-100 text-sm font-medium cursor-pointer"
        >
          <Swords className="w-4 h-4 text-amber-400" />
          查看出招表与道具说明
        </button>

        {!isP2P && (
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onRestart();
            }}
            className="flex items-center justify-center gap-2 py-2.5 bg-white/8 hover:bg-white/14 text-slate-100 text-sm font-medium cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            重新开始本局
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            soundEngine.playUiClick();
            onQuitToTitle();
          }}
          className="flex items-center justify-center gap-2 py-2.5 bg-transparent hover:bg-white/5 border border-white/10 text-slate-300 text-sm cursor-pointer mt-1"
        >
          <Home className="w-4 h-4" />
          返回主界面
        </button>
      </div>
    </div>
  </div>
);

interface MatchOverModalProps {
  hud: HudSnapshot;
  isP2PGuest: boolean;
  onContinueWave?: () => void;
  onRematch: () => void;
  onChangeSetup: () => void;
  onQuitToTitle: () => void;
}

export const MatchOverModal: React.FC<MatchOverModalProps> = ({
  hud,
  isP2PGuest,
  onContinueWave,
  onRematch,
  onChangeSetup,
  onQuitToTitle,
}) => {
  const isSurvival = hud.mode === 'SURVIVAL';
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-4">
      <div className="w-full max-w-lg bg-[#131924] border border-white/15 p-7">
        <div className="flex items-center gap-3 text-amber-400 text-xs font-bold tracking-wider">
          <Trophy className="w-4 h-4" />
          <span>{isSurvival ? '仙途车轮战结算' : '九霄论剑对决结束'}</span>
        </div>

        <h2 className="font-display text-4xl font-extrabold text-white mt-2">
          {hud.winnerText || '论剑结束'}
        </h2>

        {/* Quantitative Combat Breakdown */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 my-6 py-4 border-y border-white/10">
          {isSurvival ? (
            <>
              <MetricCell label="当前境界" value={hud.realmName} accent />
              <MetricCell label="当前关卡" value={`第 ${hud.wave} 重劫`} />
              <MetricCell label="历史最高" value={`第 ${hud.stats.bestSurvivalWave} 重`} />
              <MetricCell label="斩敌数 / 连击" value={`${hud.stats.koCount} / ${hud.stats.p1MaxCombo}H`} />
            </>
          ) : (
            <>
              <MetricCell label="局分" value={`${hud.p1RoundsWon} : ${hud.p2RoundsWon}`} accent />
              <MetricCell label="P1 最高连击" value={`${hud.stats.p1MaxCombo} HIT`} />
              <MetricCell label="P1 倒地追击" value={`${hud.stats.p1OtgHits} 次`} />
              <MetricCell label="P1 法宝命中" value={`${hud.stats.p1WeaponHits} 次`} />
            </>
          )}
        </div>

        <div className="flex flex-col gap-3">
          {/* Primary Survival Action: Continue right at current wave & cultivation level! */}
          {isSurvival && onContinueWave && (
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onContinueWave();
              }}
              className="arcade-cut-sm w-full flex items-center justify-center gap-2 py-3.5 px-5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm tracking-wide cursor-pointer whitespace-nowrap shadow-lg shadow-amber-950/40"
            >
              <Play className="w-4 h-4 fill-current shrink-0" />
              <span>接着再战 · 第 {hud.wave} 重劫（保留 {hud.realmName} 与神通）</span>
            </button>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {(!isP2PGuest || hud.mode !== 'P2P') ? (
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  onRematch();
                }}
                className={`arcade-cut-sm flex-1 flex items-center justify-center gap-2 py-3 px-4 font-bold text-sm cursor-pointer whitespace-nowrap ${
                  isSurvival
                    ? 'bg-white/10 hover:bg-white/15 text-slate-100'
                    : 'bg-red-600 hover:bg-red-500 text-white'
                }`}
              >
                <RotateCcw className="w-4 h-4 shrink-0" />
                <span>{isSurvival ? '从第 1 重重来' : '再来一局'}</span>
              </button>
            ) : (
              <div className="flex-1 py-3 px-4 bg-white/5 text-center text-xs text-slate-300">
                等待房主点击“再来一局”或返回大厅...
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onChangeSetup();
              }}
              className="flex items-center justify-center gap-2 px-5 py-3 bg-white/10 hover:bg-white/15 text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
            >
              <Users className="w-4 h-4 shrink-0" />
              <span>{hud.mode === 'P2P' ? '返回联机大厅' : '更换角色'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onQuitToTitle();
              }}
              className="px-4 py-3 border border-white/15 hover:border-white/30 text-slate-300 hover:text-white text-sm cursor-pointer whitespace-nowrap"
            >
              回主页
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const MetricCell: React.FC<{ label: string; value: string; accent?: boolean }> = ({
  label,
  value,
  accent,
}) => (
  <div>
    <div className="text-[11px] text-slate-400">{label}</div>
    <div
      className={`font-mono-num text-xl font-bold mt-0.5 ${
        accent ? 'text-amber-400' : 'text-white'
      }`}
    >
      {value}
    </div>
  </div>
);

interface MoveListModalProps {
  onClose: () => void;
}

export const MoveListModal: React.FC<MoveListModalProps> = ({ onClose }) => {
  const [tab, setTab] = useState<'controls' | 'skills' | 'weapons'>('controls');
  const weaponKeys: WeaponType[] = ['broadsword', 'bat', 'boomerang', 'crate', 'hp_potion', 'mp_potion'];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="w-full max-w-3xl max-h-[86vh] flex flex-col bg-[#131924] border border-white/15">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <h2 className="font-display text-2xl font-extrabold text-white tracking-wide">
            九霄仙术、轻功与境界突破指南
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
            aria-label="关闭"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 px-6 pt-3 border-b border-white/10">
          {(
            [
              ['controls', '轻功御空与核心机制'],
              ['skills', '四位修士本命仙术'],
              ['weapons', '古风法宝与仙丹池'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                setTab(key);
              }}
              className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                tab === key
                  ? 'border-amber-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-sm">
          {tab === 'controls' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-[#0D121B] border border-white/10 p-4">
                  <div className="text-xs font-bold text-amber-400 mb-2.5">P1 / 联机默认键位</div>
                  <ul className="space-y-2 text-xs text-slate-300 font-mono-num">
                    <li>WASD (或方向键) ：2.5D 八向移步，双击左/右御风疾行</li>
                    <li>K 键 ：多段轻功踏云连跳（基础 6 段），空中长按 K 触发【御空悬停】！</li>
                    <li>J 键 ：自动锁敌转向连斩 / 空中 3 段连斩 / 格挡中按 J 立刻释放吸能反弹</li>
                    <li>L 键 ：地面与空中 360°【乾坤护盾】格挡：弹反飞行仙术、100% 吸收近战伤害，松开 L 释放高额反弹！</li>
                    <li>U / 1 ：自动追踪仙术（全三维弧线锁敌飞剑/火球）</li>
                    <li>I / 2 / Q ：【缩地成寸】无视距离与高度，瞬间闪现至锁敌身侧升龙斩击！</li>
                    <li>O / 3 ：自动锁敌九霄大招（无需瞄准直接降临多目标）</li>
                    <li>E 键 (车轮战) ：斩敌获得突破点后随时按 E 开启境界升级（同步提升轻功与滞空时长）</li>
                  </ul>
                </div>

                <div className="bg-[#0D121B] border border-white/10 p-4">
                  <div className="text-xs font-bold text-sky-400 mb-2.5">本地同机 2P 键位</div>
                  <ul className="space-y-2 text-xs text-slate-300 font-mono-num">
                    <li>方向键 ↑↓←→ ：移步（双击左右御风疾行）</li>
                    <li>小键盘 1 或 , ：自动锁敌连斩 / 空中连斩 / 拾法宝</li>
                    <li>小键盘 2 或 . ：多段轻功踏云 / 空中长按御空悬停</li>
                    <li>小键盘 3 或 / ：360° 乾坤护盾格挡吸收与反弹</li>
                    <li>小键盘 4 / 5 / 6 或 ; / &apos; / [ ：追踪仙术 / 缩地瞬移 / 锁敌大招</li>
                  </ul>
                </div>
              </div>

              <div className="bg-[#0D121B] border border-white/10 p-4 space-y-2.5 text-xs text-slate-300 leading-relaxed">
                <div className="font-bold text-amber-400 text-sm">轻功御空成长、一键仙术与乾坤吸收反弹</div>
                <p>
                  <strong className="text-white">轻功段数与滞空随境界成长：</strong>基础即拥有 <span className="font-mono-num text-emerald-300">6</span> 段空中轻功踏云（青冥为 <span className="font-mono-num text-emerald-300">7</span> 段）与 <span className="font-mono-num text-emerald-300">2.6s</span> 御空悬停；空中长按 <span className="font-mono-num text-emerald-300">K</span> 或空中格挡均可悬空作战，且每次境界突破都会永久延长御空滞空时间、提升轻功段数！
                </p>
                <p>
                  <strong className="text-white">傻瓜式一键仙术与缩地法：</strong>系统全程自动锁定最近强敌（金色准星标识）。单按 <span className="font-mono-num text-amber-300">U/1</span> 发射 3D 追踪仙术，单按 <span className="font-mono-num text-amber-300">I/Q</span> 施展【缩地成寸】跨空瞬移贴脸，单按 <span className="font-mono-num text-amber-300">O/3</span> 自动锁敌释放九霄大招——也可直接鼠标点击屏幕底部技能槽释放！
                </p>
                <p>
                  <strong className="text-white">360° 格挡吸收再反弹：</strong>地面或空中按住 <span className="font-mono-num text-sky-300">L</span> 开启八卦乾坤盾，敌方飞剑与仙术触盾即以 <span className="font-mono-num text-amber-300">1.6×</span> 伤害金色追踪弹反；近战攻击 100% 吸收为反击灵能，松开 <span className="font-mono-num text-amber-300">L</span> 或按 <span className="font-mono-num text-amber-300">J</span> 瞬间回血并引爆 <span className="font-mono-num text-amber-300">1.75×</span> 乾坤反震冲击波！
                </p>
                <p>
                  <strong className="text-white">防无限连公平保护：</strong>倒地最多受击 1 次，起身自带无敌；连续受击时按 <span className="font-mono-num text-amber-300">L + K</span> 可触发【真气反震】震飞敌手，6 连击自动触发保护重置站位。
                </p>
              </div>
            </div>
          )}

          {tab === 'skills' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {FIGHTER_LIST.map((f) => (
                <div key={f.id} className="bg-[#0D121B] border border-white/10 p-4">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2 mb-3">
                    <span className="font-bold text-white">{f.name} · {f.title}</span>
                    <span className="text-xs text-slate-400">{f.archetype}</span>
                  </div>
                  <div className="space-y-2.5">
                    {f.skills.map((sk) => (
                      <div key={sk.key} className="text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-amber-300">{sk.name}</span>
                          <span className="font-mono-num text-slate-300">
                            {sk.command} / {sk.shortcut} ({sk.mpCost}MP)
                          </span>
                        </div>
                        <div className="text-slate-400 mt-0.5">{sk.description}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'weapons' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {weaponKeys.map((wk) => {
                const w = WEAPON_SPECS[wk];
                return (
                  <div key={wk} className="bg-[#0D121B] border border-white/10 p-4">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white">{w.name}</span>
                      <span className="text-xs font-mono-num text-amber-300">
                        {w.isConsumable ? '即时饮用' : `伤害 ${w.damage} · 耐久 ${w.durability}`}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">{w.description}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
