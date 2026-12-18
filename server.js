/* ============================================================
   铁皮对决 · 联机房间服务器
   纯 Node 内置模块，零依赖（不需要 npm install）
   ------------------------------------------------------------
   设计：锁步中继
   - 服务器不跑游戏逻辑、不判定胜负，只做"指令广播 + 房间管理"
   - 因此服务器负载极低，一台小机器可承载大量对局
   - 两端各自跑同一套确定性物理，指令同步即可保证战果一致

   启动：node server.js [端口]
   默认端口 8787

   协议（WebSocket，JSON 文本帧）：
   客户端 → 服务器
     {t:'create', mode, seed, difficulty, map}      创建房间，返回 {t:'created', room, seat, seed}
     {t:'join', room}                               加入房间，返回 {t:'joined', room, seat, seed, mode, ...}
     {t:'ready'}                                    标记自己已就绪
     {t:'cmd', cmd:{...}}                           转发一发射击/移动指令
     {t:'rematch'}                                  请求再来一局
     {t:'ping'}                                     心跳
   服务器 → 客户端
     {t:'created'|'joined'|'error'|'peer'|'start'|'cmd'|'peerLeft'|'rematch'|'pong'}
   ============================================================ */
'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2]) || 8787;
const ROOT = __dirname;

// ---------------- 静态文件服务（顺带把游戏本身发出去） ----------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2'
};

const server = http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/' ) p = '/index.html';
  // 防目录穿越
  const safe = path.normalize(p).replace(/^(\.\.[\/\\])+/, '');
  const file = path.join(ROOT, safe);
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
});

// ---------------- 极简 WebSocket 实现（RFC 6455，仅满足本场景） ----------------
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function wsAccept(key) {
  return crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
}

// 发送文本帧（服务端帧不加掩码）
function wsSend(sock, text) {
  if (sock.destroyed || !sock.writable) return;
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2);
  }
  try { sock.write(Buffer.concat([header, payload])); } catch (e) {}
}

// 解析客户端帧（带掩码）
function makeParser(onMsg, onClose) {
  let buf = Buffer.alloc(0);
  return function (chunk) {
    buf = Buffer.concat([buf, chunk]);
    while (true) {
      if (buf.length < 2) return;
      const b0 = buf[0], b1 = buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const maskLen = masked ? 4 : 0;
      if (buf.length < off + maskLen + len) return;
      const mask = masked ? buf.slice(off, off + 4) : null;
      const data = Buffer.from(buf.slice(off + maskLen, off + maskLen + len));
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.slice(off + maskLen + len);

      if (opcode === 0x8) { onClose(); return; }            // close
      else if (opcode === 0x9) { /* ping，忽略 */ }
      else if (opcode === 0x1 || opcode === 0x2) onMsg(data.toString('utf8'));
    }
  };
}

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + wsAccept(key) + '\r\n\r\n'
  );
  socket.setNoDelay(true);
  handleClient(socket);
});

// ---------------- 房间管理 ----------------
const rooms = new Map();   // roomId -> room
const clients = new Map(); // socket -> client

function genRoomId() {
  // 4 位易读房间号：排除易混字符 0/O/1/I
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s;
  do {
    s = '';
    for (let i = 0; i < 4; i++) s += A[crypto.randomInt(A.length)];
  } while (rooms.has(s));
  return s;
}

function send(c, obj) {
  if (!c || !c.sock) return;          // 座位可能已空（对手已离开），静默跳过
  wsSend(c.sock, JSON.stringify(obj));
}

function broadcast(room, obj, exceptSeat) {
  for (const c of room.seats) {
    if (!c) continue;
    if (c.seat !== exceptSeat) send(c, obj);
  }
}

// 安全取对手座位（可能为 null）
function peerOf(room, seat) {
  const other = room.seats[seat === 0 ? 1 : 0];
  return other || null;
}

function leaveRoom(c) {
  const room = rooms.get(c.room);
  if (!room) return;
  room.seats[c.seat] = null;
  broadcast(room, { t: 'peerLeft', seat: c.seat }, c.seat);
  // 空房清理
  if (room.seats.every((s) => !s)) { rooms.delete(room.id); log('房间 ' + room.id + ' 已清空'); }
  c.room = null; c.seat = -1;
}

function log(msg) {
  const ts = new Date().toTimeString().slice(0, 8);
  console.log('[' + ts + '] ' + msg);
}

