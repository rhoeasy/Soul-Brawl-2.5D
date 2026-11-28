import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Unplug,
  Wifi,
} from 'lucide-react';
import { soundEngine } from '../game/audio';
import { FIGHTER_LIST, FIGHTER_ROSTER, STAGE_LIST } from '../game/roster';
import { FighterId, P2PConnectionStatus, StageId } from '../game/types';

interface P2PLobbyProps {
  status: P2PConnectionStatus;
  statusMessage: string;
  role: 'host' | 'guest' | null;
  rttMs: number | null;
  offerCode: string;
  answerCode: string;
  hostFighter: FighterId;
  guestFighter: FighterId;
  stageId: StageId;
  hostReady: boolean;
  guestReady: boolean;
  onCreateRoom: () => Promise<void>;
  onHostAcceptAnswer: (code: string) => Promise<void>;
  onGuestAcceptOffer: (code: string) => Promise<void>;
  onDisconnect: () => void;
  onBack: () => void;
  onSelectFighter: (id: FighterId) => void;
  onSelectStage: (id: StageId) => void;
  onToggleReady: () => void;
  onStartP2PMatch: () => void;
}

export const P2PLobby: React.FC<P2PLobbyProps> = ({
  status,
  statusMessage,
  role,
  rttMs,
  offerCode,
  answerCode,
  hostFighter,
  guestFighter,
  stageId,
  hostReady,
  guestReady,
  onCreateRoom,
  onHostAcceptAnswer,
  onGuestAcceptOffer,
  onDisconnect,
  onBack,
  onSelectFighter,
  onSelectStage,
  onToggleReady,
  onStartP2PMatch,
}) => {
  const [tab, setTab] = useState<'host' | 'guest'>('host');
  const [inputCode, setInputCode] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isConnected = status === 'CONNECTED';

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      soundEngine.playUiClick();
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setLocalError('无法自动写入剪贴板，请手动全选复制上方邀请码');
    }
  };

  const handleCreateOffer = async () => {
    setLocalError(null);
    setBusy(true);
    try {
      await onCreateRoom();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '创建房间失败');
    } finally {
      setBusy(false);
    }
  };

  const handleHostApplyAnswer = async () => {
    if (!inputCode.trim()) {
      setLocalError('请先粘贴对手发回的应答码（SB-ANS-...）');
      return;
    }
    setLocalError(null);
    setBusy(true);
    try {
      await onHostAcceptAnswer(inputCode.trim());
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '应答码解析失败');
    } finally {
      setBusy(false);
    }
  };

  const handleGuestGenerateAnswer = async () => {
    if (!inputCode.trim()) {
      setLocalError('请先粘贴房主发来的邀请码（SB-OFFER-...）');
      return;
    }
    setLocalError(null);
    setBusy(true);
    try {
      await onGuestAcceptOffer(inputCode.trim());
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '邀请码解析失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-[#0C1017]/96 text-slate-100 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 px-6 md:px-10 py-4 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onDisconnect();
              onBack();
            }}
            className="flex items-center gap-2 px-3 py-1.5 text-sm text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>返回主页</span>
          </button>
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-wide text-white leading-none">
              九霄斗魂 · 零服务器 P2P 仙盟直连
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              纯浏览器端对端直连，无需任何服务器 · 局域网毫秒级直连，公网自动 STUN 打洞
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 text-xs">
          {isConnected ? (
            <>
              <span className="flex items-center gap-2 text-emerald-400 font-semibold">
                <Wifi className="w-4 h-4" />
                <span>P2P 已直连</span>
                {rttMs !== null && (
                  <span className="font-mono-num text-slate-300">· {rttMs} ms</span>
                )}
              </span>
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  onDisconnect();
                  setInputCode('');
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-red-300 bg-red-950/40 border border-red-500/30 hover:border-red-400 transition-colors cursor-pointer"
              >
                <Unplug className="w-3.5 h-3.5" />
                断开连接
              </button>
            </>
          ) : (
            <span className="text-slate-400">{statusMessage || '尚未建立连接'}</span>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 max-w-5xl w-full mx-auto px-6 md:px-10 py-6">
        {!isConnected ? (
          <div className="space-y-6">
            {/* Role Switcher */}
            <div className="flex items-center gap-1 p-1 bg-[#141B26] border border-white/10 w-fit">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  if (role === 'guest') onDisconnect();
                  setTab('host');
                  setInputCode('');
                  setLocalError(null);
                }}
                className={`px-5 py-2.5 text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  tab === 'host' ? 'bg-red-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                我是房主（创建邀请码 · P1）
              </button>
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  if (role === 'host') onDisconnect();
                  setTab('guest');
                  setInputCode('');
                  setLocalError(null);
                }}
                className={`px-5 py-2.5 text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  tab === 'guest' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                我是客机（粘贴邀请码 · P2）
              </button>
            </div>

            {localError && (
              <div className="px-4 py-3 bg-red-950/50 border border-red-500/40 text-sm text-red-200">
                {localError}
              </div>
            )}

            {status === 'ERROR' && (
              <div className="px-4 py-3 bg-amber-950/50 border border-amber-500/40 text-sm text-amber-200">
                {statusMessage}
              </div>
            )}

            {tab === 'host' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Step 1: Generate & Copy Offer */}
                <div className="bg-[#131924] border border-white/10 p-6 flex flex-col justify-between gap-4">
                  <div>
                    <div className="text-xs font-mono-num text-red-400 font-bold">STEP 01</div>
                    <h2 className="text-lg font-bold text-white mt-1">生成房主邀请码</h2>
                    <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                      点击下方按钮自动收集您的局域网与公网连接通道，生成压缩邀请码后发给好友（微信 / QQ / 局域网聊天均可）。
                    </p>

                    {offerCode ? (
                      <div className="mt-4">
                        <textarea
                          readOnly
                          value={offerCode}
                          rows={4}
                          className="w-full p-3 bg-[#0B0F16] border border-white/15 font-mono-num text-xs text-emerald-300 break-all resize-none focus:outline-none"
                        />
                        <div className="flex items-center gap-2 mt-2.5">
                          <button
                            type="button"
                            onClick={() => copyText(offerCode, 'offer')}
                            className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors cursor-pointer"
                          >
                            {copiedKey === 'offer' ? (
                              <>
                                <Check className="w-4 h-4 text-emerald-400" />
                                已复制邀请码
                              </>
                            ) : (
                              <>
                                <Copy className="w-4 h-4" />
                                一键复制邀请码
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={handleCreateOffer}
                            disabled={busy}
                            className="px-3 py-2.5 bg-white/5 hover:bg-white/10 text-slate-300 text-xs transition-colors cursor-pointer"
                            title="重新生成"
                          >
                            <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={handleCreateOffer}
                        disabled={busy}
                        className="arcade-cut-sm mt-5 w-full flex items-center justify-center gap-2 py-3.5 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-bold text-sm transition-colors cursor-pointer"
                      >
                        {busy ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            正在收集局域网/公网地址...
                          </>
                        ) : (
                          <>
                            <Link2 className="w-4 h-4" />
                            创建零服务器联机房
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* Step 2: Paste Guest Answer */}
                <div className="bg-[#131924] border border-white/10 p-6 flex flex-col justify-between gap-4">
                  <div>
                    <div className="text-xs font-mono-num text-amber-400 font-bold">STEP 02</div>
                    <h2 className="text-lg font-bold text-white mt-1">粘贴对手应答码并直连</h2>
                    <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                      对手在“客机”页粘贴您的邀请码后会生成一段 <span className="font-mono-num text-slate-300">SB-ANS-</span> 应答码，将其粘贴在此即可瞬间打通 P2P 直连。
                    </p>

                    <textarea
                      value={inputCode}
                      onChange={(e) => setInputCode(e.target.value)}
                      placeholder="在此粘贴对手发回的 SB-ANS-... 应答码"
                      rows={4}
                      disabled={!offerCode}
                      className="mt-4 w-full p-3 bg-[#0B0F16] border border-white/15 focus:border-amber-400 font-mono-num text-xs text-slate-100 placeholder:text-slate-600 resize-none focus:outline-none disabled:opacity-40"
                    />

                    <button
                      type="button"
                      onClick={handleHostApplyAnswer}
                      disabled={!offerCode || !inputCode.trim() || busy}
                      className="arcade-cut-sm mt-3 w-full flex items-center justify-center gap-2 py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-bold text-sm transition-colors cursor-pointer"
                    >
                      {status === 'CONNECTING' ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          正在打洞握手...
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-4 h-4" />
                          确认应答码 · 建立 P2P 直连
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Guest Step 1: Paste Host Offer */}
                <div className="bg-[#131924] border border-white/10 p-6 flex flex-col justify-between gap-4">
                  <div>
                    <div className="text-xs font-mono-num text-sky-400 font-bold">STEP 01</div>
                    <h2 className="text-lg font-bold text-white mt-1">粘贴房主邀请码</h2>
                    <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                      粘贴房主发来的 <span className="font-mono-num text-slate-300">SB-OFFER-</span> 邀请码，系统将为您生成专属应答码。
                    </p>

                    <textarea
                      value={inputCode}
                      onChange={(e) => setInputCode(e.target.value)}
                      placeholder="在此粘贴房主发来的 SB-OFFER-... 邀请码"
                      rows={4}
                      className="mt-4 w-full p-3 bg-[#0B0F16] border border-white/15 focus:border-sky-400 font-mono-num text-xs text-slate-100 placeholder:text-slate-600 resize-none focus:outline-none"
                    />

                    <button
                      type="button"
                      onClick={handleGuestGenerateAnswer}
                      disabled={!inputCode.trim() || busy}
                      className="arcade-cut-sm mt-3 w-full flex items-center justify-center gap-2 py-3 bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-bold text-sm transition-colors cursor-pointer"
                    >
                      {busy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          正在解析并生成应答码...
                        </>
                      ) : (
                        <>
                          <Link2 className="w-4 h-4" />
                          解析邀请码 · 生成应答码
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Guest Step 2: Copy Answer back to Host */}
                <div className="bg-[#131924] border border-white/10 p-6 flex flex-col justify-between gap-4">
                  <div>
                    <div className="text-xs font-mono-num text-emerald-400 font-bold">STEP 02</div>
                    <h2 className="text-lg font-bold text-white mt-1">将应答码发回房主</h2>
                    <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                      复制下方生成的应答码发给房主。房主点击确认后，双方将自动进入联机选角界面。
                    </p>

                    {answerCode ? (
                      <div className="mt-4">
                        <textarea
                          readOnly
                          value={answerCode}
                          rows={4}
                          className="w-full p-3 bg-[#0B0F16] border border-emerald-500/30 font-mono-num text-xs text-emerald-300 break-all resize-none focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => copyText(answerCode, 'answer')}
                          className="mt-2.5 w-full flex items-center justify-center gap-2 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors cursor-pointer"
                        >
                          {copiedKey === 'answer' ? (
                            <>
                              <Check className="w-4 h-4" />
                              已复制应答码 · 等待房主确认...
                            </>
                          ) : (
                            <>
                              <Copy className="w-4 h-4" />
                              一键复制应答码
                            </>
                          )}
                        </button>
                      </div>
                    ) : (
                      <div className="mt-4 h-[106px] flex items-center justify-center border border-dashed border-white/10 text-xs text-slate-500">
                        完成左侧步骤后，应答码将显示在此处
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="text-xs text-slate-400 border-t border-white/10 pt-4 leading-relaxed">
              提示：您可以直接在当前浏览器的两个标签页中分别打开本页面，一页选“房主”、一页选“客机”，即可在单台电脑上完整测试零服务器 WebRTC P2P 低延迟联机体验。
            </div>
          </div>
        ) : (
          /* CONNECTED P2P MATCHMAKING LOBBY */
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* P1 Host Card */}
              <div className="bg-[#131924] border border-red-500/40 p-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="text-xs font-bold text-red-400">
                    P1 房主 {role === 'host' ? '（你）' : '（对手）'}
                  </div>
                  <div className={`text-xs font-bold ${hostReady ? 'text-emerald-400' : 'text-slate-400'}`}>
                    {hostReady ? '已就绪' : '选角中'}
                  </div>
                </div>
                <div className="font-display text-2xl font-extrabold text-white">
                  {FIGHTER_ROSTER[hostFighter].name} · {FIGHTER_ROSTER[hostFighter].title}
                </div>
                <div className="text-xs text-slate-400 mt-1">
                  {FIGHTER_ROSTER[hostFighter].archetype}
                </div>
              </div>

              {/* P2 Guest Card */}
              <div className="bg-[#131924] border border-sky-500/40 p-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="text-xs font-bold text-sky-400">
                    P2 客机 {role === 'guest' ? '（你）' : '（对手）'}
                  </div>
                  <div className={`text-xs font-bold ${guestReady ? 'text-emerald-400' : 'text-slate-400'}`}>
                    {guestReady ? '已就绪' : '选角中'}
                  </div>
                </div>
                <div className="font-display text-2xl font-extrabold text-white">
                  {FIGHTER_ROSTER[guestFighter].name} · {FIGHTER_ROSTER[guestFighter].title}
                </div>
                <div className="text-xs text-slate-400 mt-1">
                  {FIGHTER_ROSTER[guestFighter].archetype}
                </div>
              </div>
            </div>

            {/* My Fighter Selector */}
            <div>
              <h3 className="text-sm font-bold text-slate-200 mb-3">
                选择你的出战角色（实时同步给对方）
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {FIGHTER_LIST.map((f) => {
                  const mine = (role === 'host' ? hostFighter : guestFighter) === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onSelectFighter(f.id);
                      }}
                      className={`p-4 text-left border transition-all cursor-pointer ${
                        mine
                          ? role === 'host'
                            ? 'bg-[#1D2534] border-red-500'
                            : 'bg-[#1D2534] border-sky-400'
                          : 'bg-[#131924] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="font-bold text-white">{f.name}</div>
                      <div className="text-xs text-slate-400 mt-0.5">{f.title}</div>
                      <div className="text-[11px] text-slate-500 mt-2">{f.archetype}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Stage Selector (Host controls, Guest views) */}
            <div>
              <h3 className="text-sm font-bold text-slate-200 mb-3">
                仙侠演武秘境 {role === 'guest' && <span className="text-xs font-normal text-slate-400">（由房主选择）</span>}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {STAGE_LIST.map((st) => {
                  const active = stageId === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      disabled={role !== 'host'}
                      onClick={() => {
                        soundEngine.playUiClick();
                        onSelectStage(st.id);
                      }}
                      className={`relative overflow-hidden text-left border transition-all ${
                        role === 'host' ? 'cursor-pointer' : 'cursor-default'
                      } ${active ? 'border-amber-400' : 'border-white/10 opacity-65'}`}
                    >
                      <div className="aspect-video w-full relative">
                        <img
                          src={st.imageUrl}
                          alt={st.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                        <div className="absolute bottom-2 left-2.5 text-xs font-bold text-white">
                          {st.name}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Ready / Launch Match Bar */}
            <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-white/10">
              <div className="text-xs text-slate-400 font-mono-num">
                双方键位统一为 WASD + J/K/L + U/I/O · 当前实测延迟 {rttMs ?? '--'} ms
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playUiClick();
                    onToggleReady();
                  }}
                  className={`px-6 py-3 text-sm font-bold border transition-colors cursor-pointer ${
                    (role === 'host' ? hostReady : guestReady)
                      ? 'bg-emerald-600/20 border-emerald-400 text-emerald-300'
                      : 'bg-white/10 border-white/20 text-white hover:bg-white/15'
                  }`}
                >
                  {(role === 'host' ? hostReady : guestReady) ? '已准备就绪 ✓' : '点击准备'}
                </button>

                {role === 'host' && (
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playUiClick();
                      onStartP2PMatch();
                    }}
                    className="arcade-cut-sm flex items-center gap-2 px-7 py-3 bg-red-600 hover:bg-red-500 text-white font-bold text-sm transition-colors cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    立即开始联机对决
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
