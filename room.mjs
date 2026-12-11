const timeout = 12000;
const retryDelay = 2500;
const roomAlphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const roomCodeLength = 6;
const shortCode = new RegExp('^[' + roomAlphabet + ']{' + roomCodeLength + '}$');
const longCode = /^[0-9a-f]{32}$/i;

export function parseRoomCode(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  const raw = trimmed.includes('#') ? trimmed.match(/#room=([^#]+)$/i)?.[1] ?? '' : trimmed;
  if (longCode.test(raw)) return raw.toLowerCase();
  const normalized = raw.replace(/[\s-]/g, '').toUpperCase();
  return shortCode.test(normalized) ? normalized : null;
}

export function newRoomCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(roomCodeLength)), (byte) =>
    roomAlphabet[byte % roomAlphabet.length]).join('');
}

export function newSeatToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0')).join('');
}

export class RoomLink {
  constructor({ gameId, code, hosting, token, waitForHost, acceptGuest, onMessage, onStatus, onCodeTaken }) {
    Object.assign(this, { hosting, token, waitForHost, acceptGuest, onMessage, onStatus, onCodeTaken });
    this.hostId = gameId === 'chess' && longCode.test(code) ? 'chess-room-v1-' + code
      : 'webgame-v1-' + gameId + '-' + code;
  }

  start() {
    if (!globalThis.Peer || !globalThis.RTCPeerConnection) {
      this.onStatus('unsupported');
      return;
    }
    this.onStatus('starting');
    this.openPeer();
  }

  openPeer() {
    if (this.stopped) return;
    const options = { debug: 0 };
    const peer = this.hosting ? new globalThis.Peer(this.hostId, options) : new globalThis.Peer(options);
    this.peer = peer;
    this.peerTimer = setTimeout(() => this.restartPeer(peer), timeout);
    peer.on('open', () => {
      if (this.peer !== peer) return;
      this.hasOpened = true;
      clearTimeout(this.peerTimer);
      if (this.connection?.open && this.authenticated) return;
      if (this.hosting) this.onStatus('listening');
      else this.dial();
    });
    peer.on('connection', (channel) => {
      if (this.peer !== peer || !this.hosting) channel.close();
      else this.watch(channel);
    });
    peer.on('disconnected', () => {
      if (this.peer !== peer || this.stopped) return;
      clearTimeout(this.peerTimer);
      this.peerTimer = setTimeout(() => {
        if (this.peer !== peer || !peer.disconnected || peer.destroyed) return;
        this.peerTimer = setTimeout(() => this.restartPeer(peer), timeout);
        peer.reconnect();
      }, retryDelay);
    });
    peer.on('error', (error) => {
      if (this.peer !== peer || this.stopped) return;
      if (error.type === 'peer-unavailable') {
        const channel = this.connection;
        this.connection = null;
        this.authenticated = false;
        channel?.close();
        if (this.waitForHost || this.hasConnected) {
          this.retryGuest();
        } else {
          this.stop();
          this.onStatus('not-found');
        }
      } else if (error.type === 'unavailable-id' && !this.hasOpened && this.onCodeTaken) {
        this.stop();
        this.onCodeTaken();
      } else if (error.type !== 'disconnected') {
        this.restartPeer(peer, error.type === 'unavailable-id' ? 'taken' : 'reconnecting');
      }
    });
    peer.on('close', () => this.restartPeer(peer));
  }

  restartPeer(peer, status = 'reconnecting') {
    if (this.peer !== peer || this.stopped) return;
    this.peer = null;
    this.connection = null;
    this.authenticated = false;
    clearTimeout(this.peerTimer);
    clearTimeout(this.joinTimer);
    peer.destroy();
    this.onStatus(status);
    this.peerTimer = setTimeout(() => this.openPeer(), retryDelay);
  }

  dial() {
    if (this.stopped || !this.peer?.open || this.connection) return;
    clearTimeout(this.joinTimer);
    this.onStatus('joining');
    const channel = this.peer.connect(this.hostId, { reliable: true, serialization: 'json' });
    this.connection = channel;
    this.watch(channel);
  }

  retryGuest() {
    clearTimeout(this.joinTimer);
    this.onStatus('retrying');
    this.joinTimer = setTimeout(() => this.dial(), retryDelay);
  }

  watch(channel) {
    if (!channel) {
      this.retryGuest();
      return;
    }
    const isHost = this.hosting;
    const activePeer = this.peer;
    const expire = setTimeout(() => {
      channel.close();
      disconnected();
    }, timeout);
    const disconnected = () => {
      clearTimeout(expire);
      if (this.stopped || this.peer !== activePeer || this.connection !== channel) return;
      this.connection = null;
      this.authenticated = false;
      if (isHost) this.onStatus('opponent-away');
      else this.retryGuest();
    };

    channel.on('close', disconnected);
    channel.on('error', () => {
      channel.close();
      disconnected();
    });
    channel.on('open', () => {
      if (!isHost) channel.send({ type: 'hello', token: this.token });
    });
    channel.on('data', (message) => {
      if (this.stopped || this.peer !== activePeer || !message || typeof message !== 'object') return;
      if (this.connection === channel && this.authenticated) {
        this.onMessage(message);
      } else if (isHost && message.type === 'hello' && typeof message.token === 'string' && longCode.test(message.token)) {
        if (!this.acceptGuest(message.token)) {
          channel.send({ type: 'full' });
          return;
        }
        clearTimeout(expire);
        const previous = this.connection;
        this.connection = channel;
        this.authenticated = true;
        previous?.close();
        this.onStatus('connected');
      } else if (!isHost && this.connection === channel && message.type === 'state') {
        clearTimeout(expire);
        this.authenticated = true;
        this.hasConnected = true;
        this.onMessage(message);
        this.onStatus('connected');
      } else if (!isHost && this.connection === channel && message.type === 'full') {
        this.stop();
        this.onStatus('full');
      }
    });
  }

  send(message) {
    if (!this.authenticated || !this.connection?.open) return false;
    this.connection.send(message);
    return true;
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.peerTimer);
    clearTimeout(this.joinTimer);
    this.peer?.destroy();
  }
}