function handleClient(sock) {
  const c = { sock, room: null, seat: -1, alive: true };
  clients.set(sock, c);

  const parse = makeParser(onText, () => { c.alive = false; leaveRoom(c); clients.delete(sock); try { sock.destroy(); } catch (e) {} });

  function onText(text) {
    let msg;
    try { msg = JSON.parse(text); } catch (e) { return; }
    if (!msg || typeof msg.t !== 'string') return;
    try {
      route(msg);
    } catch (e) {
      // 单条消息出错绝不能拖垮整个服务器（一个房间的异常不该影响其他对局）
      log('消息处理异常 t=' + msg.t + ': ' + e.message);
      send(c, { t: 'error', msg: '服务器处理异常' });
    }
  }

  function route(msg) {    switch (msg.t) {
      case 'create': {
        const id = genRoomId();
        const seed = (crypto.randomInt(1, 0x7fffffff)) >>> 0;
        const room = {
          id, seed,
          mode: msg.mode === 'duo' ? 'duo' : 'duo',
          difficulty: msg.difficulty || 'normal',
          map: msg.map || 'random',
          seats: [c, null],
          rematch: [false, false],
          createdAt: Date.now()
        };
        rooms.set(id, room);
        c.room = id; c.seat = 0;
        send(c, { t: 'created', room: id, seat: 0, seed, mode: room.mode, difficulty: room.difficulty, map: room.map });
        log('房间 ' + id + ' 创建（房主已就位，种子 ' + seed + '）');
        break;
      }
      case 'join': {
        const id = String(msg.room || '').toUpperCase().trim();
        const room = rooms.get(id);
        if (!room) { send(c, { t: 'error', msg: '房间不存在' }); break; }
        if (room.seats[1]) { send(c, { t: 'error', msg: '房间已满' }); break; }
        room.seats[1] = c;
        c.room = id; c.seat = 1;
        send(c, { t: 'joined', room: id, seat: 1, seed: room.seed, mode: room.mode, difficulty: room.difficulty, map: room.map });
        // 通知房主对手已到，双方可开局
        send(room.seats[0], { t: 'peer', seat: 1 });
        log('房间 ' + id + ' 对手加入，双方就绪');
        break;
      }
      case 'start': {
        const room = rooms.get(c.room);
        if (!room || !room.seats[1]) { send(c, { t: 'error', msg: '等待对手加入' }); break; }
        broadcast(room, { t: 'start', seed: room.seed, mode: room.mode, difficulty: room.difficulty, map: room.map });
        log('房间 ' + room.id + ' 开局');
        break;
      }
      case 'cmd': {
        const room = rooms.get(c.room);
        if (!room) break;
        // 只转发给对手，不回声（自己的指令本地已应用）
        send(peerOf(room, c.seat), { t: 'cmd', cmd: msg.cmd, seat: c.seat });
        break;
      }
      case 'rematch': {
        const room = rooms.get(c.room);
        if (!room) break;
        room.rematch[c.seat] = true;
        if (room.rematch[0] && room.rematch[1] && room.seats[0] && room.seats[1]) {
          room.rematch = [false, false];
          room.seed = (crypto.randomInt(1, 0x7fffffff)) >>> 0;
          broadcast(room, { t: 'start', seed: room.seed, mode: room.mode, difficulty: room.difficulty, map: room.map });
          log('房间 ' + room.id + ' 再来一局，新种子 ' + room.seed);
        } else {
          // 对手还没按，或对手已离开（座位为空，不能发消息）
          const peer = peerOf(room, c.seat);
          if (peer) send(peer, { t: 'rematchWait' });
          else send(c, { t: 'error', msg: '对手已离开，请等待新对手加入' });
        }
        break;
      }
      case 'ping': send(c, { t: 'pong' }); break;
      case 'leave': leaveRoom(c); break;
      default: break;
    }
  }

  sock.on('data', (chunk) => parse(chunk));
  sock.on('error', () => { c.alive = false; leaveRoom(c); clients.delete(sock); });
  sock.on('close', () => { c.alive = false; leaveRoom(c); clients.delete(sock); });
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  铁皮对决 · 联机服务器已启动');
  console.log('  ----------------------------------------');
  console.log('  本机游玩:  http://127.0.0.1:' + PORT + '/');
  // 列出本机所有局域网地址，另一台设备用这些地址打开即可
  const nets = require('os').networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) ips.push(ni.address);
    }
  }
  if (ips.length) {
    for (const ip of ips) console.log('  同局域网:  http://' + ip + ':' + PORT + '/');
  } else {
    console.log('  同局域网:  http://<本机IP>:' + PORT + '/');
  }
  console.log('  端口:      ' + PORT);
  console.log('  房间上限:  2 人/房（人人对战）');
  console.log('  按 Ctrl+C 停止');
  console.log('');
});

// 定期清理僵尸房间（30 分钟无活动）
setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms) {
    if (now - room.createdAt > 30 * 60 * 1000 && room.seats.every((s) => !s)) {
      rooms.delete(id);
      log('清理僵尸房间 ' + id);
    }
  }
}, 60 * 1000).unref();
