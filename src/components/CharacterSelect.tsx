import React from 'react';
import { ArrowLeft, Check, Play, Shield, Sparkles, Swords, Users, Zap } from 'lucide-react';
import { soundEngine } from '../game/audio';
import { FIGHTER_LIST, FIGHTER_ROSTER, STAGE_LIST } from '../game/roster';
import { FighterId, GameMode, LocalSubMode, StageId } from '../game/types';

interface CharacterSelectProps {
  mode: GameMode;
  localSubMode: LocalSubMode;
  p1Fighter: FighterId;
  p2Fighter: FighterId;
  stageId: StageId;
  onChangeLocalSubMode: (sub: LocalSubMode) => void;
  onSelectP1: (id: FighterId) => void;
  onSelectP2: (id: FighterId) => void;
  onSelectStage: (id: StageId) => void;
  onBack: () => void;
  onStart: () => void;
}

export const CharacterSelect: React.FC<CharacterSelectProps> = ({
  mode,
  localSubMode,
  p1Fighter,
  p2Fighter,
  stageId,
  onChangeLocalSubMode,
  onSelectP1,
  onSelectP2,
  onSelectStage,
  onBack,
  onStart,
}) => {
  const activeProfile = FIGHTER_ROSTER[p1Fighter];
  const showP2Picker = mode === 'LOCAL_VS';

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-[#0C1017]/95 text-slate-100 overflow-y-auto">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-6 px-6 md:px-10 py-4 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onBack();
            }}
            className="flex items-center gap-2 px-3 py-1.5 text-sm text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>返回</span>
          </button>
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-wide text-white leading-none">
              {mode === 'SURVIVAL' ? '仙途车轮战 · 修士出阵' : '同机论道切磋 · 战前整备'}
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              {mode === 'SURVIVAL'
                ? '斩杀妖修或通关重劫皆可获得突破点，三选一升级剑意、轻功与神雷仙术'
                : '三局两胜制，可切换人机御空切磋或同机双人键盘论剑'}
            </p>
          </div>
        </div>

        {/* Local sub-mode segmented toggle */}
        {showP2Picker && (
          <div className="flex items-center gap-1 p-1 bg-[#161D28] border border-white/10">
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onChangeLocalSubMode('VS_AI');
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                localSubMode === 'VS_AI'
                  ? 'bg-red-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              1P vs 智能AI
            </button>
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onChangeLocalSubMode('LOCAL_2P');
              }}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                localSubMode === 'LOCAL_2P'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              2P 同机双人
            </button>
          </div>
        )}
      </div>

      {/* Main Content Grid */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-6 px-6 md:px-10 py-6 max-w-[1400px] w-full mx-auto">
        {/* Left 7 columns: Fighter Roster + Stage Selection */}
        <div className="lg:col-span-7 flex flex-col gap-6">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold text-slate-200 tracking-wide">
                选择 P1 出战修士
              </h2>
              <span className="text-xs text-slate-400">点击切换修士并查看专属仙术与轻功特性</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {FIGHTER_LIST.map((f) => {
                const selectedP1 = p1Fighter === f.id;
                const selectedP2 = showP2Picker && p2Fighter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      soundEngine.playUiClick();
                      onSelectP1(f.id);
                    }}
                    className={`group relative flex flex-col items-start p-4 text-left border transition-all cursor-pointer ${
                      selectedP1
                        ? 'bg-[#1D2534] border-red-500 shadow-lg shadow-red-950/30'
                        : 'bg-[#131924] border-white/10 hover:border-white/25 hover:bg-[#192130]'
                    }`}
                  >
                    {/* Minimal stylized fighter emblem SVG */}
                    <div className="w-full flex items-center justify-between mb-3">
                      <div
                        className="w-10 h-10 flex items-center justify-center border border-white/15"
                        style={{ backgroundColor: `${f.palette.primary}26` }}
                      >
                        <div
                          className="w-5 h-5 rotate-45"
                          style={{ backgroundColor: f.palette.primary }}
                        />
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] font-bold font-mono-num">
                        {selectedP1 && <span className="text-red-400">P1</span>}
                        {selectedP2 && <span className="text-sky-400">P2</span>}
                      </div>
                    </div>

                    <div className="font-bold text-base text-white">{f.name}</div>
                    <div className="text-xs text-slate-400 mt-0.5">{f.title}</div>
                    <div className="mt-3 w-full h-1 bg-white/10 overflow-hidden">
                      <div
                        className="h-full"
                        style={{
                          width: `${f.stats.power}%`,
                          backgroundColor: f.palette.primary,
                        }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* P2 Opponent selector for Local VS */}
          {showP2Picker && (
            <div>
              <div className="flex items-center justify-between mb-2.5">
                <h2 className="text-sm font-bold text-sky-300 tracking-wide">
                  选择 P2 对手 ({localSubMode === 'LOCAL_2P' ? '方向键 + 小键盘 1/2/3 或 , . /' : 'AI 操控'})
                </h2>
              </div>
              <div className="grid grid-cols-4 gap-2.5">
                {FIGHTER_LIST.map((f) => {
                  const active = p2Fighter === f.id;
                  return (
                    <button
                      key={`p2_${f.id}`}
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onSelectP2(f.id);
                      }}
                      className={`px-3 py-2.5 text-left border transition-colors cursor-pointer ${
                        active
                          ? 'bg-sky-950/50 border-sky-400 text-white'
                          : 'bg-[#131924] border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <div className="text-xs font-bold truncate">{f.name}</div>
                      <div className="text-[11px] text-slate-400 truncate">{f.title}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Stage Selector */}
          <div>
            <h2 className="text-sm font-bold text-slate-200 tracking-wide mb-3">
              选择仙侠演武秘境（均含双层演武道坛 + 九霄浮空云台，支持空中激战）
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {STAGE_LIST.map((st) => {
                const active = stageId === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      soundEngine.playUiClick();
                      onSelectStage(st.id);
                    }}
                    className={`group relative overflow-hidden text-left border transition-all cursor-pointer ${
                      active
                        ? 'border-amber-400 ring-1 ring-amber-400/50'
                        : 'border-white/10 hover:border-white/30'
                    }`}
                  >
                    <div
                      className="aspect-video w-full relative overflow-hidden"
                      style={{
                        background: `linear-gradient(135deg, ${st.fallbackGradient[0]}, ${st.fallbackGradient[1]})`,
                      }}
                    >
                      <img
                        src={st.imageUrl}
                        alt={st.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
                      {active && (
                        <div className="absolute top-2 right-2 w-5 h-5 bg-amber-400 text-slate-950 flex items-center justify-center">
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </div>
                      )}
                      <div className="absolute bottom-2 left-2.5 right-2">
                        <div className="text-xs font-bold text-white truncate">{st.name}</div>
                        <div className="text-[11px] text-slate-300 truncate">{st.subtitle}</div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right 5 columns: Detailed Fighter Dossier & Skill Sheet */}
        <div className="lg:col-span-5 flex flex-col justify-between bg-[#131924] border border-white/10 p-6">
          <div>
            <div className="flex items-baseline justify-between border-b border-white/10 pb-4">
              <div>
                <div className="text-xs font-mono-num tracking-widest text-slate-400">
                  {activeProfile.codename} · {activeProfile.archetype}
                </div>
                <h3 className="font-display text-3xl font-extrabold text-white mt-1">
                  {activeProfile.name}
                  <span className="ml-2.5 text-base font-medium text-slate-400">
                    {activeProfile.title}
                  </span>
                </h3>
              </div>
              <div
                className="w-3 h-10"
                style={{ backgroundColor: activeProfile.palette.primary }}
              />
            </div>

            {/* Attributes Grid */}
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 py-4 border-b border-white/10">
              <StatRow icon={<Swords className="w-3.5 h-3.5 text-red-400" />} label="攻击爆发" value={activeProfile.stats.power} color="#EF4444" />
              <StatRow icon={<Zap className="w-3.5 h-3.5 text-amber-400" />} label="机动速度" value={activeProfile.stats.speed} color="#F59E0B" />
              <StatRow icon={<Sparkles className="w-3.5 h-3.5 text-sky-400" />} label="连段潜力" value={activeProfile.stats.combo} color="#38BDF8" />
              <StatRow icon={<Shield className="w-3.5 h-3.5 text-emerald-400" />} label="霸体防御" value={activeProfile.stats.defense} color="#10B981" />
            </div>

            <div className="py-3 text-xs text-amber-300/95 border-b border-white/10">
              专属特性：{activeProfile.weaponBonus}
            </div>

            {/* 3 Signature Xianxia Spells */}
            <div className="mt-4 space-y-3">
              <div className="text-xs font-bold text-slate-400 tracking-wide">
                本命仙术（地面与九霄御空皆可施放）
              </div>
              {activeProfile.skills.map((sk) => (
                <div key={sk.key} className="pb-3 border-b border-white/5 last:border-b-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-white">{sk.name}</span>
                    <span className="font-mono-num text-xs text-slate-300">
                      {sk.command} <span className="text-slate-500">/</span> 键 {sk.shortcut}
                      <span className="text-slate-500"> · </span>
                      <span className="text-sky-400">{sk.mpCost} 灵力</span>
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">{sk.description}</p>
                </div>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onStart();
            }}
            className="arcade-cut mt-6 w-full flex items-center justify-center gap-2.5 py-4 bg-red-700 hover:bg-red-600 border border-amber-400/35 text-amber-50 font-bold text-base tracking-wide transition-colors cursor-pointer"
          >
            <Play className="w-5 h-5 fill-current" />
            <span>{mode === 'SURVIVAL' ? '御剑踏入仙途车轮战' : '开启九霄论剑对决'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

const StatRow: React.FC<{
  icon: React.ReactNode;
  label: string;
  value: number;
  color: string;
}> = ({ icon, label, value, color }) => (
  <div>
    <div className="flex items-center justify-between text-xs mb-1">
      <span className="flex items-center gap-1.5 text-slate-300">
        {icon}
        {label}
      </span>
      <span className="font-mono-num text-slate-200">{value}</span>
    </div>
    <div className="h-1.5 bg-white/10 overflow-hidden">
      <div className="h-full transition-all duration-300" style={{ width: `${value}%`, backgroundColor: color }} />
    </div>
  </div>
);
