import React, { useEffect } from 'react';
import { Sparkles, X } from 'lucide-react';
import { soundEngine } from '../game/audio';
import { UpgradeId, UpgradeSpec } from '../game/types';

interface UpgradeModalProps {
  realmName: string;
  wave: number;
  upgradePoints: number;
  upgradeLevels: Partial<Record<UpgradeId, number>>;
  choices: UpgradeSpec[];
  onSelect: (id: UpgradeId) => void;
  onClose: () => void;
}

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  realmName,
  wave,
  upgradePoints,
  upgradeLevels,
  choices,
  onSelect,
  onClose,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Digit1' && choices[0]) {
        e.preventDefault();
        soundEngine.playUiClick();
        onSelect(choices[0].id);
      } else if (e.code === 'Digit2' && choices[1]) {
        e.preventDefault();
        soundEngine.playUiClick();
        onSelect(choices[1].id);
      } else if (e.code === 'Digit3' && choices[2]) {
        e.preventDefault();
        soundEngine.playUiClick();
        onSelect(choices[2].id);
      } else if (e.code === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [choices, onSelect, onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-4">
      <div className="w-full max-w-4xl bg-[#101622] border border-amber-400/35 p-6 md:p-8 shadow-2xl">
        {/* Top Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <div className="flex items-center gap-2.5 text-xs font-bold tracking-widest text-amber-400">
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>仙途问道 · 第 {wave} 重劫</span>
              <span className="text-slate-500">·</span>
              <span className="text-emerald-300">当前境界：{realmName}</span>
            </div>
            <h2 className="font-display text-3xl md:text-4xl font-extrabold text-white mt-1.5 tracking-wide">
              境界突破 · 三选一领悟神通
            </h2>
            <p className="text-xs text-slate-300 mt-1.5">
              斩敌与过关皆可积累突破点，按键盘 <span className="font-mono-num text-amber-300">1 / 2 / 3</span> 或直接点击卡片立即强化本局能力。
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <div className="text-[11px] text-slate-400">剩余突破点</div>
              <div className="font-display font-extrabold text-2xl text-amber-300 font-mono-num leading-none mt-0.5">
                +{upgradePoints}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onClose();
              }}
              title="暂缓突破 (Esc)"
              className="p-2 bg-white/5 hover:bg-white/12 border border-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 3 Selectable Xianxia Cultivation Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
          {choices.map((u, idx) => {
            const curLv = upgradeLevels[u.id] ?? 0;
            const nextLv = Math.min(u.maxLevel, curLv + 1);
            const isShenTong = u.category === '神通';
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  onSelect(u.id);
                }}
                className={`group relative flex flex-col justify-between text-left p-5 transition-all cursor-pointer active:translate-y-[1px] border ${
                  isShenTong
                    ? 'bg-[#1B1830] hover:bg-[#252042] border-amber-400/55 hover:border-amber-300 shadow-lg shadow-purple-950/40'
                    : 'bg-[#161E2E] hover:bg-[#1D283D] border-white/12 hover:border-amber-400/80'
                }`}
              >
                {/* Colored top hairline accent */}
                <div
                  className="absolute top-0 left-0 right-0 h-1"
                  style={{ backgroundColor: u.color }}
                />

                <div>
                  <div className="flex items-center justify-between gap-2 text-xs mb-3">
                    <span
                      className="font-bold tracking-wider"
                      style={{ color: u.color }}
                    >
                      {isShenTong ? '★ 质变神通' : u.category}
                    </span>
                    <span className="font-mono-num text-slate-400 group-hover:text-amber-300">
                      [{idx + 1}] 快捷键
                    </span>
                  </div>

                  <h3 className="font-display text-2xl font-extrabold text-white tracking-wide">
                    {u.name}
                  </h3>

                  <div className="mt-2 font-mono-num text-xs font-bold text-amber-300">
                    {u.shortEffect}
                  </div>

                  <p className="mt-3 text-xs text-slate-300 leading-relaxed">
                    {u.description}
                  </p>
                </div>

                <div className="mt-5 pt-3 border-t border-white/10 flex items-center justify-between text-xs">
                  <span className="font-mono-num text-slate-400">
                    Lv.{curLv} → <span className="text-emerald-300 font-bold">Lv.{nextLv}</span> / {u.maxLevel}
                  </span>
                  <span className="font-bold text-amber-300 group-hover:translate-x-0.5 transition-transform">
                    立即领悟 →
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Footer Tip */}
        <div className="mt-5 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <span>所有领悟神通在本局仙途车轮战中永久生效并可叠加升级</span>
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onClose();
            }}
            className="text-slate-300 hover:text-white underline-offset-4 hover:underline cursor-pointer whitespace-nowrap"
          >
            暂缓选择，继续战斗 (Esc)
          </button>
        </div>
      </div>
    </div>
  );
};
