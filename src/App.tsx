/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { CharacterSelect } from './components/CharacterSelect';
import { CombatHud } from './components/CombatHud';
import { MatchOverModal, MoveListModal, PauseModal } from './components/MatchModals';
import { P2PLobby } from './components/P2PLobby';
import { TitleOverlay } from './components/TitleOverlay';
import { UpgradeModal } from './components/UpgradeModal';
import { soundEngine } from './game/audio';
import { CombatEngine } from './game/engine';
import { InputManager, packInputPacket, unpackInputPacket } from './game/input';
import { CombatRenderer } from './game/renderer';
import { ARENA_HEIGHT, ARENA_WIDTH } from './game/roster';
import {
  FighterId,
  GameMode,
  GameScreen,
  HudSnapshot,
  LocalSubMode,
  P2PConnectionStatus,
  P2PControlMessage,
  StageId,
  UpgradeId,
} from './game/types';
import { ServerlessP2PManager } from './game/webrtc';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<CombatEngine | null>(null);
  const rendererRef = useRef<CombatRenderer | null>(null);
  const inputRef = useRef<InputManager | null>(null);
  const p2pRef = useRef<ServerlessP2PManager | null>(null);

  const [screen, setScreen] = useState<GameScreen>('TITLE_MENU');
  const screenRef = useRef<GameScreen>('TITLE_MENU');
  screenRef.current = screen;

  const [mode, setMode] = useState<GameMode>('SURVIVAL');
  const [localSubMode, setLocalSubMode] = useState<LocalSubMode>('VS_AI');
  const [p1Fighter, setP1Fighter] = useState<FighterId>('blaze');
  const [p2Fighter, setP2Fighter] = useState<FighterId>('frost');
  const [stageId, setStageId] = useState<StageId>('nekketsu');

  const [muted, setMuted] = useState<boolean>(() => soundEngine.isMuted());
  const [showMoveList, setShowMoveList] = useState(false);

  // P2P Lobby state
  const [p2pStatus, setP2pStatus] = useState<P2PConnectionStatus>('IDLE');
  const [p2pStatusMsg, setP2pStatusMsg] = useState('');
  const [p2pRole, setP2pRole] = useState<'host' | 'guest' | null>(null);
  const [p2pRtt, setP2pRtt] = useState<number | null>(null);
  const [offerCode, setOfferCode] = useState('');
  const [answerCode, setAnswerCode] = useState('');
  const [hostReady, setHostReady] = useState(false);
  const [guestReady, setGuestReady] = useState(false);
  const [disconnectBanner, setDisconnectBanner] = useState<string | null>(null);

  // Refs for latest lobby values inside WebRTC callbacks
  const p1FighterRef = useRef(p1Fighter);
  p1FighterRef.current = p1Fighter;
  const p2FighterRef = useRef(p2Fighter);
  p2FighterRef.current = p2Fighter;
  const stageIdRef = useRef(stageId);
  stageIdRef.current = stageId;
  const hostReadyRef = useRef(hostReady);
  hostReadyRef.current = hostReady;
  const guestReadyRef = useRef(guestReady);
  guestReadyRef.current = guestReady;

  const [hud, setHud] = useState<HudSnapshot>(() => {
    const tmp = new CombatEngine();
    return tmp.getHudSnapshot();
  });

  const launchMatch = useCallback(
    (opts: {
      mode: GameMode;
      localSubMode?: LocalSubMode;
      p1: FighterId;
      p2: FighterId;
      stage: StageId;
      isP2PGuest?: boolean;
    }) => {
      const engine = engineRef.current;
      const input = inputRef.current;
      if (!engine || !input) return;

      const isTwoPlayerKeyboard =
        opts.mode === 'LOCAL_VS' && opts.localSubMode === 'LOCAL_2P';
      input.setAllowSoloArrows(!isTwoPlayerKeyboard);
      input.clearAll();

      engine.startMatch({
        mode: opts.mode,
        localSubMode: opts.localSubMode,
        p1Fighter: opts.p1,
        p2Fighter: opts.p2,
        stageId: opts.stage,
        isP2PGuest: opts.isP2PGuest,
      });
      setDisconnectBanner(null);
      setHud(engine.getHudSnapshot());
      setScreen('PLAYING');
    },
    []
  );

  // Initialize isolated engine, renderer, input, and WebRTC P2P manager once
  useEffect(() => {
    const engine = new CombatEngine();
    const renderer = new CombatRenderer();
    engineRef.current = engine;
    rendererRef.current = renderer;
    setHud(engine.getHudSnapshot());

    const input = new InputManager(() => {
      if (screenRef.current !== 'PLAYING') return;
      const eng = engineRef.current;
      if (!eng) return;
      if (eng.phase === 'FIGHT' || eng.phase === 'PAUSED') {
        const nextPaused = eng.phase === 'FIGHT';
        eng.setPaused(nextPaused);
        if (eng.mode === 'P2P' && p2pRef.current?.isConnected()) {
          p2pRef.current.sendControl({ type: 'PAUSE_TOGGLE', paused: nextPaused });
        }
        setHud(eng.getHudSnapshot());
      }
    });
    input.attach();
    inputRef.current = input;

    const p2p = new ServerlessP2PManager({
      onStatusChange: (status, msg) => {
        setP2pStatus(status);
        setP2pStatusMsg(msg ?? '');
        setP2pRole(p2p.role);

        if (status === 'CONNECTED') {
          setDisconnectBanner(null);
          // Exchange initial lobby state once channels open
          if (p2p.role === 'host') {
            p2p.sendControl({
              type: 'LOBBY_SYNC',
              hostFighter: p1FighterRef.current,
              stageId: stageIdRef.current,
              hostReady: hostReadyRef.current,
            });
          } else if (p2p.role === 'guest') {
            p2p.sendControl({
              type: 'GUEST_SYNC',
              guestFighter: p2FighterRef.current,
              guestReady: guestReadyRef.current,
            });
          }
        } else if (status === 'DISCONNECTED' && screenRef.current === 'PLAYING') {
          setDisconnectBanner('P2P 对手连接已断开');
          engine.setPaused(true);
          setHud(engine.getHudSnapshot());
        }
      },
      onPingUpdate: (rtt) => {
        setP2pRtt(rtt);
      },
      onControlMessage: (msg: P2PControlMessage) => {
        if (msg.type === 'LOBBY_SYNC') {
          setP1Fighter(msg.hostFighter);
          setStageId(msg.stageId);
          setHostReady(msg.hostReady);
        } else if (msg.type === 'GUEST_SYNC') {
          setP2Fighter(msg.guestFighter);
          setGuestReady(msg.guestReady);
        } else if (msg.type === 'START_MATCH') {
          setMode('P2P');
          setP1Fighter(msg.hostFighter);
          setP2Fighter(msg.guestFighter);
          setStageId(msg.stageId);
          launchMatch({
            mode: 'P2P',
            p1: msg.hostFighter,
            p2: msg.guestFighter,
            stage: msg.stageId,
            isP2PGuest: p2p.role === 'guest',
          });
        } else if (msg.type === 'REMATCH') {
          launchMatch({
            mode: 'P2P',
            p1: p1FighterRef.current,
            p2: p2FighterRef.current,
            stage: stageIdRef.current,
            isP2PGuest: p2p.role === 'guest',
          });
        } else if (msg.type === 'RETURN_LOBBY') {
          setScreen('P2P_LOBBY');
          engine.startDemoAttract();
        } else if (msg.type === 'PAUSE_TOGGLE') {
          engine.setPaused(msg.paused);
          setHud(engine.getHudSnapshot());
        }
      },
      onInputPacket: (pkt) => {
        if (p2p.role === 'host') {
          engine.setRemoteInput(unpackInputPacket(pkt));
        }
      },
      onStatePacket: (pkt) => {
        if (p2p.role === 'guest') {
          engine.applyP2PState(pkt);
        }
      },
    });
    p2pRef.current = p2p;

    // Isolated 60fps Canvas animation loop
    let rafId = 0;
    let lastTime = performance.now();
    let hudTick = 0;
    let netTick = 0;

    const loop = (now: number) => {
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.min(rawDt, 0.05);

      const p1Inp = input.samplePlayer(0);
      const p2Inp = input.samplePlayer(1);
      input.flushEdges();

      // P2P Guest streams its local controls (using P1 WASD+JKL+UIO) to Host at 60Hz
      if (
        screenRef.current === 'PLAYING' &&
        engine.mode === 'P2P' &&
        p2p.isConnected() &&
        p2p.role === 'guest'
      ) {
        p2p.sendInput(packInputPacket(engine.frameCount, p1Inp));
      }

      engine.step(dt, p1Inp, p2Inp);

      // P2P Host streams compact authoritative snapshots at 30Hz (or immediately on FX)
      if (
        screenRef.current === 'PLAYING' &&
        engine.mode === 'P2P' &&
        p2p.isConnected() &&
        p2p.role === 'host'
      ) {
        netTick++;
        if (netTick >= 2) {
          netTick = 0;
          p2p.sendState(engine.exportP2PState());
        }
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          renderer.render(ctx, engine, dt);
        }
      }

      // Throttled HUD snapshot push (~20Hz) so React never burdens 60fps loop
      hudTick++;
      if (hudTick >= 3 && screenRef.current === 'PLAYING') {
        hudTick = 0;
        setHud(engine.getHudSnapshot());
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);

    const onCombatHotkeys = (e: KeyboardEvent) => {
      if (screenRef.current !== 'PLAYING') return;
      const eng = engineRef.current;
      if (!eng) return;

      if (e.code === 'KeyE') {
        if (eng.mode !== 'SURVIVAL' || eng.phase !== 'FIGHT' || eng.upgradePoints <= 0) {
          return;
        }
        e.preventDefault();
        if (eng.openUpgradePicker(false)) {
          soundEngine.playUiClick();
          setHud(eng.getHudSnapshot());
        }
      } else if (e.code === 'KeyR') {
        if (eng.phase !== 'FIGHT') return;
        e.preventDefault();
        eng.triggerPlayerSkill('AWAKEN');
        setHud(eng.getHudSnapshot());
      }
    };
    window.addEventListener('keydown', onCombatHotkeys);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onCombatHotkeys);
      input.detach();
      p2p.close(false);
    };
  }, [launchMatch]);

  const handleToggleMute = () => {
    const next = soundEngine.toggleMute();
    setMuted(next);
  };

  const handleCreateRoom = async () => {
    const p2p = p2pRef.current;
    if (!p2p) return;
    setOfferCode('');
    setAnswerCode('');
    setHostReady(false);
    setGuestReady(false);
    const code = await p2p.createHostOffer();
    setOfferCode(code);
  };

  const handleHostAcceptAnswer = async (code: string) => {
    const p2p = p2pRef.current;
    if (!p2p) return;
    await p2p.acceptHostAnswer(code);
  };

  const handleGuestAcceptOffer = async (code: string) => {
    const p2p = p2pRef.current;
    if (!p2p) return;
    setAnswerCode('');
    setHostReady(false);
    setGuestReady(false);
    const ans = await p2p.acceptOfferAndCreateAnswer(code);
    setAnswerCode(ans);
  };

  const handleDisconnectP2P = () => {
    p2pRef.current?.close(true);
    setOfferCode('');
    setAnswerCode('');
    setP2pRtt(null);
    setHostReady(false);
    setGuestReady(false);
    setDisconnectBanner(null);
  };

  const handleP2PSelectFighter = (id: FighterId) => {
    const p2p = p2pRef.current;
    if (!p2p) return;
    if (p2p.role === 'host') {
      setP1Fighter(id);
      p2p.sendControl({
        type: 'LOBBY_SYNC',
        hostFighter: id,
        stageId: stageIdRef.current,
        hostReady: hostReadyRef.current,
      });
    } else if (p2p.role === 'guest') {
      setP2Fighter(id);
      p2p.sendControl({
        type: 'GUEST_SYNC',
        guestFighter: id,
        guestReady: guestReadyRef.current,
      });
    }
  };

  const handleP2PSelectStage = (id: StageId) => {
    const p2p = p2pRef.current;
    if (!p2p || p2p.role !== 'host') return;
    setStageId(id);
    p2p.sendControl({
      type: 'LOBBY_SYNC',
      hostFighter: p1FighterRef.current,
      stageId: id,
      hostReady: hostReadyRef.current,
    });
  };

  const handleP2PToggleReady = () => {
    const p2p = p2pRef.current;
    if (!p2p) return;
    if (p2p.role === 'host') {
      const next = !hostReadyRef.current;
      setHostReady(next);
      p2p.sendControl({
        type: 'LOBBY_SYNC',
        hostFighter: p1FighterRef.current,
        stageId: stageIdRef.current,
        hostReady: next,
      });
    } else if (p2p.role === 'guest') {
      const next = !guestReadyRef.current;
      setGuestReady(next);
      p2p.sendControl({
        type: 'GUEST_SYNC',
        guestFighter: p2FighterRef.current,
        guestReady: next,
      });
    }
  };

  const handleStartP2PMatch = () => {
    const p2p = p2pRef.current;
    if (!p2p || p2p.role !== 'host' || !p2p.isConnected()) return;
    setMode('P2P');
    p2p.sendControl({
      type: 'START_MATCH',
      hostFighter: p1Fighter,
      guestFighter: p2Fighter,
      stageId,
    });
    launchMatch({
      mode: 'P2P',
      p1: p1Fighter,
      p2: p2Fighter,
      stage: stageId,
      isP2PGuest: false,
    });
  };

  const handleQuitToTitle = () => {
    if (mode === 'P2P') {
      handleDisconnectP2P();
    }
    engineRef.current?.startDemoAttract();
    setDisconnectBanner(null);
    setScreen('TITLE_MENU');
  };

  const handleRematch = () => {
    if (mode === 'P2P') {
      if (p2pRef.current?.role === 'host' && p2pRef.current.isConnected()) {
        p2pRef.current.sendControl({ type: 'REMATCH' });
        launchMatch({
          mode: 'P2P',
          p1: p1Fighter,
          p2: p2Fighter,
          stage: stageId,
          isP2PGuest: false,
        });
      }
      return;
    }
    launchMatch({
      mode,
      localSubMode,
      p1: p1Fighter,
      p2: p2Fighter,
      stage: stageId,
    });
  };

  const handleContinueWave = () => {
    const eng = engineRef.current;
    if (!eng) return;
    inputRef.current?.clearAll();
    eng.continueSurvivalWave();
    setHud(eng.getHudSnapshot());
  };

  const handleResume = () => {
    engineRef.current?.setPaused(false);
    if (mode === 'P2P' && p2pRef.current?.isConnected()) {
      p2pRef.current.sendControl({ type: 'PAUSE_TOGGLE', paused: false });
    }
    if (engineRef.current) setHud(engineRef.current.getHudSnapshot());
  };

  const handlePauseToggle = () => {
    const eng = engineRef.current;
    if (!eng) return;
    const nextPaused = eng.phase !== 'PAUSED';
    eng.setPaused(nextPaused);
    if (mode === 'P2P' && p2pRef.current?.isConnected()) {
      p2pRef.current.sendControl({ type: 'PAUSE_TOGGLE', paused: nextPaused });
    }
    setHud(eng.getHudSnapshot());
  };

  const handleOpenUpgrade = () => {
    const eng = engineRef.current;
    if (!eng) return;
    if (eng.openUpgradePicker(false)) {
      soundEngine.playUiClick();
      setHud(eng.getHudSnapshot());
    }
  };

  const handleSelectUpgrade = (id: UpgradeId) => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.selectUpgrade(id);
    inputRef.current?.clearAll();
    setHud(eng.getHudSnapshot());
  };

  const handleCloseUpgrade = () => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.closeUpgradePicker();
    inputRef.current?.clearAll();
    setHud(eng.getHudSnapshot());
  };

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#090D14] flex items-center justify-center">
      {/* Isolated full-viewport 2.5D Game Canvas (Never re-rendered by HUD ticks) */}
      <canvas
        ref={canvasRef}
        width={ARENA_WIDTH}
        height={ARENA_HEIGHT}
        className="w-full h-full object-contain block"
      />

      {/* Screen 1: Full-Viewport Title Overlay over live exhibition duel */}
      {screen === 'TITLE_MENU' && (
        <TitleOverlay
          bestWave={hud.stats.bestSurvivalWave}
          muted={muted}
          onToggleMute={handleToggleMute}
          onStartSurvival={() => {
            setMode('SURVIVAL');
            setScreen('CHARACTER_SELECT');
          }}
          onOpenP2P={() => {
            setMode('P2P');
            setScreen('P2P_LOBBY');
          }}
          onOpenLocalVs={() => {
            setMode('LOCAL_VS');
            setScreen('CHARACTER_SELECT');
          }}
          onOpenMoveList={() => setShowMoveList(true)}
        />
      )}

      {/* Screen 2: Fighter & Stage Selection (Survival / Local VS) */}
      {screen === 'CHARACTER_SELECT' && (
        <CharacterSelect
          mode={mode}
          localSubMode={localSubMode}
          p1Fighter={p1Fighter}
          p2Fighter={p2Fighter}
          stageId={stageId}
          onChangeLocalSubMode={setLocalSubMode}
          onSelectP1={setP1Fighter}
          onSelectP2={setP2Fighter}
          onSelectStage={setStageId}
          onBack={() => setScreen('TITLE_MENU')}
          onStart={() =>
            launchMatch({
              mode,
              localSubMode,
              p1: p1Fighter,
              p2: p2Fighter,
              stage: stageId,
            })
          }
        />
      )}

      {/* Screen 3: 100% Zero-Server WebRTC P2P Lobby */}
      {screen === 'P2P_LOBBY' && (
        <P2PLobby
          status={p2pStatus}
          statusMessage={p2pStatusMsg}
          role={p2pRole}
          rttMs={p2pRtt}
          offerCode={offerCode}
          answerCode={answerCode}
          hostFighter={p1Fighter}
          guestFighter={p2Fighter}
          stageId={stageId}
          hostReady={hostReady}
          guestReady={guestReady}
          onCreateRoom={handleCreateRoom}
          onHostAcceptAnswer={handleHostAcceptAnswer}
          onGuestAcceptOffer={handleGuestAcceptOffer}
          onDisconnect={handleDisconnectP2P}
          onBack={() => setScreen('TITLE_MENU')}
          onSelectFighter={handleP2PSelectFighter}
          onSelectStage={handleP2PSelectStage}
          onToggleReady={handleP2PToggleReady}
          onStartP2PMatch={handleStartP2PMatch}
        />
      )}

      {/* Screen 4: Active Gameplay HUD & Modals */}
      {screen === 'PLAYING' && (
        <>
          <CombatHud
            hud={hud}
            muted={muted}
            p2pRtt={p2pRtt}
            p2pRole={p2pRole}
            onToggleMute={handleToggleMute}
            onPause={handlePauseToggle}
            onOpenUpgrade={handleOpenUpgrade}
            onCastSkill={(action) => {
              engineRef.current?.triggerPlayerSkill(action);
            }}
            onOpenMoveList={() => {
              engineRef.current?.setPaused(true);
              if (engineRef.current) setHud(engineRef.current.getHudSnapshot());
              setShowMoveList(true);
            }}
          />

          {!disconnectBanner &&
            hud.phase === 'UPGRADE_PICK' &&
            hud.upgradeChoices &&
            hud.upgradeChoices.length > 0 && (
              <UpgradeModal
                realmName={hud.realmName}
                wave={hud.wave}
                upgradePoints={hud.upgradePoints}
                upgradeLevels={hud.upgradeLevels}
                choices={hud.upgradeChoices}
                onSelect={handleSelectUpgrade}
                onClose={handleCloseUpgrade}
              />
            )}

          {disconnectBanner && (
            <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-4">
              <div className="w-full max-w-sm bg-[#131924] border border-red-500/40 p-6 text-center">
                <h2 className="font-display text-2xl font-extrabold text-white">
                  {disconnectBanner}
                </h2>
                <p className="text-xs text-slate-400 mt-2 mb-5">
                  端对端数据通道已关闭，您可以返回联机大厅重新生成邀请码直连。
                </p>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      handleDisconnectP2P();
                      engineRef.current?.startDemoAttract();
                      setScreen('P2P_LOBBY');
                    }}
                    className="flex-1 py-2.5 bg-sky-600 hover:bg-sky-500 text-white text-sm font-bold cursor-pointer"
                  >
                    返回 P2P 大厅
                  </button>
                  <button
                    type="button"
                    onClick={handleQuitToTitle}
                    className="px-4 py-2.5 bg-white/10 hover:bg-white/15 text-slate-200 text-sm cursor-pointer"
                  >
                    回主页
                  </button>
                </div>
              </div>
            </div>
          )}

          {!disconnectBanner && hud.phase === 'PAUSED' && !showMoveList && (
            <PauseModal
              isP2P={mode === 'P2P'}
              onResume={handleResume}
              onRestart={handleRematch}
              onOpenMoveList={() => setShowMoveList(true)}
              onQuitToTitle={handleQuitToTitle}
            />
          )}

          {!disconnectBanner && hud.phase === 'MATCH_OVER' && (
            <MatchOverModal
              hud={hud}
              isP2PGuest={mode === 'P2P' && p2pRole === 'guest'}
              onContinueWave={mode === 'SURVIVAL' ? handleContinueWave : undefined}
              onRematch={handleRematch}
              onChangeSetup={() => {
                if (mode === 'P2P') {
                  if (p2pRef.current?.role === 'host' && p2pRef.current.isConnected()) {
                    p2pRef.current.sendControl({ type: 'RETURN_LOBBY' });
                  }
                  engineRef.current?.startDemoAttract();
                  setScreen('P2P_LOBBY');
                } else {
                  engineRef.current?.startDemoAttract();
                  setScreen('CHARACTER_SELECT');
                }
              }}
              onQuitToTitle={handleQuitToTitle}
            />
          )}
        </>
      )}

      {/* Move List & Mechanics Guide Modal */}
      {showMoveList && (
        <MoveListModal
          onClose={() => {
            setShowMoveList(false);
          }}
        />
      )}
    </main>
  );
}
