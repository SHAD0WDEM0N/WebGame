const prefix = 'chess-room-v1-';
const timeout = 12000;
const retryDelay = 2500;
export const roomCode = /^[0-9a-f]{32}$/;

export function randomCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0')).join('');
}

export class RoomLink {
  constructor({ code, side, token, acceptGuest, onMessage, onStatus }) {
    Object.assign(this, { code, side, token, acceptGuest, onMessage, onStatus });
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
    const peer = this.side === 'w' ? new globalThis.Peer(prefix + this.code, options) : new globalThis.Peer(options);
    this.peer = peer;
    this.peerTimer = setTimeout(() => this.restartPeer(peer), timeout);
    peer.on('open', () => {
      if (this.peer !== peer) return;
      clearTimeout(this.peerTimer);
      if (this.connection?.open && this.authenticated) return;
      if (this.side === 'w') this.onStatus('listening');
      else this.dial();
    });
    peer.on('connection', (channel) => {
      if (this.peer !== peer || this.side !== 'w') channel.close();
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
        this.connection?.close();
        this.connection = null;
        this.retryGuest();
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
    const channel = this.peer.connect(prefix + this.code, { reliable: true, serialization: 'json' });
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
    const isHost = this.side === 'w';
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
      } else if (isHost && message.type === 'hello' && typeof message.token === 'string' && roomCode.test(message.token)) {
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
