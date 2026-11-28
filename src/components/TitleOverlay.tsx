import React, { useEffect } from 'react';
import { BookOpen, Swords, Users, Volume2, VolumeX, Wifi } from 'lucide-react';
import { soundEngine } from '../game/audio';

interface TitleOverlayProps {
  bestWave: number;
  muted: boolean;
  onToggleMute: () => void;
  onStartSurvival: () => void;
  onOpenP2P: () => void;
  onOpenLocalVs: () => void;
  onOpenMoveList: () => void;
}

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  bestWave,
  muted,
  onToggleMute,
  onStartSurvival,
  onOpenP2P,
  onOpenLocalVs,
  onOpenMoveList,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        soundEngine.playUiClick();
        onStartSurvival();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onStartSurvival]);

  return (
    <div className="fixed inset-0 z-20 flex flex-col justify-between p-8 md:p-12 pointer-events-none">
      {/* Measured directional scrim over left/bottom negative space for high contrast over live exhibition fight */}
      <div
        className="fixed inset-0 -z-10"
        style={{
          background:
            'linear-gradient(105deg, rgba(10,14,22,0.88) 0%, rgba(10,14,22,0.58) 44%, rgba(10,14,22,0.12) 100%)',
        }}
      />

      {/* Top row: quiet best record + mute affordance */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3 text-xs tracking-wide text-slate-300">
          <span>古风仙侠 2.5D 御空乱斗</span>
          <span aria-hidden="true" className="text-slate-500">·</span>
          <span>零服务器 WebRTC P2P</span>
          {bestWave > 0 && (
            <>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span className="text-amber-400 font-mono-num">仙途车轮最高纪录 第 {bestWave} 重劫</span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            onToggleMute();
          }}
          className="pointer-events-auto flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#141A24]/90 border border-white/10 hover:border-white/25 hover:text-white transition-colors cursor-pointer"
          aria-label={muted ? '取消静音' : '静音'}
        >
          {muted ? <VolumeX className="w-4 h-4 text-slate-400" /> : <Volume2 className="w-4 h-4 text-amber-400" />}
          <span>{muted ? '音效已关' : '音效开启'}</span>
        </button>
      </div>

      {/* Center-Left Focal Anchor: Bespoke inline SVG Xianxia Title Lockup & Action Stack */}
      <div className="max-w-xl my-auto">
        <svg
          viewBox="0 0 540 136"
          className="w-full max-w-[490px] h-auto mb-5 overflow-visible"
          role="img"
          aria-label="九霄斗魂 仙侠2.5D轻功仙战"
        >
          <defs>
            <linearGradient id="sbTitleGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FEFCE8" />
              <stop offset="55%" stopColor="#FDE68A" />
              <stop offset="100%" stopColor="#F59E0B" />
            </linearGradient>
            <linearGradient id="sbSlashGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#DC2626" />
              <stop offset="52%" stopColor="#F59E0B" />
              <stop offset="100%" stopColor="#34D399" stopOpacity="0" />
            </linearGradient>
          </defs>
          {/* Ink-gold flying sword slash & jade cloud ribbon backing */}
          <polygon points="8,78 486,44 452,64 0,90" fill="url(#sbSlashGrad)" opacity="0.9" />
          <polygon points="24,98 340,82 326,88 18,102" fill="#34D399" opacity="0.6" />

          {/* Main Chinese Xianxia Calligraphic Title */}
          <text
            x="4"
            y="74"
            fill="#090D14"
            stroke="#090D14"
            strokeWidth="12"
            strokeLinejoin="round"
            fontFamily="'Noto Serif SC', 'Noto Sans SC', serif"
            fontWeight="900"
            fontSize="74"
            letterSpacing="8"
          >
            九霄斗魂
          </text>
          <text
            x="4"
            y="74"
            fill="url(#sbTitleGrad)"
            fontFamily="'Noto Serif SC', 'Noto Sans SC', serif"
            fontWeight="900"
            fontSize="74"
            letterSpacing="8"
          >
            九霄斗魂
          </text>

          {/* Classical Subtitle */}
          <text
            x="8"
            y="122"
            fill="#34D399"
            fontFamily="'Noto Serif SC', 'Noto Sans SC', serif"
            fontWeight="700"
            fontSize="22"
            letterSpacing="6"
          >
            踏云轻功 · 御剑仙术 · 零服直连
          </text>
        </svg>

        <p className="text-sm md:text-base text-slate-300 leading-relaxed max-w-md mb-8">
          轻功 6+ 段踏云直上九霄、长按 K 御空悬停（随境界持续延长）！一键自动追踪仙术、缩地成寸瞬移锁敌、360° 乾坤护盾吸收弹反，车轮战斩敌即可三选一突破神通。
        </p>

        {/* Action stack: 1 clear dominant CTA + clean secondary mode actions */}
        <div className="flex flex-col gap-3 max-w-sm pointer-events-auto">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onStartSurvival();
            }}
            className="arcade-cut group flex items-center justify-between px-6 py-4 bg-red-700 hover:bg-red-600 active:translate-y-[1px] text-amber-50 font-bold text-base tracking-wide transition-all cursor-pointer shadow-lg shadow-red-950/50 border border-amber-400/35"
          >
            <span className="flex items-center gap-3 whitespace-nowrap">
              <Swords className="w-5 h-5 text-amber-300" />
              开始仙途车轮战
            </span>
            <span className="font-mono-num text-xs text-amber-200/85">ENTER</span>
          </button>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onOpenP2P();
              }}
              className="arcade-cut-sm flex items-center justify-center gap-2 px-4 py-3 bg-[#171E2B] hover:bg-[#1F293B] border border-emerald-400/35 hover:border-emerald-400/70 text-emerald-100 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
            >
              <Wifi className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>P2P 仙盟直连</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onOpenLocalVs();
              }}
              className="arcade-cut-sm flex items-center justify-center gap-2 px-4 py-3 bg-[#171E2B] hover:bg-[#1F293B] border border-white/15 hover:border-white/30 text-slate-100 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
            >
              <Users className="w-4 h-4 text-amber-400 shrink-0" />
              <span>同机切磋 / 2P</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onOpenMoveList();
            }}
            className="self-start mt-1 flex items-center gap-2 py-1.5 text-sm text-slate-300 hover:text-amber-400 transition-colors cursor-pointer"
          >
            <BookOpen className="w-4 h-4" />
            <span>查看轻功仙术与境界升级指南</span>
          </button>
        </div>
      </div>

      {/* Bottom single flat control-hint line */}
      <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-slate-300/90 border-t border-white/10 pt-4">
        <div className="font-mono-num tracking-wide">
          WASD 移步 · K 多段轻功(空中长按御空) · J 自动锁敌连斩 · U/1追踪仙术 · I/Q缩地瞬移 · O/3锁敌大招 · L格挡吸收弹反
        </div>
        <div className="text-slate-400">按 Enter 或 Space 快速入局</div>
      </div>
    </div>
  );
};
