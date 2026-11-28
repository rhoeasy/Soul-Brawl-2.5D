import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { HudFighterSnapshot } from '../game/types';

interface ComboCounterProps {
  fighter: HudFighterSnapshot | null;
  align: 'left' | 'right';
}

interface ComboTier {
  label: string;
  enLabel: string;
  gradientClass: string;
  accentHex: string;
  numberSizeClass: string;
  peakScale: number;
}

function getComboTier(hits: number): ComboTier {
  if (hits >= 10) {
    return {
      label: '无双连破',
      enLabel: 'UNSTOPPABLE',
      gradientClass: 'from-white via-amber-200 to-red-500',
      accentHex: '#FDE047',
      numberSizeClass: 'text-7xl',
      peakScale: 1.52,
    };
  }
  if (hits >= 7) {
    return {
      label: '暴烈压制',
      enLabel: 'BRUTAL',
      gradientClass: 'from-amber-200 via-red-500 to-rose-600',
      accentHex: '#EF4444',
      numberSizeClass: 'text-[4rem]',
      peakScale: 1.44,
    };
  }
  if (hits >= 4) {
    return {
      label: '连击狂潮',
      enLabel: 'GREAT',
      gradientClass: 'from-yellow-200 via-orange-400 to-red-500',
      accentHex: '#F97316',
      numberSizeClass: 'text-6xl',
      peakScale: 1.36,
    };
  }
  return {
    label: '连段命中',
    enLabel: 'COMBO',
    gradientClass: 'from-amber-100 via-amber-300 to-amber-500',
    accentHex: '#F59E0B',
    numberSizeClass: 'text-5xl',
    peakScale: 1.28,
  };
}

export const ComboCounter: React.FC<ComboCounterProps> = ({ fighter, align }) => {
  const isRight = align === 'right';
  const isActiveCombo = Boolean(fighter && fighter.comboCount >= 2);
  const isSettling = Boolean(
    fighter &&
      !isActiveCombo &&
      fighter.comboFinishTimer > 0 &&
      fighter.lastComboHits >= 2 &&
      fighter.lastComboDamage > 0
  );

  const activeHits = fighter?.comboCount ?? 0;
  const activeDamage = fighter?.comboDamage ?? 0;
  const timerRatio = fighter?.comboTimerRatio ?? 0;

  const finalHits = fighter?.lastComboHits ?? 0;
  const finalDamage = fighter?.lastComboDamage ?? 0;

  const activeTier = getComboTier(activeHits);
  const finalTier = getComboTier(finalHits);

  return (
    <div
      className={`min-h-[104px] min-w-[210px] flex flex-col justify-end pointer-events-none select-none ${
        isRight ? 'items-end text-right' : 'items-start text-left'
      }`}
    >
      <AnimatePresence mode="wait">
        {isActiveCombo && (
          <motion.div
            key="active-combo"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6, transition: { duration: 0.14 } }}
            transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
            className={`flex flex-col ${isRight ? 'items-end' : 'items-start'}`}
          >
            {/* Tier Rank Label */}
            <div
              className={`flex items-center gap-2 text-xs font-extrabold tracking-widest uppercase drop-shadow-[0_2px_0_rgba(0,0,0,0.9)] ${
                isRight ? 'flex-row-reverse' : 'flex-row'
              }`}
              style={{ color: activeTier.accentHex }}
            >
              <span>{activeTier.label}</span>
              <span aria-hidden="true" className="text-white/40">·</span>
              <span className="font-display italic tracking-wider">{activeTier.enLabel}</span>
            </div>

            {/* Dynamic Popping Hit Number + HITS Lockup */}
            <div
              className={`flex items-baseline gap-2 leading-none mt-0.5 ${
                isRight ? 'flex-row-reverse' : 'flex-row'
              }`}
            >
              <motion.span
                key={`hit-${activeHits}`}
                initial={{
                  scale: activeTier.peakScale,
                  rotate: isRight ? 5 : -5,
                }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{
                  type: 'spring',
                  stiffness: 520,
                  damping: 22,
                  mass: 0.6,
                }}
                className={`inline-block font-display font-extrabold italic font-mono-num bg-gradient-to-b ${activeTier.gradientClass} bg-clip-text text-transparent drop-shadow-[0_4px_0_rgba(6,9,14,0.95)] ${activeTier.numberSizeClass}`}
              >
                {activeHits}
              </motion.span>
              <span className="font-display font-extrabold italic text-2xl text-white tracking-wider drop-shadow-[0_3px_0_rgba(6,9,14,0.95)]">
                HITS
              </span>
            </div>

            {/* Live Accumulated Combo Damage + Window Decay Gauge */}
            <div className={`w-44 mt-1.5 flex flex-col ${isRight ? 'items-end' : 'items-start'}`}>
              <div className="w-full h-1.5 bg-[#090D14]/90 border border-white/15 skew-bar overflow-hidden">
                <div
                  className="h-full transition-[width] duration-75"
                  style={{
                    width: `${Math.round(timerRatio * 100)}%`,
                    marginLeft: isRight ? 'auto' : 0,
                    backgroundColor: activeTier.accentHex,
                  }}
                />
              </div>
              <div
                className={`mt-1 flex items-center gap-1.5 text-xs font-mono-num font-bold text-slate-100 drop-shadow-[0_2px_0_rgba(0,0,0,0.95)] ${
                  isRight ? 'flex-row-reverse' : 'flex-row'
                }`}
              >
                <span className="text-slate-300 font-normal">连段伤害</span>
                <span style={{ color: activeTier.accentHex }}>{activeDamage} DMG</span>
              </div>
            </div>
          </motion.div>
        )}

        {isSettling && (
          <motion.div
            key={`settle-${finalHits}-${finalDamage}`}
            initial={{ opacity: 0, scale: 1.14, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, y: -10, transition: { duration: 0.2 } }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="arcade-cut-sm bg-[#0D121B]/92 border border-white/15 px-4 py-2.5 min-w-[192px]"
          >
            {/* Top gradient accent rule */}
            <div
              className="h-[2px] w-full mb-2"
              style={{ backgroundColor: finalTier.accentHex }}
            />
            <div
              className={`flex items-center justify-between gap-3 text-[11px] font-bold tracking-wide ${
                isRight ? 'flex-row-reverse' : 'flex-row'
              }`}
            >
              <span className="text-slate-300">连段结算</span>
              <span className="font-mono-num" style={{ color: finalTier.accentHex }}>
                {finalHits} HITS · {finalTier.label}
              </span>
            </div>
            <div
              className={`mt-1 flex items-baseline justify-between gap-3 ${
                isRight ? 'flex-row-reverse' : 'flex-row'
              }`}
            >
              <span className="text-[11px] text-slate-400">总计伤害</span>
              <span
                className={`font-display font-extrabold italic font-mono-num text-3xl leading-none bg-gradient-to-b ${finalTier.gradientClass} bg-clip-text text-transparent`}
              >
                -{finalDamage}
                <span className="text-sm ml-1 text-slate-200 not-italic">DMG</span>
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
