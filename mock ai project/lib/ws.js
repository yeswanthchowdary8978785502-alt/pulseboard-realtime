'use strict';

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * Minimal RFC 6455 WebSocket connection wrapper around a raw TCP socket.
 */
class WebSocketConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentOpcode = null;
    this.closed = false;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._handleClose());
    socket.on('error', (err) => {
      this.emit('error', err);
      this._handleClose();
    });
  }

  /**
   * Send a UTF-8 text message to the client.
   * @param {string} text
   */
  send(text) {
    if (this.closed || !this.socket.writable) return;
    const payload = Buffer.from(String(text), 'utf8');
    this._writeFrame(0x1, payload);
  }

  /**
   * Gracefully close the WebSocket connection.
   */
  close(code = 1000) {
    if (this.closed) return;
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code, 0);
    this._writeFrame(0x8, payload);
    this.closed = true;
    this.socket.end();
    this.emit('close');
  }

  _writeFrame(opcode, payload) {
    if (!this.socket.writable) return;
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

    this.socket.write(Buffer.concat([header, payload]));
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2) {
      const firstByte = this.buffer[0];
      const secondByte = this.buffer[1];
      const fin = (firstByte & 0x80) !== 0;
      const opcode = firstByte & 0x0f;
      const masked = (secondByte & 0x80) !== 0;
      let payloadLen = secondByte & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < offset + 2) return;
        payloadLen = this.buffer.readUInt16BE(offset);
        offset += 2;
      } else if (payloadLen === 127) {
        if (this.buffer.length < offset + 8) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(offset));
        offset += 8;
      }

      if (masked && this.buffer.length < offset + 4) return;
      const maskKey = masked ? this.buffer.subarray(offset, offset + 4) : null;
      if (masked) offset += 4;

      if (this.buffer.length < offset + payloadLen) return;

      const rawPayload = Buffer.from(this.buffer.subarray(offset, offset + payloadLen));
      this.buffer = this.buffer.subarray(offset + payloadLen);

      if (masked) {
        for (let i = 0; i < rawPayload.length; i += 1) {
          rawPayload[i] ^= maskKey[i % 4];
        }
      }

      this._dispatchFrame(fin, opcode, rawPayload);
    }
  }

  _dispatchFrame(fin, opcode, payload) {
    if (opcode === 0x8) {
      this.close();
      return;
    }
    if (opcode === 0x9) {
      this._writeFrame(0x0a, payload);
      return;
    }
    if (opcode === 0x0a) {
      return;
    }

    if (opcode !== 0x0) {
      this.fragmentOpcode = opcode;
      this.fragments = [payload];
    } else {
      this.fragments.push(payload);
    }

    if (fin) {
      const fullPayload = Buffer.concat(this.fragments);
      const effectiveOpcode = this.fragmentOpcode;
      this.fragments = [];
      this.fragmentOpcode = null;

      if (effectiveOpcode === 0x1) {
        this.emit('message', fullPayload.toString('utf8'));
      }
    }
  }

  _handleClose() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
  }
}

/**
 * Attach WebSocket upgrade handling to a Node HTTP server.
 * @param {import('node:http').Server} server
 * @param {(ws: WebSocketConnection, req: import('node:http').IncomingMessage) => void} onConnection
 */
function attachWebSocketServer(server, onConnection) {
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const upgradeHeader = (req.headers.upgrade || '').toLowerCase();

    if (!key || upgradeHeader !== 'websocket') {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const acceptKey = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey}`,
      '',
      '',
    ];

    socket.write(headers.join('\r\n'));
    const ws = new WebSocketConnection(socket);
    onConnection(ws, req);
  });
}

module.exports = { attachWebSocketServer, WebSocketConnection };
