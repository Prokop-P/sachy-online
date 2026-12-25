'use strict';

const crypto = require('crypto');
const EventEmitter = require('events');

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD_BYTES = 1024 * 64; // 64 KB limit per message

class WebSocketClient extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.readyState = 'OPEN';
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentOpcode = null;
    this.isAlive = true;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._markClosed());
    socket.on('end', () => this._markClosed());
    socket.on('error', (err) => {
      this.emit('error', err);
      this._markClosed();
    });
  }

  send(data) {
    if (this.readyState !== 'OPEN') return false;
    const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    return this._sendFrame(0x1, payload);
  }

  sendJson(obj) {
    return this.send(JSON.stringify(obj));
  }

  ping() {
    if (this.readyState !== 'OPEN') return false;
    return this._sendFrame(0x9, Buffer.alloc(0));
  }

  close(code = 1000, reason = '') {
    if (this.readyState !== 'OPEN') return;
    this.readyState = 'CLOSING';
    const reasonBuf = Buffer.from(reason, 'utf8');
    const payload = Buffer.alloc(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    this._sendFrame(0x8, payload);
    this.socket.end();
    this._markClosed();
  }

  terminate() {
    this.socket.destroy();
    this._markClosed();
  }

  _markClosed() {
    if (this.readyState === 'CLOSED') return;
    this.readyState = 'CLOSED';
    this.emit('close');
  }

  _sendFrame(opcode, payload) {
    if (this.socket.destroyed || !this.socket.writable) return false;
    const len = payload.length;
    let header;

    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }

    try {
      this.socket.write(Buffer.concat([header, payload]));
      return true;
    } catch {
      return false;
    }
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > MAX_PAYLOAD_BYTES * 2) {
      this.close(1009, 'Zpráva je příliš velká');
      return;
    }

    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (!masked) {
        // RFC 6455: client frames must be masked
        this.close(1002, 'Nemaskovaný rámec');
        return;
      }

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
          this.close(1009, 'Zpráva je příliš velká');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_PAYLOAD_BYTES) {
        this.close(1009, 'Zpráva je příliš velká');
        return;
      }

      const frameSize = offset + 4 + payloadLen;
      if (this.buffer.length < frameSize) return;

      const mask = this.buffer.subarray(offset, offset + 4);
      const data = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        data[i] = this.buffer[offset + 4 + i] ^ mask[i % 4];
      }

      this.buffer = this.buffer.subarray(frameSize);
      this._handleFrame(fin, opcode, data);
    }
  }

  _handleFrame(fin, opcode, data) {
    // Control frames
    if (opcode === 0x8) {
      // Close
      this._sendFrame(0x8, data.length >= 2 ? data.subarray(0, 2) : Buffer.alloc(0));
      this.socket.end();
      this._markClosed();
      return;
    }
    if (opcode === 0x9) {
      // Ping -> Pong
      this._sendFrame(0xA, data);
      return;
    }
    if (opcode === 0xA) {
      // Pong
      this.isAlive = true;
      return;
    }

    // Data frames
    if (opcode === 0x1 || opcode === 0x2) {
      if (fin) {
        this.isAlive = true;
        if (opcode === 0x1) {
          this.emit('message', data.toString('utf8'));
        }
      } else {
        this.fragmentOpcode = opcode;
        this.fragments = [data];
      }
    } else if (opcode === 0x0) {
      // Continuation frame
      if (this.fragmentOpcode === null) return;
      this.fragments.push(data);
      const total = this.fragments.reduce((sum, b) => sum + b.length, 0);
      if (total > MAX_PAYLOAD_BYTES) {
        this.close(1009, 'Zpráva je příliš velká');
        return;
      }
      if (fin) {
        const merged = Buffer.concat(this.fragments);
        const op = this.fragmentOpcode;
        this.fragments = [];
        this.fragmentOpcode = null;
        this.isAlive = true;
        if (op === 0x1) {
          this.emit('message', merged.toString('utf8'));
        }
      }
    }
  }
}

function acceptWebSocket(req, socket, head) {
  const key = req.headers['sec-websocket-key'];
  const upgrade = (req.headers.upgrade || '').toLowerCase();
  if (!key || upgrade !== 'websocket') {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return null;
  }

  const accept = crypto
    .createHash('sha1')
    .update(key + WS_MAGIC)
    .digest('base64');

  const headers = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '\r\n',
  ];

  socket.setNoDelay(true);
  socket.write(headers.join('\r\n'));

  const client = new WebSocketClient(socket);
  if (head && head.length > 0) {
    client._onData(head);
  }
  return client;
}

module.exports = {
  acceptWebSocket,
  WebSocketClient,
};
