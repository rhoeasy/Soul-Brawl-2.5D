import {
  P2PConnectionStatus,
  P2PControlMessage,
  P2PInputPacket,
  P2PStatePacket,
} from './types';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

interface CompactSignalPayload {
  type: 'offer' | 'answer';
  sdp: string;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64: string): Uint8Array {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function compressPayload(jsonStr: string): Promise<string> {
  const rawBytes = new TextEncoder().encode(jsonStr);
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      writer.write(rawBytes);
      writer.close();
      const chunks: Uint8Array[] = [];
      const reader = cs.readable.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) chunks.push(value);
      }
      const total = chunks.reduce((acc, c) => acc + c.length, 0);
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.length;
      }
      return 'Z.' + bytesToBase64Url(merged);
    } catch {
      // Fallback to raw base64
    }
  }
  return 'R.' + bytesToBase64Url(rawBytes);
}

async function decompressPayload(encoded: string): Promise<string> {
  const clean = encoded.trim().replace(/\s+/g, '');
  let body = clean;
  if (body.startsWith('SB-OFFER-')) body = body.slice('SB-OFFER-'.length);
  else if (body.startsWith('SB-ANS-')) body = body.slice('SB-ANS-'.length);

  if (body.startsWith('Z.')) {
    const bytes = base64UrlToBytes(body.slice(2));
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持压缩邀请码解码，请升级浏览器');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(new Uint8Array(bytes));
    writer.close();
    const chunks: Uint8Array[] = [];
    const reader = ds.readable.getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    const total = chunks.reduce((acc, c) => acc + c.length, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    return new TextDecoder().decode(merged);
  }

  if (body.startsWith('R.')) {
    const bytes = base64UrlToBytes(body.slice(2));
    return new TextDecoder().decode(bytes);
  }

  throw new Error('邀请码格式无效，请确认已完整复制');
}

export interface P2PCallbacks {
  onStatusChange: (status: P2PConnectionStatus, message?: string) => void;
  onPingUpdate: (rttMs: number) => void;
  onControlMessage: (msg: P2PControlMessage) => void;
  onInputPacket: (pkt: P2PInputPacket) => void;
  onStatePacket: (pkt: P2PStatePacket) => void;
}

export class ServerlessP2PManager {
  public role: 'host' | 'guest' | null = null;
  public status: P2PConnectionStatus = 'IDLE';

  private pc: RTCPeerConnection | null = null;
  private gameChannel: RTCDataChannel | null = null;
  private ctrlChannel: RTCDataChannel | null = null;
  private callbacks: P2PCallbacks;
  private pingTimer: number | null = null;
  private lastPingSent = 0;

  constructor(callbacks: P2PCallbacks) {
    this.callbacks = callbacks;
  }

  private setStatus(status: P2PConnectionStatus, message?: string): void {
    this.status = status;
    this.callbacks.onStatusChange(status, message);
  }

  private createPeerConnection(): RTCPeerConnection {
    this.close(false);
    const pc = new RTCPeerConnection({
      iceServers: ICE_SERVERS,
      iceCandidatePoolSize: 4,
    });

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'connected') {
        this.setStatus('CONNECTED', 'P2P 直连已建立');
        this.startPingLoop();
      } else if (st === 'connecting') {
        this.setStatus('CONNECTING', '正在建立端对端通道...');
      } else if (st === 'disconnected' || st === 'failed' || st === 'closed') {
        this.stopPingLoop();
        if (this.status !== 'IDLE') {
          this.setStatus('DISCONNECTED', '对方连接已断开');
        }
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        this.setStatus('ERROR', 'NAT 打洞失败：双方可能处于严格对称防火墙下，请尝试同一局域网或重试');
      }
    };

    this.pc = pc;
    return pc;
  }

  private waitForIceGathering(pc: RTCPeerConnection, maxWaitMs = 2600): Promise<void> {
    return new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') {
        resolve();
        return;
      }
      let settled = false;
      let candidateCount = 0;

      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        pc.removeEventListener('icegatheringstatechange', onState);
        pc.removeEventListener('icecandidate', onCand);
        resolve();
      };

      const onState = () => {
        if (pc.iceGatheringState === 'complete') {
          finish();
        }
      };

      const onCand = (ev: RTCPeerConnectionIceEvent) => {
        if (ev.candidate) {
          candidateCount++;
        } else {
          finish();
        }
      };

      pc.addEventListener('icegatheringstatechange', onState);
      pc.addEventListener('icecandidate', onCand);

      const hardTimer = window.setTimeout(() => {
        // Complete as soon as timeout hits (especially if host/srflx candidates already gathered)
        if (candidateCount > 0 || pc.localDescription) {
          finish();
        } else {
          finish();
        }
      }, maxWaitMs);
    });
  }

  private bindGameChannel(ch: RTCDataChannel): void {
    this.gameChannel = ch;
    ch.onopen = () => {
      this.checkBothChannelsReady();
    };
    ch.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data);
        if (msg.t === 'in') {
          this.callbacks.onInputPacket(msg as P2PInputPacket);
        } else if (msg.t === 'st') {
          this.callbacks.onStatePacket(msg as P2PStatePacket);
        } else if (msg.t === 'ping') {
          if (ch.readyState === 'open') {
            ch.send(JSON.stringify({ t: 'pong', ts: msg.ts }));
          }
        } else if (msg.t === 'pong') {
          const rtt = Math.max(1, Math.round(performance.now() - this.lastPingSent));
          this.callbacks.onPingUpdate(rtt);
        }
      } catch {
        // Ignore malformed packets
      }
    };
  }

  private bindCtrlChannel(ch: RTCDataChannel): void {
    this.ctrlChannel = ch;
    ch.onopen = () => {
      this.checkBothChannelsReady();
    };
    ch.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data) as P2PControlMessage;
        this.callbacks.onControlMessage(msg);
      } catch {
        // Ignore malformed control packets
      }
    };
  }

  private checkBothChannelsReady(): void {
    if (
      this.gameChannel?.readyState === 'open' &&
      this.ctrlChannel?.readyState === 'open'
    ) {
      this.setStatus('CONNECTED', 'P2P 双通道直连就绪');
      this.startPingLoop();
    }
  }

  public async createHostOffer(): Promise<string> {
    this.role = 'host';
    this.setStatus('GATHERING_OFFER', '正在收集局域网与公网连接地址...');
    const pc = this.createPeerConnection();

    // Unordered, zero-retransmit channel for ultra-low-latency 60Hz gameplay frames
    const gameCh = pc.createDataChannel('game', {
      ordered: false,
      maxRetransmits: 0,
    });
    // Ordered reliable channel for lobby & round state
    const ctrlCh = pc.createDataChannel('ctrl', {
      ordered: true,
    });

    this.bindGameChannel(gameCh);
    this.bindCtrlChannel(ctrlCh);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.waitForIceGathering(pc);

    const desc = pc.localDescription;
    if (!desc || !desc.sdp) {
      throw new Error('生成邀请码失败，请重试');
    }

    const payload: CompactSignalPayload = { type: 'offer', sdp: desc.sdp };
    const code = 'SB-OFFER-' + (await compressPayload(JSON.stringify(payload)));
    this.setStatus('WAITING_ANSWER', '邀请码已生成，请发送给对手并粘贴其应答码');
    return code;
  }

  public async acceptHostAnswer(answerCode: string): Promise<void> {
    if (!this.pc || this.role !== 'host') {
      throw new Error('请先创建房间生成邀请码');
    }
    const jsonStr = await decompressPayload(answerCode);
    const payload = JSON.parse(jsonStr) as CompactSignalPayload;
    if (payload.type !== 'answer' || !payload.sdp) {
      throw new Error('这不是有效的客机应答码（应以 SB-ANS- 开头）');
    }
    this.setStatus('CONNECTING', '正在与客机握手直连...');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
  }

  public async acceptOfferAndCreateAnswer(offerCode: string): Promise<string> {
    this.role = 'guest';
    this.setStatus('GATHERING_ANSWER', '正在解析邀请码并收集本地连接地址...');
    const jsonStr = await decompressPayload(offerCode);
    const payload = JSON.parse(jsonStr) as CompactSignalPayload;
    if (payload.type !== 'offer' || !payload.sdp) {
      throw new Error('这不是有效的房主邀请码（应以 SB-OFFER- 开头）');
    }

    const pc = this.createPeerConnection();
    pc.ondatachannel = (ev) => {
      if (ev.channel.label === 'game') {
        this.bindGameChannel(ev.channel);
      } else if (ev.channel.label === 'ctrl') {
        this.bindCtrlChannel(ev.channel);
      }
    };

    await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await this.waitForIceGathering(pc);

    const desc = pc.localDescription;
    if (!desc || !desc.sdp) {
      throw new Error('生成应答码失败，请重试');
    }

    const ansPayload: CompactSignalPayload = { type: 'answer', sdp: desc.sdp };
    const code = 'SB-ANS-' + (await compressPayload(JSON.stringify(ansPayload)));
    this.setStatus('WAITING_HOST', '应答码已生成，请发回给房主确认连接');
    return code;
  }

  public sendControl(msg: P2PControlMessage): void {
    if (this.ctrlChannel && this.ctrlChannel.readyState === 'open') {
      this.ctrlChannel.send(JSON.stringify(msg));
    }
  }

  public sendInput(pkt: P2PInputPacket): void {
    if (this.gameChannel && this.gameChannel.readyState === 'open') {
      this.gameChannel.send(JSON.stringify(pkt));
    }
  }

  public sendState(pkt: P2PStatePacket): void {
    if (this.gameChannel && this.gameChannel.readyState === 'open') {
      // Avoid saturating buffer if connection momentarily spikes
      if (this.gameChannel.bufferedAmount < 16384) {
        this.gameChannel.send(JSON.stringify(pkt));
      }
    }
  }

  public isConnected(): boolean {
    return (
      this.status === 'CONNECTED' &&
      this.gameChannel?.readyState === 'open' &&
      this.ctrlChannel?.readyState === 'open'
    );
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      if (this.gameChannel && this.gameChannel.readyState === 'open') {
        this.lastPingSent = performance.now();
        this.gameChannel.send(JSON.stringify({ t: 'ping', ts: this.lastPingSent }));
      }
    }, 1000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  public close(notify = true): void {
    this.stopPingLoop();
    if (this.gameChannel) {
      this.gameChannel.onopen = null;
      this.gameChannel.onmessage = null;
      try {
        this.gameChannel.close();
      } catch {
        // ignore
      }
      this.gameChannel = null;
    }
    if (this.ctrlChannel) {
      this.ctrlChannel.onopen = null;
      this.ctrlChannel.onmessage = null;
      try {
        this.ctrlChannel.close();
      } catch {
        // ignore
      }
      this.ctrlChannel = null;
    }
    if (this.pc) {
      this.pc.onconnectionstatechange = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.ondatachannel = null;
      try {
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
    this.role = null;
    if (notify) {
      this.setStatus('IDLE');
    } else {
      this.status = 'IDLE';
    }
  }
}
