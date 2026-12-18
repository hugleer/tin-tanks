/* ============================================================
   铁皮对决 · Tin Tanks — 卡通坦克拆桥坠击大乱斗
   纯原生 Canvas 2D + DOM，无任何外部依赖
   ============================================================ */
(() => {
  'use strict';

  // ============================================================
  // 0. 工具 & 常量
  // ============================================================
  const $ = (id) => document.getElementById(id);
  const TAU = Math.PI * 2;
  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  // 种子化随机数（联机对战的地基：同一 seed + 同一调用序列 → 完全一致的序列）
  // mulberry32：快速、确定性足够，适合游戏同步
  let _seed = (Date.now() ^ 0x9E3779B9) >>> 0; // 默认随机种子，单机不受影响
  let _seedIsCustom = false;                   // 联机时由房主下发的种子覆盖
  let _seedLocked = false;                     // 显式 setSeed 后锁定，开新局也不覆盖
  function mulberry32(s) {
    let a = s >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  let _rng = mulberry32(_seed);
  // 设定种子：联机开局时双方传入房主下发的同一 seed
  // 显式设定 = 锁定种子，后续开新局也不会被随机化覆盖（测试 / 联机都用这条）
  function setSeed(s) {
    _seed = (s >>> 0) || 1;
    _seedIsCustom = true;
    _seedLocked = true;
    _rng = mulberry32(_seed);
    return _seed;
  }
  function getSeed() { return _seed; }
  function reseedIfNeeded() {
    // 单机模式保持每次开局随机；联机模式已用房主种子，不再重置
    if (!_seedIsCustom) { _seed = (Date.now() ^ 0x9E3779B9) >>> 0; _rng = mulberry32(_seed); }
  }
  // 退出联机后清除自定义种子，让后续单机对局恢复每局随机
  function clearCustomSeed() { _seedIsCustom = false; _seedLocked = false; }
  // 统一随机源：战场判定相关的所有随机都走这里（可被种子复现）
  const rand = (a, b) => a + _rng() * (b - a);
  // 视觉随机流：粒子 / 抖动 / 装饰专用，与战斗判定完全隔离
  // 原因：渲染路径每帧取随机的次数随帧率波动，若与战斗共用一条流，
  // 两端帧率不同就会让后续调用序列整体错位，锁步同步立刻失败。
  let _vrng = mulberry32((Date.now() ^ 0x5BF03635) >>> 0);
  const vrand = (a, b) => a + _vrng() * (b - a);
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOutBack = (t) => {
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };

  const FONT = '"PingFang SC","Microsoft YaHei UI","Microsoft YaHei","Hiragino Sans GB",system-ui,sans-serif';

  const W = 1280, H = 720;
  const CELL = 40, COLS = 32, ROWS = 16;
  const WATER_Y = 652;

  const GRAV = 880;
  const TANK_GRAV = 1500;
  const BLOCK_GRAV = 1400;
  const MIN_SPEED = 360, MAX_SPEED = 1000;
  const MAX_HP = 150;         // 玩家坦克血上限（对手另有 FOE_HP，更耐打度更低）
  const FOE_HP = 110;         // 电脑对手血上限（下调，保证 1v2/1v3 可玩）
  const START_LIVES = 3;      // 玩家生命次数
  const FOE_LIVES = 1;        // 每个电脑对手生命次数（下调，控制对局长度）
  const AIM_MIN = -12 * DEG, AIM_MAX = 86 * DEG;
  const TANK_R = 86, BLOCK_R = 100, TNT_R = 118, TNT_BLOCK_R = 118;
  const DIRECT_BONUS = 18;
  const CHARGE_TIME = 0.95;
  const MOVE_RANGE = 360;   // 每回合可移动的距离（像素）—— 持续战场下再放大
  const MOVE_SPEED = 300;   // 坦克移动速度（像素/秒）
  const TANK_HALF = 30;
  const STEP_UP = 48;       // 可主动攀上的最大台阶高度
  const STEP_DOWN = 52;     // 可主动走下的最大落差
  const GAP_SPAN = 46;      // 可跨越的最大缺口宽度（两侧需同高支撑）
  const SUPPORT_MIN = 16;   // 脚底最小支撑覆盖宽度
  const WIND_MAX = 120;     // 最大风力加速度（像素/秒²），正数向右吹
  const FLAT_MAP = 6;       // 「整块平台」地图编号（一整条连续甲板）

  // 队伍配色：0 玩家蓝方；1~3 电脑对手（红 / 琥珀 / 紫）
  const TEAM = [
    { name: '蓝方', main: '#3FA9F5', dark: '#1B5E9E', light: '#B9E3FF', color: '#2F9BF0', track: '#2C3B54', debris: ['#3FA9F5', '#B9E3FF', '#2C3B54', '#FFF3D6'] },
    { name: '红方', main: '#FF6B4A', dark: '#B33A1E', light: '#FFD0C2', color: '#FF6A45', track: '#3A3348', debris: ['#FF6B4A', '#FFD0C2', '#3A3348', '#FFF3D6'] },
    { name: '琥珀方', main: '#FFC13C', dark: '#B07812', light: '#FFE9AE', color: '#F5B520', track: '#4A3E2C', debris: ['#FFC13C', '#FFE9AE', '#4A3E2C', '#FFF3D6'] },
    { name: '紫方', main: '#B07BFF', dark: '#6B3FC4', light: '#E6D4FF', color: '#A566F5', track: '#383052', debris: ['#B07BFF', '#E6D4FF', '#383052', '#FFF3D6'] }
  ];
  const DIFF_LABEL = { easy: '简单', normal: '普通', hard: '困难' };

  // 支撑件类型表：形状不再局限于 40×40 方块
  // W 木箱 / B 石砖 / T TNT / L 原木 / P 木板 / S 石板 / C 石柱 / G 钢梁 / # 钢锚柱 / R 岩基
  // tough：越小越抗炸（弹坑归一化距离 ≤ tough 才炸碎）；fixed：不可摧毁且作为支撑根
  const PIECE_DEF = {
    W: { w: 40,  h: 40, hp: 70,       tough: 0.9,  fixed: false, debris: ['#E8A957', '#C98642', '#FFD08A'] },
    B: { w: 40,  h: 40, hp: 100,      tough: 0.8,  fixed: false, debris: ['#9BA9BD', '#75859B', '#C9D5E4'] },
    T: { w: 40,  h: 40, hp: 20,       tough: 1.1,  fixed: false, debris: ['#E8503F', '#FFB199', '#FFD23F'] },
    L: { w: 40,  h: 40, hp: 85,       tough: 0.9,  fixed: false, debris: ['#C99A62', '#8A5A2F', '#E8C08A'] },
    P: { w: 110, h: 18, hp: 60,       tough: 0.96, fixed: false, debris: ['#E8A957', '#C98642', '#FFD08A'] },
    S: { w: 140, h: 22, hp: 130,      tough: 0.54, fixed: false, debris: ['#B9C6D8', '#8E9FB6', '#DDE7F2'] },
    C: { w: 30,  h: 80, hp: 120,      tough: 0.64, fixed: false, debris: ['#B9C6D8', '#8E9FB6', '#DDE7F2'] },
    G: { w: 200, h: 22, hp: 170,      tough: 0.44, fixed: false, debris: ['#8FA6C4', '#5F7796', '#C9D8EC'] },
    // 草坡 / 伐木场主题：木桩、木梁、干草垛、草土台
    V: { w: 30,  h: 80, hp: 95,       tough: 0.62, fixed: false, debris: ['#D8A15E', '#B77F46', '#F0C68C'] },
    H: { w: 200, h: 22, hp: 120,      tough: 0.46, fixed: false, debris: ['#D8A15E', '#B77F46', '#F0C68C'] },
    Y: { w: 40,  h: 40, hp: 70,       tough: 0.86, fixed: false, debris: ['#F2D06B', '#D9AE3F', '#FFE89A'] },
    O: { w: 38,  h: 54, hp: 28,       tough: 1.16, fixed: false, debris: ['#E8622F', '#FFB05C', '#9E3D18'] }, // 油桶：易引燃，连锁爆炸
    M: { w: 46,  h: 46, hp: 240,      tough: 0.36, fixed: false, debris: ['#7E8CA6', '#4E5C78', '#B9C8DC'] }, // 金属箱：超硬掩体
    '#': { w: 40, h: 40, hp: Infinity, tough: 0,    fixed: true,  debris: ['#4C5A73', '#7789A6'] },
    R: { w: 40,  h: 40, hp: Infinity, tough: 0,    fixed: true,  debris: ['#A98E77', '#8A6F5C', '#6A5447'] },
    E: { w: 40,  h: 40, hp: Infinity, tough: 0,    fixed: true,  debris: ['#8C6A4A', '#6E8F45', '#B08A62'] }
  };
  function isFixedType(t) { return t === '#' || t === 'R' || t === 'E'; }
  function isExplosiveType(t) { return t === 'T' || t === 'O'; }

  // 炮弹品质档：影响弹坑/伤害的放大系数（玩家用于碾压，电脑对手下调）
  const QUALITY = {
    basic:  { label: '普通', color: '#C9D4E4' },
    rare:   { label: '精良', color: '#5FD0FF' },
    epic:   { label: '史诗', color: '#C08BFF' },
    legend: { label: '传说', color: '#FFC93C' }
  };
  // 炮弹种类：每回合装填，按 1/2/3/4/5 切换
  // tier 品质决定基础强度；power 由力度条做最终缩放
  const SHELLS = {
    std: {
      id: 'std', name: '标准弹', short: '标准', color: '#FFD23F', accent: '#FF8A3C', tier: 'basic',
      ammo: Infinity, tankR: TANK_R,
      tankMax: 22, tankMin: 6,
      directBonus: DIRECT_BONUS, pierce: 0, shake: 11, big: false
    },
    he: {
      id: 'he', name: '高爆弹', short: '高爆', color: '#FF7A4A', accent: '#FFE066', tier: 'rare',
      ammo: 2, tankR: 118,
      tankMax: 34, tankMin: 10,
      directBonus: 16, pierce: 0, shake: 17, big: true
    },
    drill: {
      id: 'drill', name: '钻地弹', short: '钻地', color: '#6FE3FF', accent: '#C9F8FF', tier: 'rare',
      ammo: 1, tankR: 84,
      tankMax: 24, tankMin: 8,
      directBonus: 26, pierce: 2, shake: 14, big: false
    },
    napalm: {
      id: 'napalm', name: '燃烧弹', short: '燃烧', color: '#FF5E2B', accent: '#FFD23F', tier: 'epic',
      ammo: 1, tankR: 132,
      tankMax: 40, tankMin: 12,
      directBonus: 18, pierce: 0, shake: 19, big: true,
      burn: { radius: 96, dps: 14, life: 2.2 } // 命中后留下燃烧区，持续灼烧
    },
    cluster: {
      id: 'cluster', name: '集束弹', short: '集束', color: '#FF8AD8', accent: '#FFF0A8', tier: 'legend',
      ammo: 1, tankR: 104,
      tankMax: 30, tankMin: 9,
      directBonus: 22, pierce: 0, shake: 15, big: true,
      cluster: { count: 3, radius: 150, scale: 0.62 } // 命中后分裂 3 枚子母弹
    }
  };
  const SHELL_ORDER = ['std', 'he', 'drill', 'napalm', 'cluster'];
  const TNT_SHELL = {
    id: 'tnt', name: 'TNT', color: '#FF9B7A', accent: '#FFE066', tier: 'basic',
    tankR: TNT_R,
    tankMax: 30, tankMin: 8,
    directBonus: DIRECT_BONUS, pierce: 0, shake: 18, big: true
  };
  function freshAmmo() {
    return { std: Infinity, he: SHELLS.he.ammo, drill: SHELLS.drill.ammo, napalm: SHELLS.napalm.ammo, cluster: SHELLS.cluster.ammo };
  }
  const RENDER_SCALE = 2;

  // ============================================================
  // 1. DOM
  // ============================================================
  const stage = $('stage');
  const canvas = $('game');
  const ctx = canvas.getContext('2d');
  const menuScreen = $('menuScreen');
  const resultScreen = $('resultScreen');
  const overlayEl = $('overlay');
  const pauseOverlay = $('pauseOverlay');
  const bannerEl = $('banner');
  const bannerMainEl = $('bannerMain');
  const bannerSubEl = $('bannerSub');
  const hintTextEl = $('hintText');
  const angleValEl = $('angleVal');
  const powerFillEl = $('powerFill');
  const powerValEl = $('powerVal');
  const soundBtn = $('soundBtn');
  const pauseBtn = $('pauseBtn');
  const diffGroup = $('diffGroup');
  const moveLeftBtn = $('moveLeftBtn');
  const moveRightBtn = $('moveRightBtn');
  const shellBar = $('shellBar');
  const windChipEl = $('windChip');
  const windArrowEl = $('windArrow');
  const windTextEl = $('windText');

  // ============================================================
  // 2. 音效（WebAudio 实时合成，无素材）
  // ============================================================
  const Sfx = {
    ctx: null, master: null, muted: false,
    chargeOsc: null, chargeGain: null, chargeOn: false,

    init() {
      if (this.ctx) return;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.5;
        this.master.connect(this.ctx.destination);
      } catch (e) { this.ctx = null; }
    },
    unlock() {
      this.init();
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    },
    setMuted(m) {
      this.muted = !!m;
      if (this.master && this.ctx) {
        try { this.master.gain.setTargetAtTime(this.muted ? 0 : 0.5, this.ctx.currentTime, 0.02); } catch (e) {}
      }
      if (this.muted) this.stopCharge();
    },
    tone(freq, freqEnd, dur, type = 'sine', vol = 0.3, delay = 0) {
      if (!this.ctx || this.muted) return;
      try {
        const t = this.ctx.currentTime + delay;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(Math.max(20, freq), t);
        if (freqEnd !== freq) o.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + Math.min(0.016, dur * 0.25));
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g); g.connect(this.master);
        o.start(t); o.stop(t + dur + 0.04);
      } catch (e) {}
    },
    noise(dur, vol, type = 'lowpass', f0 = 1200, f1 = 200, q = 0.8, delay = 0) {
      if (!this.ctx || this.muted) return;
      try {
        const t = this.ctx.currentTime + delay;
        const sr = this.ctx.sampleRate;
        const len = Math.max(1, Math.floor(sr * dur));
        const buf = this.ctx.createBuffer(1, len, sr);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = _vrng() * 2 - 1;
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const flt = this.ctx.createBiquadFilter();
        flt.type = type; flt.Q.value = q;
        flt.frequency.setValueAtTime(Math.max(30, f0), t);
        flt.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(Math.max(0.0002, vol), t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(flt); flt.connect(g); g.connect(this.master);
        src.start(t); src.stop(t + dur + 0.03);
      } catch (e) {}
    },

    click() { this.unlock(); this.tone(620, 780, 0.07, 'triangle', 0.13); },
    shoot(power, shellId) {
      if (shellId === 'he') {
        this.noise(0.3, 0.36, 'lowpass', 900, 180, 0.7);
        this.tone(118 + power * 30, 42, 0.32, 'sine', 0.5);
        this.tone(260, 80, 0.11, 'triangle', 0.18);
      } else if (shellId === 'drill') {
        this.noise(0.16, 0.22, 'bandpass', 2200, 900, 1.4);
        this.tone(520 + power * 80, 240, 0.16, 'sawtooth', 0.13);
        this.tone(180, 70, 0.2, 'sine', 0.34);
      } else if (shellId === 'napalm') {
        this.noise(0.36, 0.3, 'bandpass', 1600, 300, 0.8);
        this.tone(220 + power * 60, 60, 0.34, 'sawtooth', 0.24);
        this.noise(0.2, 0.18, 'highpass', 2400, 800, 0.7, 0.06);
      } else if (shellId === 'cluster') {
        this.tone(420, 880, 0.14, 'square', 0.12);
        this.tone(660, 1100, 0.12, 'square', 0.08, 0.09);
        this.noise(0.28, 0.24, 'bandpass', 1800, 600, 1.1, 0.12);
      } else {
        this.noise(0.24, 0.3, 'lowpass', 1200, 240, 0.7);
        this.tone(150 + power * 40, 52, 0.26, 'sine', 0.42);
        this.tone(320, 100, 0.09, 'triangle', 0.16);
      }
    },
    drillTick() {
      this.noise(0.07, 0.16, 'bandpass', 2400, 1200, 1.6);
      this.tone(760, 420, 0.06, 'square', 0.06);
    },
    explosion(big) {
      const v = big ? 1 : 0.8;
      this.noise(big ? 0.68 : 0.5, 0.6 * v, 'lowpass', big ? 1600 : 1100, 85, 1);
      this.tone(big ? 96 : 128, 34, big ? 0.55 : 0.42, 'sine', big ? 0.68 : 0.52);
      this.noise(0.14, 0.22 * v, 'highpass', 1800, 500, 0.7, 0.02);
    },
    tankBoom() {
      this.noise(0.8, 0.62, 'lowpass', 1700, 70, 1);
      this.tone(120, 32, 0.65, 'sine', 0.7);
      this.tone(190, 45, 0.35, 'sawtooth', 0.15);
      this.noise(0.2, 0.24, 'highpass', 1400, 400, 0.7, 0.05);
    },
    fuse() { this.noise(0.12, 0.16, 'highpass', 2600, 1400, 0.8); },
    breakBlock(type) {
      if (type === 'W') {
        this.noise(0.13, 0.26, 'bandpass', 760, 300, 1.3);
        this.tone(195, 95, 0.1, 'triangle', 0.18);
      } else if (type === 'B') {
        this.noise(0.19, 0.3, 'lowpass', 900, 190, 0.9);
        this.tone(112, 52, 0.16, 'sine', 0.28);
      }
    },
    creak() {
      this.tone(120, 80, 0.22, 'sawtooth', 0.055);
      this.noise(0.2, 0.07, 'bandpass', 420, 220, 1.5);
    },
    thud(vol) {
      this.tone(118, 48, 0.14, 'sine', vol === undefined ? 0.24 : vol);
      this.noise(0.08, 0.09, 'lowpass', 380, 120, 0.8);
    },
    anchorHit() {
      this.tone(920, 640, 0.07, 'triangle', 0.16);
      this.tone(1380, 980, 0.06, 'square', 0.05);
    },
    splash(big) {
      this.noise(big ? 0.55 : 0.34, big ? 0.42 : 0.26, 'bandpass', 1500, 360, 0.8);
      this.tone(300, 110, 0.18, 'sine', 0.12);
      if (big) this.tone(520, 180, 0.25, 'sine', 0.1, 0.08);
    },
    lifeLost() {
      this.tone(440, 220, 0.3, 'triangle', 0.22);
      this.tone(330, 160, 0.36, 'sine', 0.18, 0.12);
    },
    turn(p) {
      const a = p === 0 ? 520 : 430, b = p === 0 ? 680 : 560;
      this.tone(a, b, 0.09, 'triangle', 0.1);
      this.tone(b, b * 1.18, 0.11, 'triangle', 0.09, 0.09);
    },
    roundStart() { [523, 659, 784].forEach((f, i) => this.tone(f, f, 0.12, 'triangle', 0.11, i * 0.09)); },
    win() { [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, f, 0.17, 'triangle', 0.14, i * 0.11)); },
    lose() { [392, 330, 262, 196].forEach((f, i) => this.tone(f, f * 0.94, 0.22, 'triangle', 0.13, i * 0.13)); },
    chargeStart() {
      if (!this.ctx || this.muted) return;
      this.stopCharge();
      try {
        const t = this.ctx.currentTime;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(170, t);
        o.frequency.exponentialRampToValueAtTime(640, t + CHARGE_TIME);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.055, t + 0.08);
        g.gain.setValueAtTime(0.055, t + CHARGE_TIME - 0.06);
        g.gain.exponentialRampToValueAtTime(0.0001, t + CHARGE_TIME + 0.08);
        o.connect(g); g.connect(this.master);
        o.start(t); o.stop(t + CHARGE_TIME + 0.12);
        this.chargeOsc = o; this.chargeGain = g; this.chargeOn = true;
      } catch (e) {}
    },
    stopCharge() {
      if (!this.ctx || !this.chargeOn) return;
      try {
        const t = this.ctx.currentTime;
        if (this.chargeGain) {
          this.chargeGain.gain.cancelScheduledValues(t);
          this.chargeGain.gain.setTargetAtTime(0.0001, t, 0.02);
        }
        if (this.chargeOsc) this.chargeOsc.stop(t + 0.12);
      } catch (e) {}
      this.chargeOsc = null; this.chargeGain = null; this.chargeOn = false;
    }
  };
  try { Sfx.muted = localStorage.getItem('tinTanksMuted') === '1'; } catch (e) {}
  function stopChargeSound() { Sfx.stopCharge(); }

  // ============================================================
  // 3. 关卡布局（像素坐标，对称摆放；支撑件尺寸形状各异）
  // ============================================================
  function buildLayout(index) {
    const list = [];
    const add = (t, x, y, w, h) => {
      const def = PIECE_DEF[t];
      list.push({ t, x, y, w: w === undefined ? def.w : w, h: h === undefined ? def.h : h });
    };
    const addM = (t, x, y, w, h) => {
      const def = PIECE_DEF[t];
      const ww = w === undefined ? def.w : w, hh = h === undefined ? def.h : h;
      add(t, x, y, ww, hh);
      add(t, W - x - ww, y, ww, hh);
    };
    // 每侧塔基：钢锚柱 + 不可炸的地基（岩基 R / 草土台 E）+ 外侧可炸的托架
    // baseY 为塔基上表面
    const base = (baseY, rocks, bricks, baseT, shelfT) => {
      const bt = baseT || 'R', st = shelfT || 'B';
      addM('#', 80, baseY - 80, 40, 80);
      for (let i = 0; i < rocks; i++) addM(bt, 120 + i * 40, baseY - 40, 40, 40);
      for (let i = 0; i < bricks; i++) addM(st, 120 + rocks * 40 + i * 40, baseY - 40, 40, 40);
    };

    // 阶梯：从塔基表面走到甲板，左右镜像。每级落差 ≤ 26px，坦克可逐级上下
    const stairs = (x0, x1, yLow, yHigh, t, postT) => {
      const steps = Math.max(2, Math.round(Math.abs(yLow - yHigh) / 40));
      const dy = (yHigh - yLow) / steps, dx = (x1 - x0) / steps;
      const w = clamp(dx - 30, 18, 24);
      for (let i = 1; i <= steps; i++) {
        const top = yLow + dy * i;
        const x = x0 + dx * (i - 1);
        addM(t, x, top, w, 16);
        const postH = yLow - top - 16;
        if (postT && postH > 4) addM(postT, x + 4, top + 16, 14, postH);
      }
    };
    // 低层通道：两侧塔基经三级台阶下到中央连桥，炸毁上层后仍可绕行
    // 每级台阶都用短柱撑在下一级上，避免开局悬空掉落
    const lowerBridge = (t, anchorT) => {
      const y = 520;
      add(anchorT, 610, y, 40, WATER_Y - y);            // 中央锚柱，直达水面
      addM(t, 500, y, 140, 18);                          // 底层连桥
      addM(t, 500, y - 40, 140, 16);                     // 中层踏板
      addM(t, 510, y - 24, 16, 24);                      // 中层支撑短柱（可炸）
      addM(t, 620, y - 24, 16, 24);
      addM(t, 428, y - 80, 88, 16);                      // 上层踏板
      addM(t, 440, y - 64, 16, 24);                      // 上层支撑短柱（可炸）
      addM(t, 500, y - 64, 16, 24);
    };

    let name = '', tankX = [400, 880], tankY = 280, theme = 'stone';
    let baseTop = 400, stairFrom = 180, stairTo = 290, stairT = 'S', stairPost = 'R', lowT = 'S';

    if (index === 0) {
      name = '双塔对轰'; tankX = [400, 880]; tankY = 280;
      baseTop = 400; stairFrom = 170; stairTo = 290;
      base(440, 6, 3);                                  // 岩基 120..360，石砖 360..480
      addM('C', 310, 302, 30, 98); addM('C', 460, 302, 30, 98); // 两根石柱
      addM('G', 300, 280, 200, 22);                     // 钢梁甲板
      // 左侧原木小桌 + 木板 + TNT 箱
      addM('L', 190, 360, 40, 40); addM('L', 230, 360, 40, 40);
      addM('P', 180, 342, 100, 18);
      addM('T', 210, 302, 40, 40);
    } else if (index === 1) {
      name = '云端高塔'; tankX = [360, 920]; tankY = 240;
      baseTop = 400; stairFrom = 110; stairTo = 260;
      base(440, 5, 3);                                  // 岩基 120..320，石砖 320..440
      addM('C', 270, 262, 30, 138); addM('C', 420, 262, 30, 138); // 高石柱
      addM('G', 260, 240, 200, 22);                     // 钢梁甲板
      addM('T', 260, 200, 40, 40);                      // 甲板外沿的 TNT 箱
      // 岩基上的原木小桌 + 木板 + 木箱
      addM('L', 150, 360, 40, 40); addM('L', 190, 360, 40, 40);
      addM('P', 140, 342, 110, 18);
      addM('W', 175, 302, 40, 40);
    } else if (index === 2) {
      name = '三足鼎立'; tankX = [360, 920]; tankY = 320;
      baseTop = 440; stairFrom = 160; stairTo = 260;
      base(480, 5, 3);                                  // 岩基 120..320，石砖 320..440
      addM('C', 270, 342, 30, 98); addM('C', 420, 342, 30, 98);
      addM('G', 260, 320, 200, 22);                     // 钢梁甲板
      // 岩基上的石板小平台 + 木箱
      addM('S', 160, 418, 140, 22);
      addM('W', 210, 378, 40, 40);
      // 中央小岛（岩锚 + 石砖/原木/TNT 双联）
      add('#', 600, 440, 40, 40); add('#', 640, 440, 40, 40);
      add('B', 520, 400, 40, 40); add('L', 560, 400, 40, 40);
      add('T', 600, 400, 40, 40); add('T', 640, 400, 40, 40);
      add('L', 680, 400, 40, 40); add('B', 720, 400, 40, 40);
    } else if (index === 3) {
      name = '炸药库'; tankX = [360, 920]; tankY = 320;
      baseTop = 440; stairFrom = 160; stairTo = 260;
      base(480, 5, 3);
      addM('C', 270, 342, 30, 98); addM('C', 420, 342, 30, 98);
      // 混合甲板：外半钢梁 + 内半石板
      addM('G', 260, 320, 100, 22);
      addM('S', 360, 320, 100, 22);
      addM('T', 360, 400, 40, 40);                      // 甲板正下方的 TNT 箱
      // 原木小桌 + 木板 + TNT 箱
      addM('L', 190, 400, 40, 40); addM('L', 230, 400, 40, 40);
      addM('P', 180, 382, 100, 18);
      addM('T', 210, 342, 40, 40);
    } else if (index === 4) {
      name = '青草坡'; tankX = [400, 880]; tankY = 280; theme = 'meadow';
      baseTop = 400; stairFrom = 170; stairTo = 290; stairT = 'H'; stairPost = 'E'; lowT = 'H';
      // 草土台 + 干草垛托架，全图只有木头和干草
      base(440, 6, 3, 'E', 'Y');                        // 草土台 120..360，干草垛 360..480
      addM('V', 310, 302, 30, 98); addM('V', 460, 302, 30, 98); // 两根木桩
      addM('H', 300, 280, 200, 22);                     // 木梁甲板
      // 草坡上的干草垛小桌 + 木板 + 干草垛 + 木箱
      addM('L', 190, 360, 40, 40); addM('L', 230, 360, 40, 40);
      addM('P', 180, 342, 100, 18);
      addM('Y', 210, 302, 40, 40);
      addM('W', 125, 360, 40, 40);
      addM('T', 270, 360, 40, 40);                      // 靠在木桩脚边的小 TNT 箱
    } else if (index === 5) {
      name = '伐木场'; tankX = [360, 920]; tankY = 320; theme = 'wood';
      baseTop = 440; stairFrom = 160; stairTo = 260; stairT = 'H'; stairPost = 'E'; lowT = 'H';
      base(480, 5, 3, 'E', 'W');                        // 草土台 120..320，木箱托架 320..440
      addM('V', 270, 342, 30, 98); addM('V', 420, 342, 30, 98);
      addM('H', 260, 320, 200, 22);                     // 木梁甲板
      addM('T', 360, 400, 40, 40);                      // 甲板正下方的 TNT 箱
      // 原木堆 + 木板 + 木箱
      addM('L', 150, 400, 40, 40); addM('L', 190, 400, 40, 40);
      addM('P', 140, 382, 110, 18);
      addM('W', 175, 342, 40, 40);
      // 木栅栏式横板（搭在两摞原木上）
      addM('L', 250, 400, 40, 40);
    } else {
      name = '伐木场'; tankX = [360, 920]; tankY = 320; theme = 'wood';
      baseTop = 440; stairFrom = 160; stairTo = 260; stairT = 'H'; stairPost = 'E'; lowT = 'H';
      base(480, 5, 3, 'E', 'W');                        // 草土台 120..320，木箱托架 320..440
      addM('V', 270, 342, 30, 98); addM('V', 420, 342, 30, 98);
      addM('H', 260, 320, 200, 22);                     // 木梁甲板
      addM('T', 360, 400, 40, 40);                      // 甲板正下方的 TNT 箱
      // 原木堆 + 木板 + 木箱
      addM('L', 150, 400, 40, 40); addM('L', 190, 400, 40, 40);
      addM('P', 140, 382, 110, 18);
      addM('W', 175, 342, 40, 40);
      // 木栅栏式横板（搭在两摞原木上）
      addM('L', 250, 400, 40, 40);
    }

    stairs(stairFrom, stairTo, baseTop, tankY, stairT, stairPost);
    lowerBridge(lowT, stairPost);
    return finalizeLayout(index, name, theme, list, tankX, tankY);
  }

  // 整块平台：一整条连续甲板横贯全场，坦克可以一路开过去，没有断口也没有台阶
  // 甲板分 3 大段，段间只留 8 码窄缝（坦克直接跨过去），每段由两根石柱托着
  // —— 既能随便走位，又能靠炸掉同一段的两根柱子把整段甲板连人带板送下水
  function buildFlat(index) {
    const list = [];
    const add = (t, x, y, w, h) => {
      const def = PIECE_DEF[t];
      list.push({ t, x, y, w: w === undefined ? def.w : w, h: h === undefined ? def.h : h });
    };
    const deckY = 300, deckH = 22, segW = 370, gap = 8;
    const segTypes = ['G', 'S', 'G'];
    const centers = [];
    let x = 85;
    for (let i = 0; i < segTypes.length; i++) {
      add(segTypes[i], x, deckY, segW, deckH);
      centers.push(x + segW / 2);
      // 每段两根石柱 + 直达水面的岩基：两根都炸掉，这一段才整段塌
      for (const f of [0.28, 0.72]) {
        const px = x + segW * f;
        add('C', px - 15, deckY + deckH, 30, 120);
        add('R', px - 20, deckY + deckH + 120, 40, WATER_Y - (deckY + deckH + 120));
      }
      x += segW + gap;
    }
    // 甲板上不放任何掩体：整条甲板从头到尾都能开过去
    // 出生点落在各段正中，多对手时沿同一条甲板分散
    return finalizeLayout(index, '整块平台', 'stone', list, [centers[0], centers[2]], deckY,
      [{ x: centers[0], y: deckY }, { x: centers[2], y: deckY },
       { x: centers[1], y: deckY }, { x: centers[1] + 150, y: deckY }]);
  }

  // 多坦克竞技场：玩家在左，最多 3 名对手分布在右、中、上，出生点各带独立支撑
  function buildArena(index, foeCount) {
    const list = [];
    const add = (t, x, y, w, h) => {
      const def = PIECE_DEF[t];
      list.push({ t, x, y, w: w === undefined ? def.w : w, h: h === undefined ? def.h : h });
    };
    const theme = index % 2 === 0 ? 'meadow' : 'wood';
    const name = foeCount === 2 ? '三雄争霸' : '四车混战';

    // 每个出生塔：不可炸地基 + 托架 + 立柱 + 甲板，甲板上堆障碍
    const tower = (cx, top, shelfT, postT, deckT) => {
      const baseY = top + 130;
      add('#', cx - 20, baseY - 80, 40, 80);
      for (let i = 0; i < 5; i++) add(shelfT, cx - 100 + i * 40, baseY - 40, 40, 40);
      add(postT, cx - 82, top + 22, 30, 86); add(postT, cx + 52, top + 22, 30, 86);
      add(deckT, cx - 100, top, 200, 22);
    };
    const shelfT = theme === 'meadow' ? 'Y' : 'W';
    const postT = theme === 'meadow' ? 'V' : 'C';
    const deckT = theme === 'meadow' ? 'H' : 'G';

    const spawns = [
      { x: 210, y: 320 },                       // 玩家（左）
      { x: 1060, y: 320 },                      // 对手1（右）
      { x: 630, y: 232 },                       // 对手2（中上）
      { x: 850, y: 410 }                        // 对手3（中右下）
    ];
    for (let i = 0; i < 1 + foeCount; i++) {
      const s = spawns[i];
      tower(s.x, s.y, shelfT, postT, deckT);
    }
    // 中央固定基座（直达水面，不炸不塌），障碍全部落在基座顶面 y=560 上
    const baseT = theme === 'meadow' ? 'E' : 'R';
    for (let x = 320; x <= 760; x += 40) add(baseT, x, 560, 40, 92);
    const onDeck = (t, x, h, w) => add(t, x, 560 - (h === undefined ? PIECE_DEF[t].h : h), w);
    onDeck('M', 344); onDeck('O', 400);
    onDeck('W', 474); onDeck('T', 522);
    onDeck('O', 596); onDeck('M', 644);
    onDeck('L', 700); onDeck('Y', 748);
    onDeck('P', 340, 18, 110); onDeck('P', 600, 18, 110);
    if (foeCount >= 2) {
      // 上层小平台（第二排障碍），同样有立柱+甲板支撑
      add('#', 344, 452, 40, 108);
      add(baseT, 384, 452, 40, 108); add(baseT, 424, 452, 40, 108);
      add(postT, 360, 410, 30, 42); add(postT, 414, 410, 30, 42);
      add(deckT, 344, 388, 120, 22);
      add('O', 356, 334, 38, 54); add('M', 402, 342, 46, 46);
    }

    const lay = finalizeLayout(index, name, theme, list, spawns.map((s) => s.x), spawns[0].y, spawns);
    lay.spire = null; // 竞技场不画中央岩柱背景
    return lay;
  }

  function finalizeLayout(index, name, theme, list, tankX, tankY, spawns) {
    // 中央岩柱（只认中央钢锚，不含两侧塔基）
    const centerAnchors = list.filter((b) => b.t === '#' && b.x > 240 && b.x < W - 280);
    let spire = null;
    if (centerAnchors.length) {
      spire = {
        x0: Math.min(...centerAnchors.map((b) => b.x)),
        x1: Math.max(...centerAnchors.map((b) => b.x + b.w)),
        top: Math.min(...centerAnchors.map((b) => b.y))
      };
    }
    const spawnList = spawns || tankX.map((x) => ({ x, y: tankY }));
    return { id: index, name, theme, pieces: list, tankX, tankY, spawns: spawnList, spire };
  }

  // ============================================================
  // 4. 游戏状态
  // ============================================================
  let blocks = [];
  let tanks = [];
  let projectile = null;
  let pendingExplosions = [];
  let particles = [];
  let floatTexts = [];
  let previewDots = [];
  let previewShape = null;

  let state = 'menu';       // menu | intro | aiming | flying | settling | switching | roundEnd | matchEnd
  let paused = false;
  let mode = 'single';
  let difficulty = 'normal';
  let mapChoice = 'random';     // random | classic | flat
  let duoAI = false;            // 双人对战里红方是否交给电脑（人机 / 人人 随时切换）
  let opponentCount = 1;        // 单人模式下电脑对手数量：1 / 2 / 3
  let round = 1;
  let current = 0;
  let startingPlayer = 0;
  let turnQueue = [];           // 本回合行动队列（存活坦克索引）
  let turnPos = 0;              // 当前在队列中的位置
  let lives = [START_LIVES, FOE_LIVES, FOE_LIVES, FOE_LIVES];
  let stats = makeStats();
  let burnZones = [];           // 燃烧弹留下的持续伤害区域
  let persistHp = null;         // 跨回合保留的血量（本轮存活者保留，被击毁者复活满血）
  let layout = null;
  let mapBag = [];
  let lastMap = -1;
  let matchWinner = -1;

  let lastShotOwner = 0;
  let wind = 0;             // 本回合风力加速度（px/s²），正数向右吹
  let charging = false;
  let chargePower = 0;
  let inputMode = 'mouse';
  let pointerId = null;
  let usedTouch = false;
  let ai = null;
  let moveBtnDir = 0;          // 屏幕按钮移动方向 -1 / +1
  const keysDown = new Set();  // 按住的键盘按键

  let introTimer = 0;
  let settleTime = 0;
  let stateTimer = 0;
  let shake = 0;
  let timeNow = 0;
  let lastFrame = 0;
  const FIXED_DT = 1 / 120; // 物理固定步长（锁步同步）
  let _acc = 0;             // 步长累加器
  let bannerTimer = null;

  let clouds = [];
  let birds = [];

  function makeStats() {
    return Array.from({ length: 1 + opponentCount }, () => ({ shots: 0, direct: 0, collapses: 0, damage: 0 }));
  }
  function tankCount() { return 1 + opponentCount; }
  // 双人模式里红方可以交给电脑（人机）或由第二位玩家操作（人人）
  function isAITank(tk) {
    // 联机模式无电脑：两端都是人类
    if (_netRole === 'host' || _netRole === 'guest') return false;
    return !!tk && tk.i > 0 && (mode === 'single' || (mode === 'duo' && duoAI));
  }
  function maxLivesFor(i) { return (mode === 'duo' || i === 0) ? START_LIVES : FOE_LIVES; }
  function activeTanks() { return tanks.filter((t) => t.alive); }
  // 玩家阵营仅 tanks[0]；电脑阵营为其余全部
  function foesAlive() { return tanks.slice(1).some((t) => t.alive); }
  function playerAlive() { return tanks[0] && tanks[0].alive; }

  // ============================================================
  // 5. 世界构建 & 回合流程
  // ============================================================
  function makeBlock(t, x, y, w, h) {
    const def = PIECE_DEF[t];
    const bw = w === undefined ? def.w : w, bh = h === undefined ? def.h : h;
    const fixed = isFixedType(t);
    return {
      type: t, x, y, w: bw, h: bh,
      cx: x + bw / 2, cy: y + bh / 2,
      hp: def.hp, maxHp: def.hp,
      state: fixed ? 'anchored' : 'resting',
      vy: 0, fallStartY: 0, wobble: 0,
      hitFlash: 0, shake: 0, hitTanks: new Set(), seed: _vrng() * 100
    };
  }

  function thetaToAngle(tk) { return tk.i === 0 ? -tk.theta : Math.PI + tk.theta; }
  function dirFor(tk, theta) {
    const a = tk.i === 0 ? -theta : Math.PI + theta;
    return { x: Math.cos(a), y: Math.sin(a) };
  }
  function speedFor(power) { return MIN_SPEED + clamp(power, 0, 1) * (MAX_SPEED - MIN_SPEED); }
  function tankRect(tk) { return { x: tk.x - 31, y: tk.y - 42, w: 62, h: 42 }; }
  function tankMuzzle(tk) {
    const d = dirFor(tk, tk.theta);
    const px = tk.x, py = tk.y - 38;
    return { x: px + d.x * 48, y: py + d.y * 48, dx: d.x, dy: d.y };
  }

  function setupWorld(layoutDef) {
    blocks = []; pendingExplosions = []; projectile = null;
    particles = []; floatTexts = []; previewDots = []; previewShape = null;
    charging = false; chargePower = 0; pointerId = null; ai = null; shake = 0; settleTime = 0; stateTimer = 0;
    layout = layoutDef;
    burnZones = [];
    for (const p of layoutDef.pieces) blocks.push(makeBlock(p.t, p.x, p.y, p.w, p.h));
    recomputeSupport(true);
    tanks = [];
    const spawns = layoutDef.spawns || layoutDef.tankX.map((x) => ({ x, y: layoutDef.tankY }));
    const n = tankCount();
    for (let i = 0; i < n; i++) {
      const sp = spawns[i] || spawns[spawns.length - 1];
      const foeHp = opponentCount === 3 ? 80 : (opponentCount === 2 ? 95 : FOE_HP);
      const hpMax = (mode === 'single' && i > 0) ? foeHp : MAX_HP;
      const tk = {
        i, x: sp.x, y: sp.y, facing: i === 0 ? 1 : -1,
        alive: lives[i] > 0, hp: hpMax, hpMax, state: 'grounded', vy: 0, fallStartY: sp.y, fallSource: 0,
        theta: 45 * DEG, aimAngle: 0, keyPower: 0.55,
        recoil: 0, hitFlash: 0, squash: 0, spawnT: 0, wobble: 0, smokeTimer: rand(0, 0.3),
        shell: 'std', ammo: freshAmmo(), moveFuel: MOVE_RANGE, moving: 0, walkT: 0,
        deathCause: null, lifeSettled: false
      };
      tk.aimAngle = thetaToAngle(tk);
      tanks.push(tk);
    }
  }

  function startAttract() {
    lives = [START_LIVES, FOE_LIVES, FOE_LIVES, FOE_LIVES];
    stats = makeStats(); persistHp = null;
    round = 1; current = 0; matchWinner = -1; wind = 0;
    setupWorld(buildLayout(0));
    for (const tk of tanks) { tk.spawnT = 1; tk.alive = true; tk.hp = tk.hpMax || MAX_HP; }
    state = 'menu';
    paused = false;
    bannerEl.classList.remove('show');
    updateHUD();
  }

  function pickMap() {
    // 场地选择：整块平台 / 经典六图 / 随机轮换；1 对 2、1 对 3 默认走竞技场
    const multi = mode === 'single' && opponentCount >= 2;
    if (mapChoice === 'flat') return FLAT_MAP;
    if (!mapBag.length) {
      if (multi) mapBag = [7, 8];
      else if (mapChoice === 'classic') mapBag = [0, 1, 2, 3, 4, 5];
      else mapBag = [0, 1, 2, 3, 4, 5, FLAT_MAP];
      for (let i = mapBag.length - 1; i > 0; i--) {
        const j = Math.floor(_rng() * (i + 1));
        [mapBag[i], mapBag[j]] = [mapBag[j], mapBag[i]];
      }
      if (mapBag[mapBag.length - 1] === lastMap && mapBag.length > 1) {
        [mapBag[0], mapBag[mapBag.length - 1]] = [mapBag[mapBag.length - 1], mapBag[0]];
      }
    }
    const idx = mapBag.pop();
    lastMap = idx;
    return idx;
  }

  function buildForRound(idx) {
    if (idx === FLAT_MAP) return buildFlat(idx);
    if (idx > FLAT_MAP) return buildArena(idx, opponentCount);
    return buildLayout(idx);
  }

  function startMatch(m, d, foes) {
    // 单机每局换新种子；联机种子由房主下发（已锁定），测试显式设的种子也不动
    if (_netRole === 'local' && !_seedLocked) clearCustomSeed();
    reseedIfNeeded();
    mode = m; difficulty = d;
    opponentCount = (m === 'single' && foes) ? clamp(Math.round(foes), 1, 3) : 1;
    // 双人对战双方都是玩家，命数对等；单人模式对手只有 1 命
    lives = m === 'duo' ? [START_LIVES, START_LIVES, FOE_LIVES, FOE_LIVES]
      : [START_LIVES, FOE_LIVES, FOE_LIVES, FOE_LIVES];
    stats = makeStats(); persistHp = null;
    round = 1; mapBag = []; lastMap = -1; matchWinner = -1; paused = false;
    overlayEl.classList.add('hidden');
    pauseOverlay.classList.add('hidden');
    menuScreen.classList.add('hidden');
    resultScreen.classList.add('hidden');
    stage.classList.add('playing');
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    Sfx.unlock();
    startRound(1);
  }

  function windLevel() { return Math.max(0, Math.min(5, Math.round(Math.abs(wind) / WIND_MAX * 5))); }
  function windText() {
    const lv = windLevel();
    if (lv <= 0) return '无风';
    return (wind > 0 ? '风 → ' : '风 ← ') + lv + ' 级';
  }

  // 在持续战场上为阵亡单位寻找安全落脚点：优先原出生点附近，其次任意固定地基
  function findRespawnSpot(tk) {
    const sp = (layout && layout.spawns && layout.spawns[tk.i]) ||
      { x: layout ? layout.tankX[tk.i] : 400, y: layout ? layout.tankY : 280 };
    let best = null;
    const consider = (b, wide) => {
      if (!b || b.state === 'falling') return;
      if (!wide && Math.abs(b.cx - sp.x) > 230) return;
      const y = b.y;
      if (y < 120 || y > WATER_Y - 40) return;
      const x = clamp(b.cx, 60, W - 60);
      if (!bodyClearAt(tk, x, y) || supportCoverAt(x, y) < SUPPORT_MIN) return;
      const d = Math.abs(x - sp.x) + Math.abs(y - sp.y) * 0.35;
      if (!best || d < best.d) best = { x, y, d };
    };
    for (const b of blocks) consider(b, false);
    if (!best) for (const b of blocks) if (isFixedType(b.type)) consider(b, true);
    return best ? { x: best.x, y: best.y } : { x: sp.x, y: sp.y };
  }

  function respawnTank(tk) {
    const spot = findRespawnSpot(tk);
    tk.x = spot.x; tk.y = spot.y;
    tk.alive = true; tk.hp = tk.hpMax || MAX_HP;
    tk.state = 'grounded'; tk.vy = 0; tk.fallStartY = tk.y; tk.fallSource = 0;
    tk.spawnT = 0; tk.theta = 45 * DEG; tk.aimAngle = thetaToAngle(tk);
    tk.keyPower = 0.55; tk.recoil = 0; tk.hitFlash = 0; tk.squash = 0; tk.wobble = 0;
    tk.shell = 'std'; tk.ammo = freshAmmo(); tk.moveFuel = MOVE_RANGE; tk.moving = 0; tk.walkT = 0;
    tk.deathCause = null; tk.killedBy = null; tk.lifeSettled = false;
    spawnDust(tk.x, tk.y, 12, TEAM[tk.i].light);
    addFloatText('援军入场！', tk.x, tk.y - 92, TEAM[tk.i].light, 22);
    Sfx.turn(tk.i);
  }

  function startRound(n) {
    round = n;
    const fresh = (n === 1 || !tanks.length);
    if (fresh) {
      // 只有新对局才建图；之后沿用同一片战场，破坏与坍塌全部保留
      const idx = pickMap();
      setupWorld(buildForRound(idx));
      for (const tk of tanks) {
        tk.hp = tk.hpMax || MAX_HP;
        tk.alive = lives[tk.i] > 0;
        tk.state = 'grounded';
      }
    } else {
      for (const tk of tanks) {
        tk.spawnT = 0;
        if (!tk.alive) {
          // 还有命才作为援军重新入场；命数耗尽则永远留在残骸状态
          if (lives[tk.i] > 0) respawnTank(tk);
          else tk.state = 'dead';
          continue;
        }
        tk.state = 'grounded'; tk.vy = 0; tk.fallStartY = tk.y;
        tk.keyPower = 0.55; tk.recoil = 0; tk.hitFlash = 0;
        tk.shell = 'std'; tk.ammo = freshAmmo(); tk.moveFuel = MOVE_RANGE; tk.moving = 0; tk.walkT = 0;
        tk.deathCause = null; tk.squash = 0;
      }
      projectile = null; pendingExplosions = []; previewDots = []; previewShape = null;
      charging = false; chargePower = 0; pointerId = null; ai = null;
    }
    // 每回合随机风向：20%~100% 最大风力，正右负左
    wind = (_rng() < 0.5 ? -1 : 1) * rand(0.2, 1) * WIND_MAX;
    // 回合行动队列只收当前存活坦克：刚被击毁的单位不会在后续回合继续开火
    turnQueue = tanks.filter((t) => t.alive && t.state !== 'dead').map((t) => t.i);
    startingPlayer = (n % 2 === 1 || turnQueue.length <= 1) ? 0 : turnQueue[turnQueue.length - 1];
    const si = turnQueue.indexOf(startingPlayer);
    if (si > 0) turnQueue = turnQueue.slice(si).concat(turnQueue.slice(0, si));
    turnPos = 0;
    current = turnQueue[0];
    lastShotOwner = current;
    inputMode = 'mouse'; charging = false; chargePower = 0; pointerId = null;
    moveBtnDir = 0; keysDown.clear();
    state = 'intro'; introTimer = 1.15;
    updateHUD();
    const foePart = opponentCount >= 2 ? (' · 1 对 ' + opponentCount) : '';
    const sceneTag = fresh ? layout.name : (layout.name + ' · 战场延续');
    showBanner('第 ' + round + ' 回合', sceneTag + foePart + ' · ' + TEAM[current].name + '先手 · ' + windText(), '#FFE066');
    Sfx.roundStart();
  }

  // 对手强度：人数越多，电脑力度上限/伤害越低（保证 1v2/1v3 可玩）
  function aiStrength() {
    const byCount = opponentCount === 1 ? 1 : (opponentCount === 2 ? 0.88 : 0.78);
    const byDiff = difficulty === 'easy' ? 0.86 : (difficulty === 'hard' ? 1.06 : 1);
    // 双人模式里电脑只是陪练，火力再让一档，别把玩家 2 的位置抢了风头
    const byDuo = (mode === 'duo' && duoAI) ? 0.9 : 1;
    return clamp(byCount * byDiff * byDuo, 0.5, 1.1);
  }
  function aiEffectiveDiff() {
    // 多对手时电脑按低一档思考，避免多个强 AI 集火
    if (opponentCount === 1) {
      if (mode === 'duo' && duoAI) return difficulty === 'hard' ? 'normal' : 'easy';
      return difficulty;
    }
    return difficulty === 'hard' ? 'normal' : 'easy';
  }

  function beginTurn(p) {
    current = p; charging = false; chargePower = 0; pointerId = null; ai = null;
    state = 'aiming'; settleTime = 0; stateTimer = 0;
    const tk = tanks[p];
    tk.keyPower = 0.55; tk.recoil = 0; tk.hitFlash = 0;
    tk.moveFuel = MOVE_RANGE; tk.moving = 0; moveBtnDir = 0; keysDown.clear();
    inputMode = 'mouse';
    const st = aiStrength();
    if (isAITank(tk)) {
      let plan;
      try { plan = chooseAIShot(tk, tanks[0], aiEffectiveDiff()); }
      catch (err) { console.warn('AI plan failed:', err); plan = { theta: 45 * DEG, power: 0.6, move: 0, shell: 'std' }; }
      // 下调对手炮弹能量：力度上限与可选弹种按强度裁剪
      plan.power = clamp(plan.power * st, 0.1, st > 0.95 ? 1 : st);
      if (st < 0.85 && (plan.shell === 'cluster' || plan.shell === 'napalm')) plan.shell = 'std';
      if (plan.shell && canUseShell(tk, plan.shell)) tk.shell = plan.shell; else tk.shell = 'std';
      const toX = tk.x + (plan.move || 0);
      ai = { active: true, phase: 'think', t: 0, plan, fromTheta: tk.theta, power: 0, fromX: tk.x, toX, strength: st };
    } else {
      if (!canUseShell(tk, tk.shell)) tk.shell = 'std';
    }
    updateHUD();
    if (isAITank(tk)) {
      const powerTag = st !== 1 ? ' · 火力 ' + Math.round(st * 100) + '%' : '';
      showBanner(TEAM[p].name + '回合', DIFF_LABEL[difficulty] + '电脑计算弹道中' + powerTag, TEAM[p].color);
    } else {
      showBanner(TEAM[p].name + '回合', mode === 'duo' ? (roleLabel(p) + ' · 按住蓄力，松开开炮') : '按住蓄力，松开开炮', TEAM[p].color);
    }
    Sfx.turn(p);
  }

  function goMenu() {
    paused = false;
    moveBtnDir = 0; keysDown.clear();
    pauseOverlay.classList.add('hidden');
    overlayEl.classList.remove('hidden');
    menuScreen.classList.remove('hidden');
    resultScreen.classList.add('hidden');
    stage.classList.remove('playing');
    startAttract();
    updateSoundBtn();
    // 联机对局结束返回菜单：释放联机身份，避免残留影响单机
    if (netIsActive()) {
      netSend({ t: 'leave' });
      setNetRole('local', -1);
      clearCustomSeed();          // 联机种子失效，单机恢复每局随机
      netShowRoom('', '');
      netStatus('已离开房间', '');
    }
  }

  function isHumanTurn() {
    // 联机：只有轮到自己座位时才可操作，另一端等待
    if (_netRole === 'host' || _netRole === 'guest') return current === _netTurnOwner;
    return mode === 'duo' ? !(duoAI && current > 0) : current === 0;
  }
  function isAITurn() { return isAITank(tanks[current]); }

  // ============================================================
  // 6. 支撑 & 坍塌物理
  // ============================================================
  function overlapX(a, b) { return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x); }
  function overlapTankBlock(tk, b) { return Math.min(tk.x + 30, b.x + b.w) - Math.max(tk.x - 30, b.x); }
  // 两个支撑件是否接触（矩形相交或贴合，允许 1.5px 误差）
  function rectsTouch(a, b) {
    const g = 1.5;
    return a.x < b.x + b.w + g && a.x + a.w > b.x - g && a.y < b.y + b.h + g && a.y + a.h > b.y - g;
  }
  // 从所有固定件（钢锚柱 / 岩基）出发，沿接触关系求出与锚点连成一体的刚性部分
  function anchoredSetOf(list) {
    const set = new Set();
    const queue = [];
    for (const b of list) {
      if (isFixedType(b.type) && b.state !== 'falling') { set.add(b); queue.push(b); }
    }
    while (queue.length) {
      const b = queue.pop();
      for (const o of list) {
        if (set.has(o) || o.state === 'falling') continue;
        if (rectsTouch(b, o)) { set.add(o); queue.push(o); }
      }
    }
    return set;
  }

  function startFallingBlock(b) {
    b.state = 'falling';
    b.vy = 0; b.fallStartY = b.y; b.wobble = rand(0, 2); b.hitTanks = new Set();
  }

  function recomputeSupport(silent) {
    // 1) 与锚点接触连通的部分保持固定
    const live = blocks.filter((b) => b.state !== 'falling');
    const anchoredSet = anchoredSetOf(live);
    // 2) 未连通的：只要下方有已支撑的支撑件托着，就处于 resting
    const supported = new Set(anchoredSet);
    const candidates = live.filter((b) => !anchoredSet.has(b));
    let changed = true;
    while (changed) {
      changed = false;
      for (const b of candidates) {
        if (supported.has(b)) continue;
        for (const s of supported) {
          if (Math.abs(s.y - (b.y + b.h)) < 1.5 && overlapX(s, b) >= 8) {
            supported.add(b); changed = true; break;
          }
        }
      }
    }
    // 3) 应用状态
    let anyNew = false;
    for (const b of blocks) {
      if (isFixedType(b.type)) { b.state = 'anchored'; continue; }
      if (anchoredSet.has(b)) b.state = 'anchored';
      else if (supported.has(b)) b.state = 'resting';
      else if (b.state !== 'falling') { startFallingBlock(b); anyNew = true; }
    }
    if (anyNew && !silent) Sfx.creak();
  }

  function tankHasSupport(tk) {
    return supportCoverAt(tk.x, tk.y) >= SUPPORT_MIN;
  }

  // ---------- 坦克移动 ----------
  // 坦克身体在 (x, y) 是否与未坠落的支撑件相撞
  function bodyClearAt(tk, x, y, ignoreTopY) {
    if (x < 44 || x > W - 44) return false;
    const bx0 = x - TANK_HALF + 2, bx1 = x + TANK_HALF - 2;
    const by0 = y - 40, by1 = y - 2;
    for (const b of blocks) {
      if (b.state === 'falling') continue;
      // 下台阶时允许从刚离开的踏板边缘滑出，否则上层踏板会卡住车身
      if (ignoreTopY !== undefined && Math.abs(b.y - ignoreTopY) < 2) continue;
      if (b.y + b.h <= by0 + 1 || b.y >= by1) continue;
      if (bx0 < b.x + b.w - 1 && bx1 > b.x + 1) return false;
    }
    return true;
  }

  // 脚底支撑宽度：同高支撑直接计覆盖；小缺口两侧都有支撑时按可跨越的桥面处理
  function supportCoverAt(x, y) {
    let cover = 0, leftGap = Infinity, rightGap = Infinity;
    for (const b of blocks) {
      if (b.state === 'falling') continue;
      if (Math.abs(b.y - y) > 4) continue;
      const ov = Math.min(x + 22, b.x + b.w) - Math.max(x - 22, b.x);
      if (ov > 0) cover += ov;
      const gapL = x - (b.x + b.w);
      if (gapL >= -2 && gapL < leftGap) leftGap = gapL;
      const gapR = b.x - x;
      if (gapR >= -2 && gapR < rightGap) rightGap = gapR;
    }
    if (cover >= SUPPORT_MIN) return cover;
    if (leftGap <= GAP_SPAN && rightGap <= GAP_SPAN) return SUPPORT_MIN + 1;
    // 单侧悬边：最多 26px 仍算踩住，便于逐级下台阶且减少误坠落
    if (Math.min(leftGap, rightGap) <= 26) return SUPPORT_MIN + 1;
    return cover;
  }

  // 从参考高度出发，在台阶/落差范围内寻找可站立姿态；返回脚下 y，找不到返回 null
  function standPoseAt(tk, x, refY) {
    const base = refY === undefined ? tk.y : refY;
    const levels = [];
    for (let dy = 0; dy <= STEP_UP; dy += 2) levels.push({ y: base - dy, cost: dy });
    for (let dy = 2; dy <= STEP_DOWN; dy += 2) levels.push({ y: base + dy, cost: dy * 1.25 });
    levels.sort((a, b) => a.cost - b.cost);
    for (const lv of levels) {
      if (lv.y < 120 || lv.y > WATER_Y - 12) continue;
      const steppingDown = lv.y > base + 0.1;
      if (!bodyClearAt(tk, x, lv.y, steppingDown ? base : undefined)) continue;
      if (supportCoverAt(x, lv.y) < SUPPORT_MIN) continue;
      return lv.y;
    }
    return null;
  }

  function canTankStandAt(tk, x) { return standPoseAt(tk, x, tk.y) !== null; }

  // 沿一个方向逐 2px 试探，记录可走到的最远点与那里脚下高度
  function walkTrace(tk, dir, maxDist) {
    const pts = [];
    let pose = { x: tk.x, y: tk.y };
    const dist = Math.min(maxDist, MOVE_RANGE);
    for (let d = 2; d <= dist + 0.001; d += 2) {
      const x = tk.x + dir * d;
      const y = standPoseAt(tk, x, pose.y);
      if (y === null) break;
      pose = { x, y };
      pts.push(pose);
    }
    return pts;
  }

  // 当前剩余移动力内，左右各能走到哪里（含高度变化）
  function walkBounds(tk, maxDist) {
    const dist = maxDist === undefined ? tk.moveFuel : maxDist;
    let min = tk.x, max = tk.x, yMin = tk.y, yMax = tk.y;
    if (!tk || !tk.alive || tk.state !== 'grounded' || dist <= 0.5) return { min, max, yMin, yMax };
    const left = walkTrace(tk, -1, dist);
    if (left.length) { min = left[left.length - 1].x; yMin = left[left.length - 1].y; }
    const right = walkTrace(tk, 1, dist);
    if (right.length) { max = right[right.length - 1].x; yMax = right[right.length - 1].y; }
    return { min, max, yMin, yMax };
  }

  function aiCanWalkTo(tk, targetX) {
    const dx = targetX - tk.x;
    if (Math.abs(dx) < 1) return true;
    if (Math.abs(dx) > MOVE_RANGE + 0.5) return false;
    const dir = Math.sign(dx);
    let pose = { x: tk.x, y: tk.y };
    for (let d = 4; d <= Math.abs(dx) + 0.001; d += 4) {
      const x = tk.x + dir * d;
      const y = standPoseAt(tk, x, pose.y);
      if (y === null) return false;
      pose = { x, y };
    }
    return true;
  }

  function updateTankMovement(dt) {
    if (state !== 'aiming' || paused || !isHumanTurn()) return;
    const tk = tanks[current];
    if (!tk || !tk.alive || tk.state !== 'grounded') return;
    let dir = moveBtnDir;
    if (!dir) dir = (keysDown.has('a') ? -1 : 0) + (keysDown.has('d') ? 1 : 0);
    if (!dir || tk.moveFuel <= 0) return;
    const step = Math.min(MOVE_SPEED * dt, tk.moveFuel);
    const sub = Math.max(1, Math.ceil(step / 2));
    let moved = 0;
    for (let i = 0; i < sub && moved < step - 0.001; i++) {
      const d = Math.min(2, step - moved);
      const nx = tk.x + dir * d;
      const ny = standPoseAt(tk, nx, tk.y);
      if (ny === null) break;
      if (Math.abs(ny - tk.y) > 0.01) {
        tk.y = ny; tk.squash = Math.max(tk.squash, 0.2);
      }
      tk.x = nx; moved += d;
    }
    if (moved > 0) {
      tk.moveFuel = Math.max(0, tk.moveFuel - moved);
      tk.moving = dir;
      tk.walkT += moved * 0.09;
      if (_vrng() < 0.4) spawnDust(tk.x - dir * 20, tk.y, 1, '#EFE3CF');
    }
  }

  function removeBlockFromWorld(blk) {
    const i = blocks.indexOf(blk);
    if (i >= 0) blocks.splice(i, 1);
  }

  function updatePendingExplosions(dt) {
    if (!pendingExplosions.length) return;
    const due = [];
    for (const e of pendingExplosions) {
      e.delay -= dt;
      if (e.delay <= 0) due.push(e);
    }
    if (due.length) {
      pendingExplosions = pendingExplosions.filter((e) => e.delay > 0);
      for (const e of due) doExplosion(e.x, e.y, e.opts);
    }
  }

  function updateBlocks(dt) {
    const falling = blocks.filter((b) => b.state === 'falling');
    if (!falling.length) return;
    falling.sort((a, b) => (b.y + b.h) - (a.y + a.h));
    let changed = false;

    for (const b of falling) {
      if (!blocks.includes(b) || b.state !== 'falling') continue;
      b.vy += BLOCK_GRAV * dt;
      const oldBottom = b.y + b.h;
      b.y += b.vy * dt;
      b.wobble += dt;
      b.cx = b.x + b.w / 2; b.cy = b.y + b.h / 2;
      const newBottom = b.y + b.h;

      // 砸中坦克
      let hitTank = false;
      for (const tk of tanks) {
        if (!tk.alive || b.hitTanks.has(tk.i)) continue;
        const r = tankRect(tk);
        if (b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y) {
          b.hitTanks.add(tk.i);
          const dmg = Math.round(clamp(8 + b.vy * 0.018, 10, 26));
          applyTankDamage(tk, dmg, lastShotOwner, 'crush');
          destroyBlock(b, lastShotOwner, 'crush');
          hitTank = true; changed = true; break;
        }
      }
      if (hitTank) continue;

      // 落水
      if (newBottom >= WATER_Y - 1) {
        const cx = b.cx;
        if (isExplosiveType(b.type)) {
          removeBlockFromWorld(b);
          pendingExplosions.push({ x: cx, y: WATER_Y - 16, delay: 0.03, opts: { tnt: true, source: lastShotOwner } });
        } else {
          removeBlockFromWorld(b);
          spawnSplash(cx, WATER_Y, 0.55);
          Sfx.splash(false);
        }
        changed = true; continue;
      }

      // 落到别的方块上
      let landTop = Infinity;
      for (const o of blocks) {
        if (o === b || o.state === 'falling') continue;
        const top = o.y;
        if (top >= oldBottom - 2.5 && top <= newBottom + 0.01 && overlapX(o, b) >= 8) {
          if (top < landTop) landTop = top;
        }
      }
      if (landTop < Infinity) {
        b.y = landTop - b.h; b.vy = 0; b.state = 'resting'; b.wobble = 0;
        b.cy = b.y + b.h / 2;
        spawnDust(b.cx, b.y + b.h, 4, '#EFE3CF');
        Sfx.thud(0.12);
        changed = true;
      }
    }
    if (changed) recomputeSupport(true);
  }

  function updateTanksPhysics(dt) {
    for (const tk of tanks) {
      if (!tk.alive) continue;
      if (tk.state === 'grounded') {
        if (!tankHasSupport(tk)) {
          tk.state = 'falling'; tk.vy = 0; tk.fallStartY = tk.y; tk.wobble = 0; tk.fallSource = lastShotOwner;
        }
      } else if (tk.state === 'falling') {
        tk.vy += TANK_GRAV * dt;
        const oldY = tk.y;
        tk.y += tk.vy * dt;
        tk.wobble += dt;
        if (tk.y >= WATER_Y + 6) {
          spawnSplash(tk.x, WATER_Y, 1.4);
          Sfx.splash(true);
          killTank(tk, 'fall', tk.fallSource);
          continue;
        }
        let landTop = Infinity;
        for (const o of blocks) {
          if (o.state === 'falling') continue;
          const top = o.y;
          if (top >= oldY - 2 && top <= tk.y + 0.01 && overlapTankBlock(tk, o) >= 12) {
            if (top < landTop) landTop = top;
          }
        }
        if (landTop < Infinity) {
          tk.y = landTop; tk.state = 'grounded'; tk.vy = 0; tk.wobble = 0; tk.squash = 1;
          const fallH = tk.y - tk.fallStartY;
          spawnDust(tk.x, tk.y, 8, '#EFE3CF');
          Sfx.thud(0.3);
          if (fallH > 80) {
            const dmg = Math.round(clamp((fallH - 80) * 0.3, 0, 40));
            if (dmg > 0) applyTankDamage(tk, dmg, tk.fallSource, 'fall');
          }
        }
      }
    }
  }

  function anyWorldActivity() {
    if (pendingExplosions.length) return true;
    for (const b of blocks) if (b.state === 'falling') return true;
    for (const tk of tanks) if (tk.alive && tk.state === 'falling') return true;
    return false;
  }

  function updateWorld(dt) {
    updatePendingExplosions(dt);
    updateBlocks(dt);
    updateTanksPhysics(dt);
  }

  // 燃烧弹留下的火场：在 settled 之外的阶段也持续结算，直到烧尽
  // ⚠ 锁步要点：联机时 aiming 阶段长度取决于人类思考时间，两端不一致。
  //   因此该阶段只播火焰粒子、冻结 life/tick 计时，
  //   伤害只在固定时长的阶段（flying / settling / intro / roundEnd）结算。
  //   单机不受此约束，保持原有手感（瞄准时火场照样烧）。
  function updateBurnZones(dt) {
    if (!burnZones.length) return;
    const frozen = (state === 'aiming') && netIsActive();
    for (const z of burnZones) {
      if (frozen) {
        // 只播视觉，不动计时
        if (_vrng() < dt * 26) {
          addParticle({ type: 'fire', x: z.x + vrand(-z.r * 0.7, z.r * 0.7), y: z.y + vrand(-8, 6), vx: vrand(-14, 14), vy: vrand(-70, -28), g: -20, life: vrand(0.3, 0.6), size: vrand(5, 9), color: _vrng() < 0.5 ? '#FF7A2F' : '#FFD23F', drag: 1.4 });
        }
        continue;
      }
      z.life -= dt;
      z.tick -= dt;
      if (_vrng() < dt * 26) {
        addParticle({ type: 'fire', x: z.x + vrand(-z.r * 0.7, z.r * 0.7), y: z.y + vrand(-8, 6), vx: vrand(-14, 14), vy: vrand(-70, -28), g: -20, life: vrand(0.3, 0.6), size: vrand(5, 9), color: _vrng() < 0.5 ? '#FF7A2F' : '#FFD23F', drag: 1.4 });
      }
      if (z.tick <= 0) {
        z.tick = 0.4;
        for (const tk of tanks) {
          if (!tk.alive) continue;
          const d = Math.hypot(tk.x - z.x, (tk.y - 20) - z.y);
          if (d <= z.r) {
            const dmg = Math.round(z.dps * 0.4 * (1 - 0.35 * d / z.r));
            applyTankDamage(tk, dmg, z.source, 'burn', { silentText: true });
            addFloatText('灼烧 -' + dmg, tk.x + vrand(-8, 8), tk.y - 88, '#FF8A3C', 18);
          }
        }
      }
    }
    burnZones = burnZones.filter((z) => z.life > 0);
  }

  // ============================================================
  // 7. 伤害 / 爆炸 / 击杀
  // ============================================================
  function applyTankDamage(tk, dmg, source, cause, opts) {
    if (!tk.alive || dmg <= 0) return;
    const lethal = tk.hp - dmg <= 0;
    tk.hp = Math.max(0, tk.hp - dmg);
    tk.hitFlash = 1;
    tk.squash = Math.max(tk.squash, 0.6);
    if (source !== tk.i && stats[source]) stats[source].damage += dmg;
    if (!lethal && !(opts && opts.silentText)) {
      addFloatText('-' + dmg, tk.x + vrand(-10, 10), tk.y - 92 + vrand(-4, 4), dmg >= 25 ? '#FFE066' : '#FFFFFF', dmg >= 25 ? 28 : 22);
    }
    spawnHitSparks(tk.x, tk.y - 24, dmg);
    if (tk.hp <= 0) killTank(tk, 'destroyed', source);
    updateHUD();
  }

  function killTank(tk, cause, source) {
    if (!tk.alive) return;
    tk.alive = false; tk.hp = 0; tk.state = 'dead'; tk.deathCause = cause; tk.killedBy = source;
    if (cause === 'fall') {
      if (source !== tk.i && stats[source]) stats[source].collapses++;
      addFloatText('落水!', clamp(tk.x, 70, W - 70), WATER_Y - 92, '#9BEBFF', 34);
    } else {
      spawnTankExplosion(tk);
      addFloatText('击毁!', clamp(tk.x, 70, W - 70), tk.y - 92, '#FFE66D', 32);
      Sfx.tankBoom();
      shake = Math.max(shake, 17);
    }
    updateHUD();
  }

  function destroyBlock(blk, source, cause) {
    if (!blk || !blocks.includes(blk)) return;
    removeBlockFromWorld(blk);
    if (isExplosiveType(blk.type)) {
      pendingExplosions.push({ x: blk.cx, y: blk.cy, delay: 0.1, opts: { tnt: true, source } });
      spawnDebris(blk, 8);
      addFloatText(blk.type === 'O' ? '油桶爆炸!' : 'TNT!', blk.cx, blk.cy - 16, '#FF9B7A', 22);
      Sfx.fuse();
    } else {
      spawnDebris(blk, 10);
      Sfx.breakBlock(blk.type);
    }
  }

  function doExplosion(x, y, opts) {
    opts = opts || {};
    const isT = !!opts.tnt;
    const sd = isT ? TNT_SHELL : (SHELLS[opts.shell] || SHELLS.std);
    // 能量：力度越大，弹坑越大、坦克伤害范围也略大（TNT 固定按满能量）
    const power = isT ? 1 : clamp(opts.power === undefined ? 1 : opts.power, 0.08, 1);
    const eScale = isT ? 1 : (0.78 + 0.44 * power);
    const tR = sd.tankR * eScale, tMax = sd.tankMax * (isT ? 1 : (0.84 + 0.3 * power)), tMin = sd.tankMin;
    const source = opts.source === undefined ? lastShotOwner : opts.source;

    if (opts.directTank) {
      if (opts.directTank.i !== source && stats[source]) stats[source].direct++;
    }

    // 坦克伤害
    for (const tk of tanks) {
      if (!tk.alive) continue;
      const d = Math.hypot(tk.x - x, (tk.y - 24) - y);
      let dmg = 0;
      if (d < tR) dmg += tMin + (tMax - tMin) * (1 - d / tR);
      const isDirect = opts.directTank === tk;
      if (isDirect) dmg += sd.directBonus;
      if (dmg > 0) {
        const rounded = Math.round(dmg);
        applyTankDamage(tk, rounded, source, isT ? 'tnt' : (sd.id === 'drill' ? 'drill' : 'blast'), isDirect ? { silentText: true } : null);
        if (isDirect && tk.alive) {
          addFloatText('直接命中! -' + rounded, clamp(tk.x, 118, W - 118), tk.y - 112, '#FFE66D', 26);
        }
      }
    }

    // 方块破坏：按能量生成不规则弹坑形状，形状内（按材质硬度）的方块被炸碎
    const shape = makeBlastShape(x, y, power, sd);
    const toDestroy = [];
    for (const blk of blocks) {
      const ratio = shapeRatio(shape, blk.cx, blk.cy);
      if (isFixedType(blk.type)) {
        if (ratio <= 1.05) {
          blk.hitFlash = Math.max(blk.hitFlash, 0.9);
          blk.shake = Math.max(blk.shake, 7);
        }
        continue;
      }
      const tough = blockToughness(blk.type);
      if (ratio <= tough) {
        blk.hp = 0; blk.hitFlash = 1; blk.shake = Math.max(blk.shake, 9);
        toDestroy.push(blk);
      } else if (ratio <= tough + 0.18) {
        // 擦到坑沿：震裂但不一定碎
        const edge = 1 - (ratio - tough) / 0.18;
        blk.hp -= 18 + 34 * edge;
        blk.hitFlash = 1; blk.shake = Math.max(blk.shake, 7);
        if (blk.hp <= 0) toDestroy.push(blk);
      }
    }

    spawnExplosion(x, y, isT || sd.big, sd.id);
    spawnBlastWave(shape, sd);
    // 沿坑沿喷出尘烟
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU + 0.2;
      const k = Math.round(a / TAU * shape.n) % shape.n;
      const r = shape.radii[k];
      spawnDust(x + Math.cos(a) * r * shape.sx * 0.9, y + Math.sin(a) * r * shape.sy * 0.9, 1, sd.id === 'drill' ? '#DDF7FF' : '#EFE3CF');
    }
    shake = Math.max(shake, sd.shake);
    Sfx.explosion(isT || sd.big);

    // 燃烧弹：留下持续灼烧的火场
    if (sd.burn && !isT) {
      burnZones.push({ x, y: y - 6, r: sd.burn.radius, dps: sd.burn.dps, life: sd.burn.life, tick: 0.35, source });
      addFloatText('燃烧区!', x, y - 40, '#FF7A2F', 22);
    }
    // 集束弹：命中后分裂子母弹，延迟引爆形成多个弹坑
    if (sd.cluster && !isT) {
      const c = sd.cluster;
      for (let i = 0; i < c.count; i++) {
        const a = Math.PI * (0.15 + 0.7 * (i / Math.max(1, c.count - 1))) + rand(-0.12, 0.12);
        const sx = clamp(x + Math.cos(a) * c.radius, 20, W - 20);
        const sy = clamp(y + Math.sin(a) * c.radius * 0.55 - 30, 40, WATER_Y - 10);
        pendingExplosions.push({ x: sx, y: sy, delay: 0.09 + i * 0.06, opts: { shell: 'he', power: clamp(power * c.scale, 0.3, 1), source, noCluster: true } });
      }
      addFloatText('集束分裂 ×' + c.count + '!', x, y - 40, '#FF8AD8', 22);
      Sfx.fuse();
    }

    for (const blk of toDestroy) destroyBlock(blk, source, 'explosion');
    recomputeSupport(false);
  }

  // ============================================================
  // 7.5 爆炸形状（能量 → 弹坑大小 / 轮廓）
  // ============================================================
  function hash01(seed, k) {
    const v = Math.sin(seed * 127.1 + k * 311.7) * 43758.5453;
    return v - Math.floor(v);
  }
  function shapeSeed(x, y) {
    let h = Math.imul(Math.round(x * 0.25) | 0, 374761393) + Math.imul(Math.round(y * 0.25) | 0, 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  // 材质抗炸系数：木板/木箱最脆，石砖次之，石板/石柱/钢梁抗炸
  function blockToughness(type) {
    const d = PIECE_DEF[type];
    return d ? d.tough : 1;
  }
  // 生成确定性弹坑形状：同一落点 + 同一力度 → 同一形状（AI 模拟与实战一致）
  // 力度对半径的影响刻意做大：低力只能啃小坑，满力才能掀翻石板/钢梁
  function makeBlastShape(x, y, power, sd) {
    const p = clamp(power === undefined ? 1 : power, 0.08, 1);
    const id = sd.id;
    let R, amp, sx = 1, sy = 1, spikes = 2, spikeAmp = 0.3;
    if (id === 'tnt') { R = 78; amp = 0.2; spikes = 2; spikeAmp = 0.26; }
    else if (id === 'he') { R = 44 + 58 * p; amp = 0.15; spikes = 3; spikeAmp = 0.24; }
    else if (id === 'drill') { R = 30 + 50 * p; amp = 0.16; sx = 0.7; sy = 1.45; spikes = 3; spikeAmp = 0.22; }
    else if (id === 'napalm') { R = 48 + 62 * p; amp = 0.2; spikes = 5; spikeAmp = 0.3; }
    else if (id === 'cluster') { R = 38 + 50 * p; amp = 0.14; sx = 1.18; sy = 0.92; spikes = 4; spikeAmp = 0.2; }
    else { R = 22 + 52 * p; amp = 0.22; spikes = 3; spikeAmp = 0.34; }
    const N = 24;
    const seed = shapeSeed(x, y) + p * 0.37;
    const radii = new Float32Array(N);
    const spikeDirs = [];
    for (let k = 0; k < spikes; k++) {
      spikeDirs.push((seed * TAU + k * (TAU / spikes) + (hash01(seed, k) - 0.5) * 0.9) % TAU);
    }
    for (let i = 0; i < N; i++) {
      const a = i / N * TAU;
      const n = 0.55 * Math.sin(a * 3 + seed * 9.1) + 0.3 * Math.sin(a * 5 - seed * 13.7) + 0.15 * Math.sin(a * 8 + seed * 21.3);
      let f = 1 + amp * n;
      for (const sa of spikeDirs) {
        let d = Math.abs(a - sa); if (d > Math.PI) d = TAU - d;
        const w = 0.3;
        if (d < w) f *= 1 + spikeAmp * (1 - d / w);
      }
      radii[i] = R * Math.max(0.45, f);
    }
    return { x, y, n: N, radii, sx, sy, R, power: p, id };
  }
  // 点相对弹坑的归一化距离：< 1 在坑内，= 1 在坑沿
  function shapeRatio(shape, px, py) {
    const dx = (px - shape.x) / shape.sx, dy = (py - shape.y) / shape.sy;
    const d = Math.hypot(dx, dy);
    if (d < 0.001) return 0;
    let a = Math.atan2(dy, dx); if (a < 0) a += TAU;
    const f = a / TAU * shape.n;
    const i0 = Math.floor(f) % shape.n, i1 = (i0 + 1) % shape.n;
    const r = shape.radii[i0] + (shape.radii[i1] - shape.radii[i0]) * (f - Math.floor(f));
    return d / r;
  }
  function shapePath(shape, scale) {
    const s = scale === undefined ? 1 : scale;
    ctx.beginPath();
    for (let i = 0; i <= shape.n; i++) {
      const k = i % shape.n;
      const a = k / shape.n * TAU;
      const r = shape.radii[k] * s;
      const px = shape.x + Math.cos(a) * r * shape.sx;
      const py = shape.y + Math.sin(a) * r * shape.sy;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  // ============================================================
  // 8. 开炮 & 弹道模拟
  // ============================================================
  function circleRect(cx, cy, r, rect) {
    const nx = clamp(cx, rect.x, rect.x + rect.w);
    const ny = clamp(cy, rect.y, rect.y + rect.h);
    const dx = cx - nx, dy = cy - ny;
    return dx * dx + dy * dy <= r * r;
  }

  function simulateShot(tk, theta, power, shellId) {
    const sd = SHELLS[shellId] || SHELLS.std;
    const d = dirFor(tk, theta);
    let x = tk.x + d.x * 48, y = (tk.y - 38) + d.y * 48;
    const sp = speedFor(power);
    let vx = d.x * sp, vy = d.y * sp;
    const dt = 1 / 120, hitR = 5, maxT = 5.5;
    let t = 0, pierceLeft = sd.pierce;
    const passed = new Set();
    while (t < maxT) {
      vy += GRAV * dt; vx += wind * dt; x += vx * dt; y += vy * dt; t += dt;
      if (y >= WATER_Y) return { kind: 'water', x, y: WATER_Y, t };
      if (x < -60 || x > W + 60 || y > H + 60) return { kind: 'out', x, y, t };
      for (const o of tanks) {
        if (!o.alive) continue;
        if (o === tk && t < 0.12) continue;
        if (circleRect(x, y, hitR, tankRect(o))) return { kind: 'tank', tank: o, x, y, t };
      }
      for (const b of blocks) {
        if (passed.has(b)) continue;
        if (circleRect(x, y, hitR, { x: b.x, y: b.y, w: b.w, h: b.h })) {
          if (pierceLeft > 0 && !isFixedType(b.type)) { pierceLeft--; passed.add(b); continue; }
          return { kind: 'block', block: b, x, y, t };
        }
      }
    }
    return { kind: 'timeout', x, y, t };
  }

  function computePreview(tk, theta, power) {
    const dots = [];
    const sd = SHELLS[tk.shell] || SHELLS.std;
    const d = dirFor(tk, theta);
    let x = tk.x + d.x * 48, y = (tk.y - 38) + d.y * 48;
    const sp = speedFor(power);
    let vx = d.x * sp, vy = d.y * sp;
    const dt = 1 / 60;
    let t = 0, nextDot = 0.028, pierceLeft = sd.pierce, hit = false;
    const passed = new Set();
    while (t < 1.22 && dots.length < 20) {
      vy += GRAV * dt; vx += wind * dt; x += vx * dt; y += vy * dt; t += dt;
      if (t >= nextDot) { dots.push({ x, y }); nextDot += 0.06; }
      if (y >= WATER_Y || x < -40 || x > W + 40 || y > H + 40) { hit = true; break; }
      for (const b of blocks) {
        if (passed.has(b)) continue;
        if (circleRect(x, y, 4, { x: b.x, y: b.y, w: b.w, h: b.h })) {
          if (pierceLeft > 0 && !isFixedType(b.type)) { pierceLeft--; passed.add(b); continue; }
          hit = true; break;
        }
      }
      if (!hit) {
        for (const o of tanks) {
          if (!o.alive || o === tk) continue;
          if (circleRect(x, y, 4, tankRect(o))) { hit = true; break; }
        }
      }
      if (hit) break;
    }
    return { dots, hit, x, y, shell: sd.id };
  }

  function updatePreview() {
    previewDots = [];
    previewShape = null;
    if (state !== 'aiming') return;
    if (isAITurn()) return;
    const tk = tanks[current];
    // 人类玩家始终预览：鼠标/键盘瞄准时显示当前力度，蓄力时随力量条实时变化
    const power = charging ? chargePower : tk.keyPower;
    if (power <= 0.02) return;
    const res = computePreview(tk, tk.theta, power);
    previewDots = res.dots;
    if (res.hit) previewShape = makeBlastShape(res.x, res.y, power, SHELLS[res.shell] || SHELLS.std);
  }

  function canUseShell(tk, id) {
    const sd = SHELLS[id];
    if (!sd || !tk) return false;
    if (!isFinite(sd.ammo)) return true;
    return !!(tk.ammo && tk.ammo[id] > 0);
  }

  function fireShot(tk, power) {
    if (state !== 'aiming') return;
    if (!canUseShell(tk, tk.shell)) tk.shell = 'std';
    const sd = SHELLS[tk.shell] || SHELLS.std;
    power = clamp(power, 0.08, 1);
    const m = tankMuzzle(tk);
    const sp = speedFor(power);
    projectile = {
      x: m.x, y: m.y, vx: m.dx * sp, vy: m.dy * sp, owner: tk.i, age: 0, rot: 0, trailT: 0, power,
      shell: sd.id, pierceLeft: sd.pierce, passed: new Set()
    };
    if (isFinite(sd.ammo)) tk.ammo[sd.id] = Math.max(0, (tk.ammo[sd.id] || 0) - 1);
    charging = false; chargePower = 0; pointerId = null; moveBtnDir = 0; stopChargeSound();
    if (ai) ai.active = false;
    state = 'flying'; settleTime = 0; previewDots = []; previewShape = null;
    lastShotOwner = tk.i;
    tk.recoil = 1;
    stats[tk.i].shots++;
    shake = Math.max(shake, 4);
    spawnMuzzle(m.x, m.y, m.dx, m.dy);
    Sfx.shoot(power, sd.id);
    if (sd.id !== 'std') addFloatText(sd.name + '!', clamp(tk.x, 90, W - 90), tk.y - 104, sd.accent, 20);
    updateHUD();
  }

  function enterSettling() {
    state = 'settling'; settleTime = 0; previewDots = []; previewShape = null;
    updateHUD();
  }

  function updateProjectile(dt) {
    if (!projectile) return;
    const p = projectile;
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    for (let s = 0; s < n && projectile; s++) {
      p.age += h; p.vy += GRAV * h; p.vx += wind * h; p.x += p.vx * h; p.y += p.vy * h; p.rot += h * 10;
      p.trailT -= h;
      if (p.trailT <= 0) { p.trailT = 0.028; spawnTrail(p.x, p.y, p.shell); }

      if (p.y >= WATER_Y) {
        spawnSplash(p.x, WATER_Y, 0.5);
        Sfx.splash(false);
        projectile = null;
        enterSettling();
        return;
      }
      if (p.x < -70 || p.x > W + 70 || p.y > H + 80) {
        projectile = null;
        enterSettling();
        return;
      }

      let hit = null;
      for (const tk of tanks) {
        if (!tk.alive) continue;
        if (tk.i === p.owner && p.age < 0.12) continue;
        if (circleRect(p.x, p.y, 6, tankRect(tk))) { hit = { kind: 'tank', tank: tk, x: p.x, y: p.y }; break; }
      }
      if (!hit) {
        for (const b of blocks) {
          if (p.passed.has(b)) continue;
          if (circleRect(p.x, p.y, 5, { x: b.x, y: b.y, w: b.w, h: b.h })) {
            // 钻地弹：穿透前 N 个方块，不引爆
            if (p.pierceLeft > 0 && !isFixedType(b.type)) {
              p.pierceLeft--;
              p.passed.add(b);
              spawnHitSparks(p.x, p.y, 6);
              spawnDust(p.x, p.y, 3, '#DCE8F5');
              Sfx.drillTick();
              shake = Math.max(shake, 3);
              continue;
            }
            hit = { kind: 'block', block: b, x: p.x, y: p.y };
            break;
          }
        }
      }
      if (hit) {
        const owner = p.owner;
        const shellId = p.shell;
        const shotPower = p.power;
        projectile = null;
        enterSettling();
        if (hit.kind === 'tank') {
          doExplosion(hit.x, hit.y, { source: owner, directTank: hit.tank, shell: shellId, power: shotPower });
        } else {
          if (hit.block.type === '#') {
            addFloatText('叮！', hit.x, hit.y - 22, '#FFE9A0', 22);
            Sfx.anchorHit();
          }
          doExplosion(hit.x, hit.y, { source: owner, shell: shellId, power: shotPower });
        }
        return;
      }
    }
  }

  // ============================================================
  // 9. 电脑对手
  // ============================================================
  function collapseOutcome(removedSet, tk) {
    const alive = blocks.filter((b) => !removedSet.has(b) && b.state !== 'falling');
    const reach = anchoredSetOf(alive);
    // 补上压在已支撑块上、自身也会停稳的支撑件
    let changed = true;
    while (changed) {
      changed = false;
      for (const b of alive) {
        if (reach.has(b)) continue;
        for (const s of reach) {
          if (Math.abs(s.y - (b.y + b.h)) < 1.5 && overlapX(s, b) >= 8) { reach.add(b); changed = true; break; }
        }
      }
    }
    let supported = false;
    for (const b of reach) {
      if (Math.abs(b.y - tk.y) < 3 && overlapTankBlock(tk, b) >= 12) { supported = true; break; }
    }
    if (supported) return { unsupported: false, water: false, fallH: 0 };
    let landTop = Infinity;
    for (const b of reach) {
      const top = b.y;
      if (top > tk.y - 2 && top < WATER_Y && overlapTankBlock(tk, b) >= 12) {
        if (top < landTop) landTop = top;
      }
    }
    if (landTop === Infinity) return { unsupported: true, water: true, fallH: WATER_Y - tk.y };
    return { unsupported: true, water: false, fallH: Math.max(0, landTop - tk.y) };
  }

  function evaluateBlast(ex, ey, aiTank, target, shellId, power) {
    const removed = new Set();
    let score = 0;
    const first = SHELLS[shellId] || SHELLS.std;
    const p0 = clamp(power === undefined ? 1 : power, 0.08, 1);
    let queue = [{ x: ex, y: ey, sd: first, power: p0, shape: makeBlastShape(ex, ey, p0, first) }];
    let depth = 0;
    while (queue.length && depth < 4) {
      const next = [];
      for (const blast of queue) {
        const sd = blast.sd;
        const isT = sd.id === 'tnt';
        const bp = isT ? 1 : blast.power;
        const eScale = isT ? 1 : (0.82 + 0.36 * bp);
        const tR = sd.tankR * eScale;
        const tMax = sd.tankMax * (isT ? 1 : (0.88 + 0.24 * bp));
        const tMin = sd.tankMin;
        for (const tk of [target, aiTank]) {
          const d = Math.hypot(tk.x - blast.x, (tk.y - 24) - blast.y);
          if (d < tR) {
            const dmg = tMin + (tMax - tMin) * (1 - d / tR);
            score += (tk === target ? dmg * 12 : -dmg * 17);
          }
        }
        for (const blk of blocks) {
          if (isFixedType(blk.type) || removed.has(blk) || blk.state === 'falling') continue;
          if (shapeRatio(blast.shape, blk.cx, blk.cy) > blockToughness(blk.type)) continue;
          removed.add(blk);
          score += 12 + Math.min(10, (blk.w * blk.h) / 900);
          if (isExplosiveType(blk.type) && depth < 3) {
            const sp = { x: blk.cx, y: blk.cy };
            next.push({ x: sp.x, y: sp.y, sd: TNT_SHELL, power: 1, shape: makeBlastShape(sp.x, sp.y, 1, TNT_SHELL) });
          }
        }
      }
      queue = next; depth++;
    }
    if (removed.size) {
      score += removed.size * 6;
      const ct = collapseOutcome(removed, target);
      if (ct.water) score += 5200;
      else if (ct.unsupported) {
        const fd = clamp((ct.fallH - 80) * 0.3, 0, 40);
        score += 900 + fd * 22 + ct.fallH * 1.2;
      }
      const ca = collapseOutcome(removed, aiTank);
      if (ca.water) score -= 6500;
      else if (ca.unsupported) {
        const fd = clamp((ca.fallH - 80) * 0.3, 0, 40);
        score -= 2400 + fd * 22 + ca.fallH * 2;
      }
    }
    return score;
  }

  function scoreCandidate(aiTank, target, theta, power, shellId) {
    const sim = simulateShot(aiTank, theta, power, shellId);
    const sd = SHELLS[shellId] || SHELLS.std;
    let score = 0;
    if (sim.kind === 'tank') {
      if (sim.tank === target) score += 1400 + sd.directBonus * 12;
      else if (sim.tank === aiTank) score -= 3200;
      score += evaluateBlast(sim.x, sim.y, aiTank, target, shellId, power);
    } else if (sim.kind === 'block') {
      score += evaluateBlast(sim.x, sim.y, aiTank, target, shellId, power);
      if (sim.block.type === '#') score -= 25;
    } else if (sim.kind === 'water') {
      score += 0;
    } else {
      score -= 40;
    }
    return score;
  }

  function scanShots(aiTank, target, shellId, aStep, pStep, jitter) {
    const results = [];
    for (let aDeg = 8; aDeg <= 84; aDeg += aStep) {
      const theta = aDeg * DEG;
      for (let p = 0.22; p <= 1.0001; p += pStep) {
        const sc = scoreCandidate(aiTank, target, theta, p, shellId);
        results.push({ theta, power: p, score: sc + (jitter ? (_rng() * 2 - 1) * jitter : 0), shell: shellId });
      }
    }
    results.sort((a, b) => b.score - a.score);
    return results;
  }

  function aiMoveOptions(tk, list) {
    const offs = list || [0, -200, -160, -120, -80, -40, 40, 80, 120, 160, 200];
    const opts = [];
    for (const off of offs) {
      if (off === 0 || aiCanWalkTo(tk, tk.x + off)) opts.push(off);
    }
    return opts;
  }

  function chooseAIShot(aiTank, target, diff) {
    const cfgs = {
      easy:   { aStep: 6,   pStep: 0.07,  jitter: 760, aimNoise: 3.6,  powNoise: 0.07,  randPick: 0.3,  topK: 4, blunder: 0.22, moveChance: 0.4,  specialChance: 0.22 },
      normal: { aStep: 4,   pStep: 0.04,  jitter: 130, aimNoise: 2.0,  powNoise: 0.035, randPick: 0.22, topK: 3, blunder: 0,    moveChance: 0.85, specialChance: 0.55 },
      hard:   { aStep: 2.5, pStep: 0.025, jitter: 30,  aimNoise: 0.55, powNoise: 0.012, randPick: 0.04, topK: 2, blunder: 0,    moveChance: 1,    specialChance: 1 }
    };
    const cfg = cfgs[diff] || cfgs.normal;
    const availShells = SHELL_ORDER.filter((id) => canUseShell(aiTank, id));
    const specials = availShells.filter((id) => id !== 'std');
    let move = 0, shell = 'std';

    // ---- 1) 选站位 & 炮弹 ----
    if (diff === 'easy') {
      const opts = aiMoveOptions(aiTank);
      if (_rng() < cfg.moveChance && opts.length > 1) {
        move = opts[1 + Math.floor(_rng() * (opts.length - 1))];
      }
      if (specials.length && _rng() < cfg.specialChance) {
        shell = specials[Math.floor(_rng() * specials.length)];
      }
    } else if (diff === 'normal') {
      const opts = aiMoveOptions(aiTank, [0, -100, 100, -200, 200]);
      if (_rng() < cfg.moveChance && opts.length > 1) {
        let bestScore = -Infinity;
        for (const off of opts) {
          const vt = Object.assign({}, aiTank, { x: aiTank.x + off });
          const res = scanShots(vt, target, 'std', 8, 0.09, 0);
          if (res.length && res[0].score > bestScore) { bestScore = res[0].score; move = off; }
        }
      }
      if (specials.length && _rng() < cfg.specialChance) {
        const vt = Object.assign({}, aiTank, { x: aiTank.x + move });
        let best = scanShots(vt, target, 'std', 7, 0.08, 0)[0];
        for (const id of specials) {
          const r = scanShots(vt, target, id, 7, 0.08, 0)[0];
          if (r && (!best || r.score > best.score + 60)) { best = r; shell = id; }
        }
      }
    } else {
      // 困难：逐个站位粗扫（标准弹），选最优站位
      const opts = aiMoveOptions(aiTank);
      if (opts.length > 1) {
        let bestScore = -Infinity;
        for (const off of opts) {
          const vt = Object.assign({}, aiTank, { x: aiTank.x + off });
          const res = scanShots(vt, target, 'std', 10, 0.1, 0);
          if (res.length && res[0].score > bestScore + 1) { bestScore = res[0].score; move = off; }
        }
      }
      // 在选定站位粗扫对比各炮弹，挑最合适的
      const vt = Object.assign({}, aiTank, { x: aiTank.x + move });
      let bestScore = -Infinity;
      for (const id of availShells) {
        const stepA = id === 'std' ? 6 : 5, stepP = id === 'std' ? 0.06 : 0.05;
        const r = scanShots(vt, target, id, stepA, stepP, 0)[0];
        const bias = id === 'std' ? 0 : -70; // 特殊弹有限，稍微提高使用门槛
        if (r && r.score + bias > bestScore) { bestScore = r.score + bias; shell = id; }
      }
    }

    // ---- 2) 在选定站位 + 炮弹上精扫 ----
    const vt = Object.assign({}, aiTank, { x: aiTank.x + move });
    const results = scanShots(vt, target, shell, cfg.aStep, cfg.pStep, cfg.jitter);
    if (!results.length) return { theta: 45 * DEG, power: 0.6, move: 0, shell: 'std' };
    let pick = results[0];
    if (cfg.blunder > 0 && _rng() < cfg.blunder) {
      // 简单电脑偶尔“手滑”：从表现平平的候选里挑一发
      const safe = results.filter((r) => r.score > -300);
      if (safe.length > 3) {
        const idx = Math.min(safe.length - 1, Math.floor(rand(0.3 * safe.length, 0.75 * safe.length)));
        pick = safe[idx];
      }
    } else if (cfg.randPick > 0 && _rng() < cfg.randPick && results.length > 1) {
      const k = Math.min(cfg.topK, results.length);
      pick = results[1 + Math.floor(_rng() * (k - 1))];
    }
    const theta = clamp(pick.theta + (_rng() * 2 - 1) * cfg.aimNoise * DEG, AIM_MIN, AIM_MAX);
    const power = clamp(pick.power + (_rng() * 2 - 1) * cfg.powNoise, 0.1, 1);
    return { theta, power, move, shell };
  }

  function updateAI(dt) {
    if (!ai || !ai.active) return;
    const tk = tanks[current];
    ai.t += dt;
    if (ai.phase === 'think') {
      if (ai.t >= 0.38) {
        ai.t = 0;
        if (Math.abs(ai.toX - tk.x) > 0.5) ai.phase = 'move';
        else { ai.phase = 'aim'; ai.fromTheta = tk.theta; ai.power = 0; }
      }
    } else if (ai.phase === 'move') {
      const dist = ai.toX - tk.x;
      const step = MOVE_SPEED * 1.2 * dt;
      if (Math.abs(dist) <= step || Math.abs(dist) < 0.5) {
        const ny = standPoseAt(tk, ai.toX, tk.y);
        if (ny !== null) { tk.x = ai.toX; tk.y = ny; }
        tk.moving = 0; tk.walkT = 0;
        ai.phase = 'aim'; ai.t = 0; ai.fromTheta = tk.theta; ai.power = 0;
      } else {
        const d = Math.sign(dist);
        const nx = tk.x + d * step;
        const ny = standPoseAt(tk, nx, tk.y);
        if (ny === null) {
          // 路线在移动中被炸断：就地停下，不再直穿障碍
          ai.toX = tk.x;
        } else {
          tk.x = nx; tk.y = ny;
          tk.moving = d; tk.walkT += step * 0.09;
          if (_vrng() < 0.4) spawnDust(tk.x - d * 20, tk.y, 1, '#EFE3CF');
        }
      }
    } else if (ai.phase === 'aim') {
      const D = 0.72;
      const k = clamp(ai.t / D, 0, 1);
      const e = easeInOutCubic(k);
      tk.theta = ai.fromTheta + (ai.plan.theta - ai.fromTheta) * e + Math.sin(ai.t * 22) * 0.004 * (1 - k);
      ai.power = ai.plan.power * easeOutCubic(k);
      if (k >= 1) { tk.theta = ai.plan.theta; ai.power = ai.plan.power; ai.phase = 'hold'; ai.t = 0; }
    } else if (ai.phase === 'hold') {
      if (ai.t >= 0.2) {
        ai.active = false;
        fireShot(tk, ai.plan.power);
      }
    }
  }

  // ============================================================
  // 10. 回合结算
  // ============================================================
  function teamAlive(team) {
    if (team === 0) return lives[0] > 0;
    for (let i = 1; i < tankCount(); i++) if (lives[i] > 0) return true;
    return false;
  }
  function matchDone() {
    return mode === 'duo' ? (!teamAlive(0) || !teamAlive(1)) : (!teamAlive(0) || !teamAlive(1));
  }

  function resolveTurn() {
    // 只处理本回合新死亡的坦克（还没有被结算过的）
    const dead = tanks.filter((t) => !t.alive && !t.lifeSettled);
    previewDots = []; previewShape = null;
    for (const tk of dead) tk.lifeSettled = true;
    if (dead.length) {
      for (const tk of dead) lives[tk.i] = Math.max(0, lives[tk.i] - 1);
      Sfx.lifeLost();
    }
    charging = false; chargePower = 0; pointerId = null; ai = null;

    // 本轮剩下的行动者必须是存活坦克；已击毁的单位直接跳过（下次作为援军再入场）
    let nextPos = -1;
    for (let p = turnPos + 1; p < turnQueue.length; p++) {
      const t = tanks[turnQueue[p]];
      if (t && t.alive && t.state !== 'dead') { nextPos = p; break; }
    }
    const moreActors = nextPos >= 0;
    if (dead.length && !moreActors) {
      // 本轮结束且有人阵亡：展示战报后进入下一轮
      state = 'roundEnd'; stateTimer = 1.9; settleTime = 0;
      updateHUD();
      if (dead.length >= 2) {
        showBanner('多方混战！', '共 ' + dead.length + ' 台坦克被淘汰', '#FFD23F');
      } else {
        const d = dead[0];
        const cause = d.deathCause === 'fall' ? '落水' : '被击毁';
        showBanner(TEAM[d.i].name + cause + '！', '损失一条命', TEAM[d.i].light);
      }
    } else if (moreActors) {
      turnPos = nextPos;
      state = 'switching'; stateTimer = 0.3;
      updateHUD();
    } else {
      state = 'roundEnd'; stateTimer = 1.0; settleTime = 0;
      updateHUD();
    }
  }

  function endMatch() {
    showResult(winnerTeam());
  }
  function winnerTeam() {
    const p = teamAlive(0), e = teamAlive(1);
    if (p && !e) return 0;
    if (!p && e) return 1;
    if (!p && !e) return -1;
    // 双方都存活（理论上不会走到这）：按剩余命数
    const pn = lives[0], en = lives.slice(1, tankCount()).reduce((a, b) => a + b, 0);
    return pn > en ? 0 : (en > pn ? 1 : -1);
  }

  // ============================================================
  // 11. 粒子 & 特效
  // ============================================================
  function addParticle(p) {
    if (particles.length > 700) particles.shift();
    p.maxLife = p.life;
    particles.push(p);
  }
  function addFloatText(text, x, y, color, size) {
    if (floatTexts.length > 24) floatTexts.shift();
    floatTexts.push({ text, x, y, vx: vrand(-7, 7), vy: -42, life: 1.05, maxLife: 1.05, color: color || '#fff', size: size || 22 });
  }

  function spawnMuzzle(x, y, dx, dy) {
    addParticle({ type: 'flash', x: x + dx * 10, y: y + dy * 10, vx: 0, vy: 0, g: 0, life: 0.12, size: 32, color: '#FFE066' });
    for (let i = 0; i < 7; i++) {
      const a = Math.atan2(dy, dx) + vrand(-0.5, 0.5), sp = vrand(80, 240);
      addParticle({ type: 'fire', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 60, life: vrand(0.15, 0.28), size: vrand(4, 8), color: i % 2 ? '#FFD23F' : '#FF8A3C' });
    }
    for (let i = 0; i < 5; i++) {
      addParticle({ type: 'smoke', x: x + vrand(-4, 4), y: y + vrand(-4, 4), vx: dx * vrand(30, 80) + vrand(-20, 20), vy: dy * vrand(30, 80) - vrand(10, 30), g: -20, life: vrand(0.4, 0.7), size: vrand(6, 10), grow: 26, color: '#F4EFE6' });
    }
  }

  function spawnBlastWave(shape, sd) {
    const col = sd.id === 'drill' ? '#9BEBFF' : (sd.id === 'he' ? '#FFA24A' : (sd.id === 'tnt' ? '#FFB199' : '#FFE066'));
    addParticle({ type: 'blastWave', x: shape.x, y: shape.y, vx: 0, vy: 0, g: 0, life: 0.48, age: 0, size: 0, color: col, shape });
  }

  function spawnTrail(x, y, shellId) {
    if (shellId === 'napalm') {
      addParticle({ type: 'fire', x, y, vx: vrand(-24, 24), vy: vrand(-24, 24), g: -10, life: 0.22, size: vrand(4, 7), color: _vrng() < 0.5 ? '#FF5E2B' : '#FFD23F' });
      if (_vrng() < 0.4) addParticle({ type: 'smoke', x, y, vx: vrand(-10, 10), vy: vrand(-20, 0), g: -14, life: 0.3, size: 4, grow: 16, color: '#6B5A52' });
    } else if (shellId === 'cluster') {
      addParticle({ type: 'fire', x, y, vx: vrand(-18, 18), vy: vrand(-18, 18), g: 0, life: 0.16, size: vrand(3, 5.5), color: '#FF8AD8' });
      if (_vrng() < 0.5) addParticle({ type: 'smoke', x, y, vx: vrand(-8, 8), vy: vrand(-8, 4), g: -8, life: 0.24, size: 3.5, grow: 12, color: '#FFD6F0' });
    } else if (shellId === 'drill') {
      addParticle({ type: 'fire', x, y, vx: vrand(-20, 20), vy: vrand(-20, 20), g: 0, life: 0.18, size: vrand(3, 5.5), color: '#8CEBFF' });
      if (_vrng() < 0.5) addParticle({ type: 'smoke', x, y, vx: vrand(-8, 8), vy: vrand(-10, 2), g: -10, life: 0.26, size: 3, grow: 14, color: '#D8F6FF' });
    } else if (shellId === 'he') {
      addParticle({ type: 'smoke', x: x + vrand(-3, 3), y: y + vrand(-3, 3), vx: vrand(-12, 12), vy: vrand(-14, 2), g: -10, life: vrand(0.32, 0.5), size: vrand(5, 7.5), grow: 24, color: '#E6DED2' });
      addParticle({ type: 'fire', x, y, vx: vrand(-18, 18), vy: vrand(-18, 18), g: 0, life: 0.18, size: vrand(3, 5), color: '#FF8A3C' });
    } else {
      addParticle({ type: 'smoke', x: x + vrand(-2, 2), y: y + vrand(-2, 2), vx: vrand(-10, 10), vy: vrand(-12, 2), g: -10, life: vrand(0.28, 0.45), size: vrand(4, 6), grow: 20, color: '#EDE8DF' });
      if (_vrng() < 0.55) {
        addParticle({ type: 'fire', x, y, vx: vrand(-15, 15), vy: vrand(-15, 15), g: 0, life: 0.16, size: vrand(2.5, 4.5), color: '#FFB347' });
      }
    }
  }

  function spawnExplosion(x, y, big, style) {
    const s = big ? 1.38 : 1;
    const isDrill = style === 'drill';
    const isCluster = style === 'cluster';
    const isNapalm = style === 'napalm';
    const fireCols = isDrill ? ['#E6FBFF', '#8CEBFF', '#3CB8EC']
      : isCluster ? ['#FFE0F4', '#FF8AD8', '#E45CBB']
      : isNapalm ? ['#FFF1A8', '#FF7A2F', '#FF3B18']
      : ['#FFF1A8', '#FFB13B', '#FF7A2F'];
    const ringA = isDrill ? '#E6FBFF' : (isCluster ? '#FFE0F4' : '#FFF3C4');
    const ringB = isDrill ? '#7FE0FF' : (isCluster ? '#FF8AD8' : '#FFB45C');
    const flashCol = isDrill ? '#BFF4FF' : (isCluster ? '#FFB0E6' : '#FFD66B');
    addParticle({ type: 'flash', x, y, vx: 0, vy: 0, g: 0, life: 0.18, size: 72 * s, color: flashCol });
    addParticle({ type: 'ring', x, y, vx: 0, vy: 0, g: 0, life: 0.38, size: 14, grow: 220 * s, color: ringA });
    addParticle({ type: 'ring', x, y, vx: 0, vy: 0, g: 0, life: 0.5, size: 8, grow: 150 * s, color: ringB });
    for (let i = 0; i < (big ? 20 : 12); i++) {
      const a = vrand(0, TAU), sp = vrand(40, 260) * s;
      addParticle({ type: 'fire', x: x + vrand(-6, 6), y: y + vrand(-6, 6), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - vrand(20, 80), g: 160, life: vrand(0.28, 0.55), size: vrand(7, 15) * s, color: fireCols[i % 3], drag: 2.2 });
    }
    for (let i = 0; i < (big ? 15 : 9); i++) {
      const a = vrand(0, TAU), sp = vrand(20, 110) * s;
      addParticle({ type: 'smoke', x: x + vrand(-10, 10), y: y + vrand(-10, 10), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - vrand(20, 60), g: -25, life: vrand(0.6, 1.15), size: vrand(10, 18) * s, grow: 22, color: isDrill ? (i % 2 ? '#DDF7FF' : '#B9E6F5') : (i % 2 ? '#E9E4DB' : '#C9C3B8'), drag: 1.2 });
    }
    for (let i = 0; i < (big ? 20 : 11); i++) {
      const a = vrand(0, TAU), sp = vrand(180, 520) * s;
      addParticle({ type: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60, g: 520, life: vrand(0.22, 0.5), size: 2.2, color: i % 2 ? (isDrill ? '#DFFBFF' : '#FFE066') : (isDrill ? '#6FE3FF' : '#FF9F43'), drag: 0.8 });
    }
  }

  function spawnDebris(blk, count) {
    const def = PIECE_DEF[blk.type];
    const palette = (def && def.debris) || ['#9BA9BD', '#75859B', '#C9D5E4'];
    const spread = Math.min(26, Math.max(10, blk.w * 0.32));
    for (let i = 0; i < count; i++) {
      const a = vrand(-Math.PI, 0), sp = vrand(80, 320);
      addParticle({
        type: 'debris', x: blk.cx + vrand(-spread, spread), y: blk.cy + vrand(-spread, spread) * 0.6,
        vx: Math.cos(a) * sp + vrand(-40, 40), vy: Math.sin(a) * sp - vrand(40, 140), g: 950,
        life: vrand(0.75, 1.25), size: vrand(5, 11), color: palette[i % palette.length],
        rot: vrand(0, TAU), vr: vrand(-9, 9), drag: 0.4
      });
    }
    spawnDust(blk.cx, blk.cy, 3, '#EFE3CF');
  }

  function spawnDust(x, y, n, color) {
    for (let i = 0; i < n; i++) {
      addParticle({ type: 'smoke', x: x + vrand(-14, 14), y: y + vrand(-6, 6), vx: vrand(-40, 40), vy: vrand(-35, -8), g: -12, life: vrand(0.4, 0.75), size: vrand(6, 11), grow: 22, color: color || '#EFE3CF', drag: 1.5 });
    }
  }

  function spawnHitSparks(x, y, dmg) {
    addParticle({ type: 'flash', x, y, vx: 0, vy: 0, g: 0, life: 0.12, size: 34, color: '#FFF1A8' });
    const n = dmg >= 25 ? 10 : 6;
    for (let i = 0; i < n; i++) {
      const a = vrand(0, TAU), sp = vrand(120, 360);
      addParticle({ type: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 420, life: vrand(0.2, 0.42), size: 2, color: i % 2 ? '#FFE066' : '#FFB199', drag: 0.9 });
    }
  }

  function spawnTankExplosion(tk) {
    const T = TEAM[tk.i];
    const x = tk.x, y = tk.y - 24;
    addParticle({ type: 'flash', x, y, vx: 0, vy: 0, g: 0, life: 0.22, size: 110, color: '#FFE066' });
    addParticle({ type: 'ring', x, y, vx: 0, vy: 0, g: 0, life: 0.5, size: 20, grow: 330, color: '#FFF3C4' });
    addParticle({ type: 'ring', x, y, vx: 0, vy: 0, g: 0, life: 0.62, size: 10, grow: 220, color: '#FF9F43' });
    for (let i = 0; i < 26; i++) {
      const a = vrand(0, TAU), sp = vrand(60, 420);
      addParticle({ type: 'fire', x: x + vrand(-14, 14), y: y + vrand(-10, 10), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - vrand(30, 120), g: 140, life: vrand(0.35, 0.75), size: vrand(9, 20), color: i % 3 === 0 ? '#FFF1A8' : (i % 3 === 1 ? '#FFB13B' : '#FF6B2F'), drag: 2 });
    }
    for (let i = 0; i < 22; i++) {
      const a = vrand(0, TAU), sp = vrand(30, 150);
      addParticle({ type: 'smoke', x: x + vrand(-16, 16), y: y + vrand(-12, 12), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - vrand(30, 90), g: -30, life: vrand(0.8, 1.5), size: vrand(12, 24), grow: 28, color: i % 2 ? '#E9E4DB' : '#BDB7AC', drag: 1.1 });
    }
    for (let i = 0; i < 18; i++) {
      const a = vrand(0, TAU), sp = vrand(220, 600);
      addParticle({ type: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 80, g: 540, life: vrand(0.25, 0.55), size: 2.4, color: i % 2 ? '#FFE066' : '#FF9F43', drag: 0.8 });
    }
    for (let i = 0; i < 16; i++) {
      const a = vrand(-Math.PI, 0), sp = vrand(160, 480);
      addParticle({
        type: 'debris', x: x + vrand(-18, 18), y: y + vrand(-10, 10),
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - vrand(60, 180), g: 1000,
        life: vrand(0.9, 1.6), size: vrand(6, 13), color: T.debris[i % T.debris.length],
        rot: vrand(0, TAU), vr: vrand(-11, 11), drag: 0.35
      });
    }
  }

  function spawnSplash(x, y, strength) {
    const s = strength || 1;
    addParticle({ type: 'ripple', x, y: y + 2, vx: 0, vy: 0, g: 0, life: 0.55, size: 12, grow: 130 * s, color: '#E3FAFF' });
    addParticle({ type: 'ripple', x, y: y + 2, vx: 0, vy: 0, g: 0, life: 0.8, size: 6, grow: 90 * s, color: '#BFF2FF' });
    const n = Math.round(12 * s);
    for (let i = 0; i < n; i++) {
      addParticle({
        type: 'drop', x: x + vrand(-16, 16) * s, y: y - 2,
        vx: vrand(-150, 150) * s, vy: vrand(-360, -130) * s, g: 900,
        life: vrand(0.5, 0.95), size: vrand(2.6, 6) * Math.min(1.4, s), color: i % 2 ? '#CFF6FF' : '#7FD8F5'
      });
    }
    for (let i = 0; i < 5; i++) {
      addParticle({ type: 'smoke', x: x + vrand(-18, 18), y: y - vrand(0, 10), vx: vrand(-50, 50), vy: vrand(-80, -20), g: -10, life: vrand(0.35, 0.6), size: vrand(5, 9), grow: 24, color: '#E8FBFF', drag: 1.4 });
    }
  }

  function spawnDamageSmoke(tk) {
    addParticle({
      type: 'smoke', x: tk.x + vrand(-10, 10), y: tk.y - 50 + vrand(-6, 4),
      vx: vrand(-12, 12), vy: vrand(-52, -26), g: -14, life: vrand(0.6, 0.95),
      size: vrand(4, 7), grow: 18, color: tk.hp < 25 ? '#5C6470' : '#8A9099'
    });
  }

  function spawnConfetti() {
    const colors = ['#FFD23F', '#3FA9F5', '#FF6B4A', '#63E28E', '#FF8AD8', '#FFFFFF'];
    for (let i = 0; i < 90; i++) {
      addParticle({
        type: 'confetti', x: vrand(0, W), y: vrand(-180, -10),
        vx: vrand(-70, 70), vy: vrand(70, 200), g: 140,
        life: vrand(2.6, 4.2), size: vrand(7, 13), color: colors[i % colors.length],
        rot: vrand(0, TAU), vr: vrand(-8, 8), drag: 0.5
      });
    }
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vy += (p.g || 0) * dt;
      if (p.age !== undefined) p.age += dt;
      if (p.drag) { p.vx *= Math.max(0, 1 - p.drag * dt); p.vy *= Math.max(0, 1 - p.drag * dt); }
      if (p.grow) p.size += p.grow * dt;
      if (p.rot !== undefined) p.rot += (p.vr || 0) * dt;
      if ((p.type === 'drop' || p.type === 'confetti') && p.y > H + 30) particles.splice(i, 1);
    }
    for (let i = floatTexts.length - 1; i >= 0; i--) {
      const t = floatTexts[i];
      t.life -= dt;
      if (t.life <= 0) { floatTexts.splice(i, 1); continue; }
      t.x += t.vx * dt; t.y += t.vy * dt;
      t.vy *= Math.max(0, 1 - 1.6 * dt);
    }
  }

  // ============================================================
  // 12. HUD / 界面
  // ============================================================
  function heartSVG(filled, color) {
    return '<svg class="heart' + (filled ? '' : ' lost') + '" viewBox="0 0 24 24"><path d="M12 20.4l-1.45-1.32C5.4 14.3 2 11.2 2 7.5 2 4.42 4.42 2 7.5 2c1.74 0 3.41.81 4.5 2.09C13.09 2.81 14.76 2 16.5 2 19.58 2 22 4.42 22 7.5c0 3.7-3.4 6.8-8.55 11.58L12 20.4z" fill="' + color + '" stroke="rgba(15,40,70,.55)" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  }

  function avatarSVG(i) {
    const T = TEAM[i];
    const flip = i > 0 ? ' transform="translate(64 0) scale(-1 1)"' : '';
    return '<svg viewBox="0 0 64 52"><g' + flip + '>' +
      '<rect x="5" y="35" width="54" height="13" rx="6.5" fill="#2E3D55"/>' +
      '<circle cx="16" cy="42" r="3.8" fill="#7386A3"/><circle cx="32" cy="42" r="3.8" fill="#7386A3"/><circle cx="48" cy="42" r="3.8" fill="#7386A3"/>' +
      '<rect x="8" y="17" width="48" height="23" rx="9" fill="' + T.main + '" stroke="#1B2D47" stroke-width="3"/>' +
      '<rect x="13" y="20" width="34" height="5" rx="2.5" fill="rgba(255,255,255,.35)"/>' +
      '<rect x="26" y="9" width="34" height="9" rx="4.5" fill="#3B4B63" stroke="#1B2D47" stroke-width="2.6"/>' +
      '<circle cx="28" cy="19" r="10" fill="' + T.light + '" stroke="#1B2D47" stroke-width="3"/>' +
      '<circle cx="41" cy="28" r="5.6" fill="#fff" stroke="#1B2D47" stroke-width="2"/><circle cx="43" cy="28" r="2.4" fill="#1B2D47"/>' +
      '<circle cx="23" cy="28" r="5.6" fill="#fff" stroke="#1B2D47" stroke-width="2"/><circle cx="25" cy="28" r="2.4" fill="#1B2D47"/>' +
      '</g></svg>';
  }

  const ICON_SOUND_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.4h3.4L12 5.4v13.2l-4.6-4H4z" fill="currentColor" stroke="none"/><path d="M15.4 9.2a4 4 0 0 1 0 5.6"/><path d="M18 6.6a7.6 7.6 0 0 1 0 10.8"/></svg>';
  const ICON_SOUND_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.4h3.4L12 5.4v13.2l-4.6-4H4z" fill="currentColor" stroke="none"/><path d="M15.6 9.4l5 5.2"/><path d="M20.6 9.4l-5 5.2"/></svg>';
  const ICON_PAUSE = '<svg viewBox="0 0 24 24"><rect x="6" y="5" width="4.4" height="14" rx="1.8" fill="currentColor"/><rect x="13.6" y="5" width="4.4" height="14" rx="1.8" fill="currentColor"/></svg>';

  function updateSoundBtn() {
    if (!soundBtn) return;
    soundBtn.innerHTML = Sfx.muted ? ICON_SOUND_OFF : ICON_SOUND_ON;
    soundBtn.title = Sfx.muted ? '开启声音' : '关闭声音';
    soundBtn.setAttribute('aria-label', Sfx.muted ? '开启声音' : '关闭声音');
  }

  let hudCardKey = '';
  function buildHudCards() {
    const host = $('cardHost');
    if (!host) return;
    const n = tankCount();
    let html = '<div class="player-card p0" id="card0">' +
      '<div class="avatar" id="avatar0"></div><div class="pinfo">' +
      '<div class="prow"><span class="pname" id="name0">蓝方</span>' +
      '<span class="ptag" id="role0">你</span><span class="turnbadge">行动中</span></div>' +
      '<div class="hearts" id="hearts0"></div>' +
      '<div class="hpbar" id="hpbar0"><div class="hpfill" id="hpfill0"></div>' +
      '<span class="hptext" id="hptext0">0 / 0</span></div></div></div>' +
      '<div id="foeCards">';
    for (let i = 1; i < n; i++) {
      html += '<div class="player-card p1" id="card' + i + '"><div class="pinfo">' +
        '<div class="prow"><span class="turnbadge">行动中</span>' +
        '<span class="ptag" id="role' + i + '"></span>' +
        '<span class="pname" id="name' + i + '"></span></div>' +
        '<div class="hearts" id="hearts' + i + '"></div>' +
        '<div class="hpbar" id="hpbar' + i + '"><div class="hpfill" id="hpfill' + i + '"></div>' +
        '<span class="hptext" id="hptext' + i + '"></span></div></div>' +
        '<div class="avatar" id="avatar' + i + '"></div></div>';
    }
    html += '</div>';
    host.innerHTML = html;
    for (let i = 0; i < n; i++) {
      const av = $('avatar' + i);
      if (av) av.innerHTML = avatarSVG(i);
      const card = $('card' + i);
      if (card) card.style.setProperty('--team', TEAM[i].color);
    }
    hudCardKey = mode + '|' + opponentCount + '|' + difficulty + '|' + duoAI;
  }

  function updateHUD() {
    const n = tankCount();
    const key = mode + '|' + opponentCount + '|' + difficulty + '|' + duoAI;
    if (key !== hudCardKey || !$('card0')) buildHudCards();
    for (let i = 0; i < n; i++) {
      const tk = tanks[i];
      const T = TEAM[i];
      const card = $('card' + i);
      if (!card) continue;
      $('name' + i).textContent = T.name;
      $('role' + i).textContent = roleLabel(i);
      const livesN = Math.max(0, lives[i] || 0);
      const maxLives = maxLivesFor(i);
      $('hearts' + i).innerHTML = Array.from({ length: maxLives }, (_, k) => heartSVG(k < livesN, T.color)).join('');
      const hpMax = tk ? (tk.hpMax || MAX_HP) : MAX_HP;
      const hp = tk ? Math.max(0, Math.round(tk.hp)) : 0;
      $('hpfill' + i).style.width = (hp / hpMax * 100) + '%';
      $('hptext' + i).textContent = hp + ' / ' + hpMax;
      $('hpbar' + i).classList.toggle('low', hp > 0 && hp <= hpMax * 0.22);
      $('hpbar' + i).classList.toggle('dead', hp <= 0);
      const active = (state === 'aiming' || state === 'flying' || state === 'settling') && current === i;
      card.classList.toggle('active', active);
    }
    $('roundChip').textContent = '第 ' + round + ' 回合';
    let text = '', color = (TEAM[current] || TEAM[0]).color;
    if (state === 'aiming') {
      if (isAITurn()) text = TEAM[current].name + '思考中…';
      else text = TEAM[current].name + '行动';
    } else if (state === 'flying') text = '炮弹飞行中…';
    else if (state === 'settling') text = '塌方结算中…';
    else if (state === 'intro') { text = '准备开战…'; color = '#FFE066'; }
    else if (state === 'switching') { text = '回合切换…'; color = '#FFD23F'; }
    else if (state === 'roundEnd') { text = '本回合结束'; color = '#FFD23F'; }
    else if (state === 'matchEnd') { text = '对战结束'; color = '#FFD23F'; }
    else { text = '等待开战'; color = '#FFD23F'; }
    $('turnText').textContent = text;
    $('turnDot').style.setProperty('--dot', color);
    $('turnChip').style.borderColor = state === 'aiming' ? color : 'rgba(255,255,255,.26)';
    updateWindUI();
    updateShellUI();
  }

  function updateWindUI() {
    if (!windChipEl) return;
    const lv = windLevel();
    windChipEl.classList.toggle('calm', lv <= 0);
    windChipEl.classList.toggle('strong', lv >= 4);
    if (windArrowEl) windArrowEl.textContent = lv <= 0 ? '·' : (wind > 0 ? '→' : '←');
    if (windTextEl) windTextEl.textContent = lv <= 0 ? '无风' : ('风 ' + lv + ' 级');
    windChipEl.title = '本回合风向：' + (lv <= 0 ? '无风' : (wind > 0 ? '向右吹 ' : '向左吹 ') + lv + ' 级，炮弹会被风吹偏');
  }

  function updateShellUI() {
    if (!shellBar) return;
    const tk = tanks[current];
    const human = state === 'aiming' && isHumanTurn() && !paused;
    for (const btn of shellBar.querySelectorAll('.shell-btn')) {
      const id = btn.dataset.shell;
      const sd = SHELLS[id];
      if (!sd) continue;
      const ammo = !tk ? 0 : (isFinite(sd.ammo) ? (tk.ammo ? (tk.ammo[id] || 0) : 0) : Infinity);
      btn.classList.toggle('selected', !!tk && tk.shell === id);
      btn.classList.toggle('empty', ammo <= 0);
      btn.classList.toggle('locked', !human);
      btn.style.setProperty('--shell-color', sd.color);
      const ammoEl = btn.querySelector('.shell-ammo');
      if (ammoEl) ammoEl.textContent = isFinite(sd.ammo) ? String(ammo) : '∞';
    }
  }

  function selectShell(id) {
    if (state !== 'aiming' || !isHumanTurn() || paused) return false;
    const tk = tanks[current];
    if (!tk || !canUseShell(tk, id)) {
      Sfx.unlock();
      Sfx.tone(190, 120, 0.09, 'square', 0.05);
      return false;
    }
    if (tk.shell === id) return true;
    tk.shell = id;
    const sd = SHELLS[id];
    Sfx.unlock(); Sfx.click();
    addFloatText(sd.name, clamp(tk.x, 84, W - 84), tk.y - 106, sd.color, 21);
    updateShellUI();
    updatePreview();
    return true;
  }

  function getHintText() {
    if (state === 'aiming') {
      if (netIsActive() && !isHumanTurn()) return '等待对手开炮…';
      if (isAITurn()) return TEAM[current].name + '正在计算弹道…';
      if (charging) return '松开 空格 / 左键 开炮 · 力量条越满，炮弹越快、弹坑越大';
      if (usedTouch) return '按住屏幕蓄力开炮 · 点 ◀ ▶ 移动 · 点炮弹切换';
      return '按住 空格 或鼠标左键蓄力，松开开炮 · A/D 移动 · 1~5 换弹';
    }
    if (state === 'flying') return '炮弹飞行中…';
    if (state === 'settling') return '小心塌方！';
    if (state === 'intro') return '准备开战…';
    if (state === 'switching') return '回合切换…';
    if (state === 'roundEnd') return '本回合结束，结算中…';
    return '';
  }

  function activePower() {
    if (state !== 'aiming') return 0;
    const tk = tanks[current];
    if (!tk) return 0;
    if (isAITurn()) return ai ? ai.power : 0;
    if (charging) return chargePower;
    return tk.keyPower;
  }

  function updateBottomBar() {
    const tk = tanks[current];
    const ang = (state === 'aiming' || state === 'intro') && tk ? Math.round(tk.theta / DEG) : null;
    angleValEl.textContent = ang === null ? '—' : ang + '°';
    const p = activePower();
    const pct = Math.round(clamp(p, 0, 1) * 100);
    powerFillEl.style.width = pct + '%';
    powerValEl.textContent = pct + '%';
    const h = getHintText();
    if (hintTextEl.textContent !== h) hintTextEl.textContent = h;
    stage.classList.toggle('aiming', state === 'aiming' && isHumanTurn() && !paused);
    if (moveLeftBtn && moveRightBtn) {
      const canMove = state === 'aiming' && isHumanTurn() && !paused && tk && tk.alive && tk.state === 'grounded' && tk.moveFuel > 0.5;
      const wb = tk ? walkBounds(tk, canMove ? tk.moveFuel : 0) : { min: 0, max: 0 };
      moveLeftBtn.classList.toggle('disabled', !(canMove && wb.min < tk.x - 0.5));
      moveRightBtn.classList.toggle('disabled', !(canMove && wb.max > tk.x + 0.5));
    }
  }

  function showBanner(main, sub, color) {
    bannerMainEl.textContent = main;
    bannerMainEl.style.color = color || '#fff';
    bannerSubEl.textContent = sub || '';
    bannerSubEl.style.display = sub ? 'inline-block' : 'none';
    bannerEl.classList.remove('show');
    void bannerEl.offsetWidth;
    bannerEl.classList.add('show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => bannerEl.classList.remove('show'), 1280);
  }

  function roleLabel(i) {
    if (_netRole === 'host' || _netRole === 'guest') {
      return i === _netTurnOwner ? '你' : '对手';
    }
    if (mode === 'duo') {
      if (i === 0) return '玩家 1';
      return duoAI ? ('电脑 · ' + DIFF_LABEL[difficulty]) : '玩家 2';
    }
    return i === 0 ? '你' : ('电脑 · ' + DIFF_LABEL[difficulty]);
  }

  function showResult(winner) {
    state = 'matchEnd'; matchWinner = winner;
    paused = false; charging = false; chargePower = 0; pointerId = null; moveBtnDir = 0; keysDown.clear(); stopChargeSound();
    stage.classList.remove('playing');
    pauseOverlay.classList.add('hidden');
    overlayEl.classList.remove('hidden');
    menuScreen.classList.add('hidden');
    resultScreen.classList.remove('hidden');

    const badge = $('resultBadge'), title = $('resultTitle'), sub = $('resultSub');
    if (winner < 0) {
      badge.textContent = '🤝';
      title.textContent = '势均力敌！';
      title.style.setProperty('--title-color', '#FFE066');
      sub.textContent = '双方同归于尽，握手言和';
    } else {
      const T = TEAM[winner];
      const foeWin = winner === 1;
      const vsAI = mode === 'single' || duoAI;
      badge.textContent = (vsAI && foeWin) ? '🤖' : '🏆';
      title.textContent = (foeWin && vsAI) ? '电脑阵营获胜！' : (T.name + '获胜！');
      title.style.setProperty('--title-color', T.light);
      if (mode === 'single') {
        sub.textContent = winner === 0
          ? ('你以 1 敌 ' + opponentCount + '，击败了' + DIFF_LABEL[difficulty] + '电脑，漂亮！')
          : '电脑略胜一筹，再来一局找回场子！';
      } else if (duoAI) {
        sub.textContent = winner === 0
          ? ('你击败了' + DIFF_LABEL[difficulty] + '电脑，漂亮！')
          : '电脑略胜一筹，再来一局找回场子！';
      } else if (netIsActive()) {
        sub.textContent = (winner === _netTurnOwner)
          ? '联机对战获胜，漂亮！'
          : '对手赢下了这一局，再来一局找回场子！';
      } else {
        sub.textContent = '玩家 ' + (winner + 1) + ' 拿下了这场同屏对决！';
      }
    }

    const rows = [
      ['开炮次数', 'shots', ''],
      ['直接命中', 'direct', ' 次'],
      ['拆塌击落', 'collapses', ' 次'],
      ['造成伤害', 'damage', '']
    ];
    const foeTotal = (key) => stats.slice(1, tankCount()).reduce((a, s) => a + (s ? s[key] : 0), 0);
    const foeHead = mode === 'duo' ? ('红方 · ' + roleLabel(1)) : ('电脑阵营 ×' + opponentCount);
    let html = '<table class="score-table"><thead><tr><th>战报</th>' +
      '<th class="' + (winner === 0 ? 'win' : '') + '">蓝方 · ' + roleLabel(0) + '</th>' +
      '<th class="' + (winner === 1 ? 'win' : '') + '">' + foeHead + '</th></tr></thead><tbody>';
    for (const [label, key, unit] of rows) {
      html += '<tr><td class="metric">' + label + '</td>' +
        '<td class="' + (winner === 0 ? 'win' : '') + '"><b>' + stats[0][key] + '</b>' + unit + '</td>' +
        '<td class="' + (winner === 1 ? 'win' : '') + '"><b>' + foeTotal(key) + '</b>' + unit + '</td></tr>';
    }
    html += '</tbody></table>';
    $('scoreboard').innerHTML = html;

    if (winner >= 0) spawnConfetti();
    if (mode === 'single') {
      if (winner === 0) Sfx.win(); else if (winner === 1) Sfx.lose(); else Sfx.lifeLost();
    } else {
      Sfx.win();
    }
  }

  // ============================================================
  // 13. 输入
  // ============================================================
  function stagePoint(e) {
    const r = stage.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H };
  }

  function aimFromPoint(tk, wx, wy) {
    const dx = (wx - tk.x) * tk.facing;
    const dy = -((wy) - (tk.y - 38));
    let theta = Math.atan2(dy, Math.max(0.001, dx));
    return clamp(theta, AIM_MIN, AIM_MAX);
  }

  function cancelCharge() {
    if (charging) { charging = false; chargePower = 0; stopChargeSound(); }
    pointerId = null;
  }

  // 开始蓄力（鼠标按住 / 空格按住共用）
  function beginCharge() {
    inputMode = 'key';
    charging = true;
    chargePower = 0.05;
    Sfx.unlock();
    Sfx.chargeStart();
  }

  function onPointerDown(e) {
    Sfx.unlock();
    if (paused || state !== 'aiming' || !isHumanTurn()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    pointerId = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    usedTouch = e.pointerType !== 'mouse';
    const p = stagePoint(e);
    const tk = tanks[current];
    tk.theta = aimFromPoint(tk, p.x, p.y);
    inputMode = 'mouse';
    charging = true;
    chargePower = 0.05;
    Sfx.chargeStart();
  }

  function onPointerMove(e) {
    if (paused || state !== 'aiming' || !isHumanTurn()) return;
    const tk = tanks[current];
    if (pointerId === e.pointerId && charging) {
      const p = stagePoint(e);
      tk.theta = aimFromPoint(tk, p.x, p.y);
    } else if (pointerId === null && e.pointerType === 'mouse') {
      if (moveBtnDir !== 0) return;
      if (e.target && e.target.closest && e.target.closest('#bottomBar, #cornerBtns')) return;
      const p = stagePoint(e);
      if (p.x < 0 || p.x > W || p.y < 0 || p.y > H) return;
      tk.theta = aimFromPoint(tk, p.x, p.y);
      if (inputMode !== 'mouse') inputMode = 'mouse';
    }
  }

  function onPointerUp(e) {
    if (pointerId !== e.pointerId || !charging) return;
    if (state !== 'aiming' || !isHumanTurn()) { cancelCharge(); return; }
    const tk = tanks[current];
    if (e.type === 'pointerup' || e.type === 'touchend') {
      const p = stagePoint(e);
      tk.theta = aimFromPoint(tk, p.x, p.y);
    }
    const power = Math.max(chargePower, 0.1);
    pointerId = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    if (!netFireLocal(tk, power)) fireShot(tk, power);
  }

  function onPointerCancel(e) {
    if (pointerId === e.pointerId) cancelCharge();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      if (state !== 'menu' && state !== 'matchEnd') {
        e.preventDefault();
        togglePause();
      }
      return;
    }
    if (paused || state !== 'aiming' || !isHumanTurn()) return;
    const tk = tanks[current];
    const fine = e.shiftKey ? 0.25 : 1.2;
    let used = false;
    const k = e.key;
    const kl = k.length === 1 ? k.toLowerCase() : k;
    // 数字键切换炮弹（1~5）
    if (/^[1-5]$/.test(kl)) {
      e.preventDefault();
      selectShell(SHELL_ORDER[Number(kl) - 1]);
      return;
    }
    // A / D 移动坦克（持续按住）
    if (kl === 'a' || kl === 'd') {
      e.preventDefault();
      keysDown.add(kl);
      if (!charging) inputMode = 'key';
      return;
    }
    if (k === 'ArrowUp' || kl === 'w') {
      tk.theta = clamp(tk.theta + fine * DEG, AIM_MIN, AIM_MAX);
      used = true;
    } else if (k === 'ArrowDown' || kl === 's') {
      tk.theta = clamp(tk.theta - fine * DEG, AIM_MIN, AIM_MAX);
      used = true;
    } else if (k === 'ArrowRight') {
      if (!charging) tk.keyPower = clamp(tk.keyPower + 0.05, 0.1, 1);
      used = true;
    } else if (k === 'ArrowLeft') {
      if (!charging) tk.keyPower = clamp(tk.keyPower - 0.05, 0.1, 1);
      used = true;
    } else if (k === ' ' || e.code === 'Space' || k === 'Enter') {
      e.preventDefault();
      if (e.repeat || charging) return;
      beginCharge();
      return;
    }
    if (used) {
      e.preventDefault();
      if (!charging) { inputMode = 'key'; pointerId = null; }
    }
  }

  function onKeyUp(e) {
    const k = e.key;
    if (k.length === 1) keysDown.delete(k.toLowerCase());
    if (k === ' ' || e.code === 'Space' || k === 'Enter') {
      if (charging && pointerId === null) {
        // 空格蓄力：松开即开炮
        if (state === 'aiming' && isHumanTurn() && !paused) {
          const tk = tanks[current];
          const power = Math.max(chargePower, 0.1);
          if (!netFireLocal(tk, power)) fireShot(tk, power);
        } else {
          cancelCharge();
        }
      }
    }
  }

  function togglePause(force) {
    if (state === 'menu' || state === 'matchEnd') return;
    const want = force === undefined ? !paused : !!force;
    if (want === paused) return;
    paused = want;
    if (paused) {
      charging = false; chargePower = 0; pointerId = null; stopChargeSound();
      moveBtnDir = 0; keysDown.clear();
      pauseOverlay.classList.remove('hidden');
      $('pauseSub').textContent = mode === 'single'
        ? ('第 ' + round + ' 回合 · ' + DIFF_LABEL[difficulty] + '难度 · 喘口气再战')
        : ('第 ' + round + ' 回合 · ' + (duoAI ? '人机对战' : '双人对战') + ' · 喘口气再战');
    } else {
      pauseOverlay.classList.add('hidden');
      lastFrame = performance.now();
    }
  }

  // ============================================================
  // 14. 渲染 — 背景
  // ============================================================
  function initSkyDecor() {
    clouds = [];
    for (let i = 0; i < 6; i++) clouds.push({ x: vrand(0, W), y: vrand(50, 290), s: vrand(0.62, 1.25), sp: vrand(5, 13) });
    birds = [];
    for (let i = 0; i < 3; i++) birds.push({ x: vrand(0, W), y: vrand(120, 250), sp: vrand(18, 30), phase: vrand(0, TAU) });
  }

  function updateSkyDecor(dt) {
    const drift = wind * 0.07;
    for (const c of clouds) {
      c.x += (c.sp + drift) * dt;
      if (c.x > W + 130) c.x = -130; else if (c.x < -130) c.x = W + 130;
    }
    for (const b of birds) {
      b.x += (b.sp + drift * 0.6) * dt;
      if (b.x > W + 30) { b.x = -30; b.y = vrand(110, 260); } else if (b.x < -30) { b.x = W + 30; b.y = vrand(110, 260); }
    }
  }

  function drawCloud(c) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.scale(c.s, c.s);
    ctx.fillStyle = 'rgba(255,255,255,.88)';
    ctx.beginPath();
    ctx.arc(-42, 8, 22, 0, TAU);
    ctx.arc(-12, -6, 30, 0, TAU);
    ctx.arc(24, -2, 26, 0, TAU);
    ctx.arc(50, 10, 20, 0, TAU);
    ctx.arc(6, 14, 28, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(190,230,250,.35)';
    ctx.beginPath(); ctx.ellipse(4, 24, 52, 10, 0, 0, TAU); ctx.fill();
    ctx.restore();
  }

  function drawSky() {
    const g = ctx.createLinearGradient(0, 0, 0, WATER_Y);
    g.addColorStop(0, '#58C6F1');
    g.addColorStop(0.45, '#8FDDFA');
    g.addColorStop(0.82, '#D4F3FF');
    g.addColorStop(1, '#F2FCFF');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, WATER_Y + 4);

    // 太阳
    const sx = 1044, sy = 178;
    const sg = ctx.createRadialGradient(sx, sy, 8, sx, sy, 170);
    sg.addColorStop(0, 'rgba(255,247,200,.95)');
    sg.addColorStop(0.25, 'rgba(255,236,150,.55)');
    sg.addColorStop(0.6, 'rgba(255,230,150,.16)');
    sg.addColorStop(1, 'rgba(255,230,150,0)');
    ctx.fillStyle = sg;
    ctx.beginPath(); ctx.arc(sx, sy, 170, 0, TAU); ctx.fill();
    ctx.fillStyle = '#FFF2A8';
    ctx.beginPath(); ctx.arc(sx, sy, 42, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.5)';
    ctx.beginPath(); ctx.arc(sx - 11, sy - 12, 19, 0, TAU); ctx.fill();

    for (const c of clouds) drawCloud(c);

    // 飞鸟
    ctx.strokeStyle = 'rgba(38,86,116,.5)';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    for (const b of birds) {
      const flap = Math.sin(timeNow * 5 + b.phase) * 6;
      const x = b.x, y = b.y;
      ctx.beginPath();
      ctx.moveTo(x - 11, y + flap * 0.4);
      ctx.quadraticCurveTo(x - 5, y - 5 - flap * 0.3, x, y);
      ctx.quadraticCurveTo(x + 5, y - 5 - flap * 0.3, x + 11, y + flap * 0.4);
      ctx.stroke();
    }

    // 风的流线（有风时横穿天空，提示炮弹会被吹偏）
    if (Math.abs(wind) > 8) {
      const wl = Math.abs(wind) / WIND_MAX, dir = Math.sign(wind);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.16 + 0.24 * wl).toFixed(3) + ')';
      ctx.lineWidth = 2.4; ctx.lineCap = 'round';
      const span = W + 260;
      for (let i = 0; i < 7; i++) {
        const sp = 90 + i * 26;
        const raw = timeNow * sp * dir * (0.5 + wl) + i * 211;
        const x = ((raw % span) + span) % span - 130;
        const y = 62 + ((i * 53) % 310);
        const len = 34 + wl * 48;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + dir * len * 0.5, y - 5, x + dir * len, y);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawHills() {
    const theme = layout ? layout.theme : 'stone';
    const far = theme === 'meadow' ? '#B4EFA0' : (theme === 'wood' ? '#B9EBC4' : '#B9E7DE');
    const near = theme === 'meadow' ? '#7CD87A' : (theme === 'wood' ? '#86D8A0' : '#8FD5C8');
    ctx.fillStyle = far;
    ctx.beginPath();
    ctx.moveTo(0, WATER_Y + 4);
    for (let x = 0; x <= W; x += 32) {
      const y = 604 - 26 * Math.sin(x * 0.006 + 0.6) - 16 * Math.sin(x * 0.013 + 1.2);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, WATER_Y + 4); ctx.closePath(); ctx.fill();

    ctx.fillStyle = near;
    ctx.beginPath();
    ctx.moveTo(0, WATER_Y + 4);
    for (let x = 0; x <= W; x += 32) {
      const y = 632 - 18 * Math.sin(x * 0.008 + 2.1) - 10 * Math.sin(x * 0.017 + 0.4);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, WATER_Y + 4); ctx.closePath(); ctx.fill();
  }

  function drawCliff() {
    const g = ctx.createLinearGradient(0, 290, 100, 720);
    g.addColorStop(0, '#B58C64'); g.addColorStop(0.5, '#8E6C50'); g.addColorStop(1, '#5E4738');
    ctx.beginPath();
    ctx.moveTo(0, 292); ctx.lineTo(40, 284); ctx.lineTo(64, 298); ctx.lineTo(82, 328);
    ctx.lineTo(78, 370); ctx.lineTo(90, 420); ctx.lineTo(82, 472); ctx.lineTo(94, 524);
    ctx.lineTo(86, 584); ctx.lineTo(98, 652); ctx.lineTo(92, 720); ctx.lineTo(0, 720); ctx.closePath();
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#4A372B'; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,.10)';
    ctx.beginPath(); ctx.moveTo(0, 310); ctx.lineTo(38, 300); ctx.lineTo(60, 316); ctx.lineTo(46, 372); ctx.lineTo(0, 392); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.12)';
    ctx.beginPath(); ctx.moveTo(82, 430); ctx.lineTo(90, 470); ctx.lineTo(82, 520); ctx.lineTo(64, 500); ctx.lineTo(70, 448); ctx.closePath(); ctx.fill();

    ctx.strokeStyle = 'rgba(58,40,28,.42)'; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(24, 336); ctx.lineTo(40, 372); ctx.lineTo(34, 410);
    ctx.moveTo(62, 338); ctx.lineTo(56, 392); ctx.lineTo(66, 420);
    ctx.moveTo(28, 460); ctx.lineTo(42, 506); ctx.lineTo(34, 548);
    ctx.stroke();

    // 草皮
    ctx.strokeStyle = '#4E9B45'; ctx.lineWidth = 16; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(-4, 292); ctx.lineTo(40, 284); ctx.lineTo(64, 298); ctx.lineTo(76, 318); ctx.stroke();
    ctx.strokeStyle = '#7DD163'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.moveTo(-4, 289); ctx.lineTo(40, 281); ctx.lineTo(64, 295); ctx.lineTo(75, 314); ctx.stroke();
    ctx.fillStyle = '#7DD163';
    for (const t of [[18, 276, 9], [52, 274, 8], [70, 290, 7]]) { ctx.beginPath(); ctx.arc(t[0], t[1], t[2], 0, TAU); ctx.fill(); }
  }

  function drawSpire() {
    if (!layout || !layout.spire) return;
    const s = layout.spire;
    const top = s.top + 10;
    const g = ctx.createLinearGradient(0, top, 0, WATER_Y);
    g.addColorStop(0, '#9B7B5D'); g.addColorStop(0.6, '#7A5E48'); g.addColorStop(1, '#544133');
    ctx.beginPath();
    ctx.moveTo(s.x0 + 6, top); ctx.lineTo(s.x1 - 6, top);
    ctx.lineTo(s.x1 + 14, top + 70); ctx.lineTo(s.x1 + 26, top + 150); ctx.lineTo(s.x1 + 34, 720);
    ctx.lineTo(s.x0 - 34, 720); ctx.lineTo(s.x0 - 26, top + 150); ctx.lineTo(s.x0 - 14, top + 70);
    ctx.closePath();
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#49362A'; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.09)';
    ctx.beginPath(); ctx.moveTo(s.x0 + 10, top + 20); ctx.lineTo(s.x0 + 34, top + 20); ctx.lineTo(s.x0 + 12, top + 150); ctx.lineTo(s.x0 - 12, top + 150); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.12)';
    ctx.beginPath(); ctx.moveTo(s.x1 - 8, top + 30); ctx.lineTo(s.x1 + 16, top + 80); ctx.lineTo(s.x1 + 30, top + 160); ctx.lineTo(s.x1 + 8, top + 160); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(58,40,28,.4)'; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(s.x0 + 28, top + 60); ctx.lineTo(s.x0 + 14, top + 100); ctx.lineTo(s.x0 + 24, top + 136);
    ctx.moveTo(s.x1 - 22, top + 86); ctx.lineTo(s.x1 - 6, top + 120); ctx.lineTo(s.x1 - 16, top + 150);
    ctx.stroke();
  }

  function drawWater() {
    const g = ctx.createLinearGradient(0, WATER_Y, 0, H);
    g.addColorStop(0, '#5FD8F2'); g.addColorStop(0.35, '#33B2E2'); g.addColorStop(1, '#1573B4');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, H);
    ctx.lineTo(0, WATER_Y + 2);
    for (let x = 0; x <= W; x += 16) {
      const y = WATER_Y + Math.sin(x * 0.021 + timeNow * 1.6) * 3.2 + Math.sin(x * 0.009 - timeNow * 1.1) * 2.2;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H); ctx.closePath(); ctx.fill();

    ctx.strokeStyle = 'rgba(224,250,255,.75)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let x = 0; x <= W; x += 16) {
      const y = WATER_Y + Math.sin(x * 0.021 + timeNow * 1.6) * 3.2 + Math.sin(x * 0.009 - timeNow * 1.1) * 2.2;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,.2)'; ctx.lineWidth = 2.5;
    for (let k = 0; k < 3; k++) {
      const yy = WATER_Y + 18 + k * 16;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 24) {
        const y = yy + Math.sin(x * 0.018 + timeNow * (1.1 + k * 0.3) + k * 1.7) * 2.6;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(255,255,255,.6)';
    for (let i = 0; i < 14; i++) {
      const sx = (i * 97 + Math.sin(timeNow * 0.7 + i) * 30 + 40) % W;
      const sy = WATER_Y + 10 + (i * 37) % 54;
      const a = 0.25 + 0.25 * Math.sin(timeNow * 2.2 + i * 1.3);
      ctx.globalAlpha = Math.max(0, a);
      ctx.beginPath(); ctx.ellipse(sx, sy, 10 + (i % 3) * 3, 2, 0, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawBackdrop() {
    drawHills();
    ctx.save(); drawCliff(); ctx.restore();
    ctx.save(); ctx.translate(W, 0); ctx.scale(-1, 1); drawCliff(); ctx.restore();
    drawSpire();
    drawWater();
  }

  // ============================================================
  // 15. 渲染 — 方块 / 坦克 / 弹道 / 粒子
  // ============================================================
  function roundRectPath(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y);
    c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r);
    c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r);
    c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }

  // 石砖：切角八边形轮廓
  function stoneBlockPath(c, x, y, w, h) {
    const k = 7;
    c.beginPath();
    c.moveTo(x + k, y);
    c.lineTo(x + w - k, y);
    c.lineTo(x + w, y + k);
    c.lineTo(x + w, y + h - k);
    c.lineTo(x + w - k, y + h);
    c.lineTo(x + k, y + h);
    c.lineTo(x, y + h - k);
    c.lineTo(x, y + k);
    c.closePath();
  }

  function slabPath(x, y, w, h) {
    const k = 6;
    ctx.beginPath();
    ctx.moveTo(x + k, y);
    ctx.lineTo(x + w - k, y);
    ctx.lineTo(x + w, y + k);
    ctx.lineTo(x + w, y + h - k);
    ctx.lineTo(x + w - k, y + h);
    ctx.lineTo(x + k, y + h);
    ctx.lineTo(x, y + h - k);
    ctx.lineTo(x, y + k);
    ctx.closePath();
  }

  function rockPath(x, y, w, h) {
    const k = Math.min(w, h) * 0.18;
    ctx.beginPath();
    ctx.moveTo(x + k, y + 1);
    ctx.lineTo(x + w - k * 0.8, y);
    ctx.lineTo(x + w - 1, y + k * 0.9);
    ctx.lineTo(x + w, y + h - k);
    ctx.lineTo(x + w - k, y + h - 1);
    ctx.lineTo(x + k * 0.7, y + h);
    ctx.lineTo(x, y + h - k * 0.8);
    ctx.lineTo(x + 1, y + k);
    ctx.closePath();
  }

  function blockClipPath(type, x, y, w, h) {
    if (type === 'B') stoneBlockPath(ctx, x, y, w, h);
    else if (type === 'W') roundRectPath(ctx, x, y, w, h, 7);
    else if (type === 'T') roundRectPath(ctx, x, y, w, h, 8);
    else if (type === 'P') roundRectPath(ctx, x, y, w, h, 5);
    else if (type === 'S') slabPath(x, y, w, h);
    else if (type === 'C') roundRectPath(ctx, x, y, w, h, 4);
    else if (type === 'G') roundRectPath(ctx, x, y, w, h, 4);
    else if (type === 'L') { ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2 - 1.5, 0, TAU); }
    else if (type === 'R') rockPath(x, y, w, h);
    else if (type === 'V') roundRectPath(ctx, x, y, w, h, 5);
    else if (type === 'H') roundRectPath(ctx, x, y, w, h, 4);
    else if (type === 'Y') roundRectPath(ctx, x, y, w, h, 11);
    else if (type === 'E') roundRectPath(ctx, x, y, w, h, 7);
    else if (type === 'O') { ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, w / 2 - 1, h / 2 - 1, 0, 0, TAU); }
    else if (type === 'M') roundRectPath(ctx, x, y, w, h, 6);
    else roundRectPath(ctx, x, y, w, h, 6);
  }

  // 木箱：X 形交叉木条 + 四角铁钉
  function drawWoodBlock(x, y, w, h) {
    const r = 7;
    ctx.fillStyle = 'rgba(10,30,55,.15)';
    roundRectPath(ctx, x + 2, y + 4, w, h, r); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#F7C680'); g.addColorStop(0.55, '#E4A65A'); g.addColorStop(1, '#C98544');
    ctx.fillStyle = g;
    roundRectPath(ctx, x, y, w, h, r); ctx.fill();
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r); ctx.clip();
    // 内凹板
    ctx.fillStyle = 'rgba(150,92,38,.24)';
    roundRectPath(ctx, x + 6, y + 6, w - 12, h - 12, 3); ctx.fill();
    // X 形木条
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#C47E38'; ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(x + 6.5, y + 6.5); ctx.lineTo(x + w - 6.5, y + h - 6.5);
    ctx.moveTo(x + w - 6.5, y + 6.5); ctx.lineTo(x + 6.5, y + h - 6.5);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,224,170,.55)'; ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x + 6.5, y + 6); ctx.lineTo(x + w - 6.5, y + h - 7);
    ctx.moveTo(x + w - 6.5, y + 6); ctx.lineTo(x + 6.5, y + h - 7);
    ctx.stroke();
    // 木纹
    ctx.strokeStyle = 'rgba(120,72,28,.35)'; ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x + 8, y + 13); ctx.lineTo(x + 16, y + 11.5);
    ctx.moveTo(x + w - 16, y + 28.5); ctx.lineTo(x + w - 8, y + 27);
    ctx.stroke();
    // 四角铁钉
    for (const n of [[8, 8], [w - 8, 8], [8, h - 8], [w - 8, h - 8]]) {
      ctx.fillStyle = '#6E4A24'; ctx.beginPath(); ctx.arc(x + n[0], y + n[1], 2.4, 0, TAU); ctx.fill();
      ctx.fillStyle = '#FFE0A6'; ctx.beginPath(); ctx.arc(x + n[0] - 0.7, y + n[1] - 0.7, 0.9, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,.28)'; roundRectPath(ctx, x + 3, y + 3, w - 6, 5, 2.5); ctx.fill();
    ctx.fillStyle = 'rgba(90,50,15,.22)'; ctx.fillRect(x, y + h - 6, w, 6);
    ctx.restore();
    ctx.strokeStyle = '#5A3A1C'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
    roundRectPath(ctx, x, y, w, h, r); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,214,150,.5)'; ctx.lineWidth = 1.5;
    roundRectPath(ctx, x + 4, y + 4, w - 8, h - 8, 4); ctx.stroke();
  }

  // 石砖：切角石块 + 三皮错缝砖纹
  function drawStoneBlock(x, y, w, h) {
    ctx.fillStyle = 'rgba(10,30,55,.15)';
    stoneBlockPath(ctx, x + 2, y + 4, w, h); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#D2DDEA'); g.addColorStop(0.5, '#AEBDD0'); g.addColorStop(1, '#8B9BB2');
    ctx.fillStyle = g;
    stoneBlockPath(ctx, x, y, w, h); ctx.fill();
    ctx.save();
    stoneBlockPath(ctx, x, y, w, h); ctx.clip();
    ctx.strokeStyle = 'rgba(48,66,92,.55)'; ctx.lineWidth = 2.2; ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(x + 1, y + 14); ctx.lineTo(x + w - 1, y + 14);
    ctx.moveTo(x + 1, y + 27); ctx.lineTo(x + w - 1, y + 27);
    ctx.moveTo(x + 20, y + 1); ctx.lineTo(x + 20, y + 14);
    ctx.moveTo(x + 10, y + 14); ctx.lineTo(x + 10, y + 27);
    ctx.moveTo(x + 30, y + 14); ctx.lineTo(x + 30, y + 27);
    ctx.moveTo(x + 20, y + 27); ctx.lineTo(x + 20, y + h - 1);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.35)';
    ctx.fillRect(x + 5, y + 3, 12, 3);
    ctx.fillRect(x + 24, y + 3, 12, 3);
    ctx.fillRect(x + 13, y + 17, 14, 3);
    ctx.fillStyle = 'rgba(40,56,80,.2)'; ctx.fillRect(x, y + h - 7, w, 7);
    ctx.fillStyle = 'rgba(60,80,108,.4)';
    for (const n of [[6, 21], [34, 21], [16, 34], [30, 34]]) { ctx.beginPath(); ctx.arc(x + n[0], y + n[1], 1.1, 0, TAU); ctx.fill(); }
    ctx.restore();
    ctx.strokeStyle = '#2A3A50'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
    stoneBlockPath(ctx, x, y, w, h); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1.4;
    stoneBlockPath(ctx, x + 3.5, y + 3.5, w - 7, h - 7); ctx.stroke();
  }

  // TNT：三根红色炸药 + 黄色绑带 + 冒火星的引信
  function drawTntBlock(x, y, w, h, b) {
    const r = 8;
    ctx.fillStyle = 'rgba(10,30,55,.15)';
    roundRectPath(ctx, x + 2, y + 4, w, h, r); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#FF6B58'); g.addColorStop(0.5, '#E95243'); g.addColorStop(1, '#B73024');
    ctx.fillStyle = g;
    roundRectPath(ctx, x, y, w, h, r); ctx.fill();
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r); ctx.clip();
    // 三根炸药之间的凹槽与高光
    ctx.strokeStyle = 'rgba(90,20,16,.55)'; ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x + 13.5, y + 2); ctx.lineTo(x + 13.5, y + h - 2);
    ctx.moveTo(x + 26.5, y + 2); ctx.lineTo(x + 26.5, y + h - 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,180,160,.4)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x + 4.5, y + 4); ctx.lineTo(x + 4.5, y + h - 4);
    ctx.moveTo(x + 17.5, y + 4); ctx.lineTo(x + 17.5, y + h - 4);
    ctx.moveTo(x + 30.5, y + 4); ctx.lineTo(x + 30.5, y + h - 4);
    ctx.stroke();
    // 黄色绑带
    ctx.fillStyle = '#FFD23F';
    ctx.fillRect(x, y + 6.5, w, 5.5);
    ctx.fillRect(x, y + h - 12.5, w, 5.5);
    ctx.fillStyle = 'rgba(120,80,0,.28)';
    ctx.fillRect(x, y + 10.5, w, 1.6);
    ctx.fillRect(x, y + h - 8.5, w, 1.6);
    // 标签
    ctx.fillStyle = '#FFE9A0';
    roundRectPath(ctx, x + 6, y + 15.5, w - 12, 10, 3); ctx.fill();
    ctx.fillStyle = '#8E1F16';
    ctx.font = '900 9.5px ' + FONT;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('TNT', x + w / 2, y + 20.8);
    ctx.restore();
    ctx.strokeStyle = '#3A1E1C'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
    roundRectPath(ctx, x, y, w, h, r); ctx.stroke();
    // 引信 + 火花
    ctx.strokeStyle = '#3A2A22'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x + w - 10, y + 1);
    ctx.quadraticCurveTo(x + w - 5, y - 6, x + w - 11, y - 7);
    ctx.stroke();
    const spark = 0.6 + 0.4 * Math.sin(timeNow * 12 + (b.seed || 0) * 1.7);
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = '#FFE066';
    ctx.beginPath(); ctx.arc(x + w - 11, y - 7, 5.2, 0, TAU); ctx.fill();
    ctx.globalAlpha = 0.6 + 0.4 * spark;
    ctx.beginPath(); ctx.arc(x + w - 11, y - 7, 2.6, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
  }

  // 锚点：铆接工字钢 + 上下黄黑警示条纹
  // 油桶：橙红圆桶 + 黄黑警示环 + 火焰标志（易引燃连锁爆炸）
  function drawBarrelBlock(x, y, w, h, b) {
    const cx = x + w / 2, cy = y + h / 2, rx = w / 2 - 1, ry = h / 2 - 1;
    ctx.fillStyle = 'rgba(10,30,55,.16)';
    ctx.beginPath(); ctx.ellipse(cx + 2, cy + 4, rx, ry, 0, 0, TAU); ctx.fill();
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, '#8E3515'); g.addColorStop(0.28, '#E8622F');
    g.addColorStop(0.55, '#FF9142'); g.addColorStop(0.8, '#D4541F'); g.addColorStop(1, '#8E3515');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU); ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU); ctx.clip();
    // 桶身两道金属箍
    for (const f of [0.22, 0.78]) {
      const yy = y + h * f;
      ctx.fillStyle = 'rgba(30,32,38,.72)'; ctx.fillRect(x, yy - 3, w, 6);
      ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(x, yy - 2.4, w, 1.6);
    }
    // 火焰标志
    ctx.fillStyle = '#FFD23F';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 9); ctx.quadraticCurveTo(cx + 8, cy - 1, cx + 5, cy + 7);
    ctx.quadraticCurveTo(cx + 2, cy + 12, cx, cy + 8);
    ctx.quadraticCurveTo(cx - 2, cy + 12, cx - 5, cy + 7);
    ctx.quadraticCurveTo(cx - 8, cy - 1, cx, cy - 9); ctx.fill();
    ctx.fillStyle = '#FF6B2F';
    ctx.beginPath(); ctx.ellipse(cx, cy + 4, 2.4, 4, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fillRect(x + 5, y + 6, 3, h - 12);
    ctx.restore();
    ctx.strokeStyle = '#6A2A12'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU); ctx.stroke();
    // 引线火星
    const spark = 0.6 + 0.4 * Math.sin(timeNow * 12 + (b ? b.seed : 0));
    ctx.fillStyle = 'rgba(255,220,90,' + (0.5 + 0.5 * spark).toFixed(2) + ')';
    ctx.beginPath(); ctx.arc(cx + 3, y - 2, 2.2 + spark, 0, TAU); ctx.fill();
  }

  // 金属箱：厚重钢制掩体 + 铆钉 + 加强筋（超硬）
  function drawMetalCrateBlock(x, y, w, h) {
    const r = 6;
    ctx.fillStyle = 'rgba(10,30,55,.18)';
    roundRectPath(ctx, x + 2, y + 4, w, h, r); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, '#94A6C2'); g.addColorStop(0.45, '#657799'); g.addColorStop(1, '#41516F');
    ctx.fillStyle = g; roundRectPath(ctx, x, y, w, h, r); ctx.fill();
    ctx.save(); roundRectPath(ctx, x, y, w, h, r); ctx.clip();
    // 交叉加强筋
    ctx.strokeStyle = 'rgba(28,38,58,.6)'; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x + 7, y + 7); ctx.lineTo(x + w - 7, y + h - 7);
    ctx.moveTo(x + w - 7, y + 7); ctx.lineTo(x + 7, y + h - 7);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(220,232,250,.35)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x + 8, y + 6); ctx.lineTo(x + w - 6, y + h - 8);
    ctx.moveTo(x + w - 8, y + 6); ctx.lineTo(x + 6, y + h - 8);
    ctx.stroke();
    // 四角铆钉
    for (const n of [[7, 7], [w - 7, 7], [7, h - 7], [w - 7, h - 7]]) {
      ctx.fillStyle = '#2C3B54'; ctx.beginPath(); ctx.arc(x + n[0], y + n[1], 2.8, 0, TAU); ctx.fill();
      ctx.fillStyle = '#D8E4F5'; ctx.beginPath(); ctx.arc(x + n[0] - 0.6, y + n[1] - 0.6, 1, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.fillRect(x + 3, y + 3, w - 6, 2.4);
    ctx.restore();
    ctx.strokeStyle = '#1C2739'; ctx.lineWidth = 2.8; ctx.lineJoin = 'round';
    roundRectPath(ctx, x, y, w, h, r); ctx.stroke();
  }

  function drawAnchorBlock(x, y, w, h) {
    const r = 6;
    ctx.fillStyle = 'rgba(10,30,55,.2)';
    roundRectPath(ctx, x + 2, y + 4, w, h, r); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, '#6B7E9B'); g.addColorStop(0.5, '#4E5F7C'); g.addColorStop(1, '#36445C');
    ctx.fillStyle = g;
    roundRectPath(ctx, x, y, w, h, r); ctx.fill();
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r); ctx.clip();
    // 上下警示斜纹带
    for (const yy of [y + 0.5, y + h - 7.5]) {
      ctx.save();
      ctx.beginPath(); ctx.rect(x, yy, w, 7); ctx.clip();
      ctx.fillStyle = '#F2C14E'; ctx.fillRect(x, yy, w, 7);
      ctx.fillStyle = '#26324A';
      for (let k = -1; k < 7; k++) {
        ctx.beginPath();
        ctx.moveTo(x + k * 10, yy + 7); ctx.lineTo(x + k * 10 + 5, yy + 7);
        ctx.lineTo(x + k * 10 + 12, yy); ctx.lineTo(x + k * 10 + 7, yy);
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }
    // 工字钢腹板
    ctx.fillStyle = 'rgba(20,32,50,.35)';
    ctx.fillRect(x, y + 8, w, 2.6);
    ctx.fillRect(x, y + h - 10.6, w, 2.6);
    ctx.fillStyle = 'rgba(255,255,255,.1)';
    ctx.fillRect(x + 6, y + 11, w - 12, h - 22);
    ctx.strokeStyle = 'rgba(20,32,50,.5)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + w / 2, y + 11); ctx.lineTo(x + w / 2, y + h - 11); ctx.stroke();
    // 铆钉
    for (const n of [[9, 16.5], [w - 9, 16.5], [9, h - 16.5], [w - 9, h - 16.5]]) {
      ctx.fillStyle = '#B7C7DD'; ctx.beginPath(); ctx.arc(x + n[0], y + n[1], 3, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#1E2A3E'; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.fillStyle = '#F2F7FF'; ctx.beginPath(); ctx.arc(x + n[0] - 0.8, y + n[1] - 0.8, 1, 0, TAU); ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = '#1B2638'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
    roundRectPath(ctx, x, y, w, h, r); ctx.stroke();
  }

  // 岩基：不可炸的岩块（塔基 / 中央小岛底座）
  function drawRockBlock(x, y, w, h) {
    ctx.fillStyle = 'rgba(10,30,55,.18)';
    rockPath(x + 2, y + 4, w, h); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#AD927B'); g.addColorStop(0.55, '#8C7160'); g.addColorStop(1, '#685247');
    ctx.fillStyle = g; rockPath(x, y, w, h); ctx.fill();
    ctx.save(); rockPath(x, y, w, h); ctx.clip();
    ctx.fillStyle = 'rgba(255,240,220,.2)';
    ctx.beginPath();
    ctx.moveTo(x + w * 0.12, y + h * 0.1); ctx.lineTo(x + w * 0.62, y + h * 0.06);
    ctx.lineTo(x + w * 0.42, y + h * 0.44); ctx.lineTo(x + w * 0.1, y + h * 0.36); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(30,20,16,.2)';
    ctx.beginPath();
    ctx.moveTo(x + w * 0.6, y + h * 0.5); ctx.lineTo(x + w * 0.95, y + h * 0.42);
    ctx.lineTo(x + w * 0.95, y + h * 0.95); ctx.lineTo(x + w * 0.5, y + h * 0.95); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(45,32,24,.5)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x + w * 0.34, y + h * 0.22); ctx.lineTo(x + w * 0.5, y + h * 0.5); ctx.lineTo(x + w * 0.4, y + h * 0.74);
    ctx.moveTo(x + w * 0.5, y + h * 0.5); ctx.lineTo(x + w * 0.72, y + h * 0.6);
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = '#3B2C22'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
    rockPath(x, y, w, h); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,235,210,.25)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(x + w * 0.2, y + h * 0.18); ctx.lineTo(x + w * 0.56, y + h * 0.12); ctx.stroke();
  }

  // 原木：横放圆木的端面年轮
  function drawLogBlock(x, y, w, h) {
    const cx = x + w / 2, cy = y + h / 2, r = Math.min(w, h) / 2 - 1.5;
    ctx.fillStyle = 'rgba(10,30,55,.16)';
    ctx.beginPath(); ctx.arc(cx + 2, cy + 4, r, 0, TAU); ctx.fill();
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.15, cx, cy, r);
    g.addColorStop(0, '#E0AE72'); g.addColorStop(0.6, '#BD8549'); g.addColorStop(1, '#8E5D31');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(110,68,30,.55)'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.68, 0, TAU); ctx.stroke();
    ctx.strokeStyle = 'rgba(110,68,30,.4)';
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.4, 0, TAU); ctx.stroke();
    ctx.fillStyle = '#8A5A2F'; ctx.beginPath(); ctx.arc(cx, cy, r * 0.14, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,235,200,.42)'; ctx.beginPath(); ctx.arc(cx - r * 0.36, cy - r * 0.4, r * 0.16, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(70,42,20,.6)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cx + r * 0.55, cy - r * 0.55); ctx.lineTo(cx + r * 0.78, cy - r * 0.2); ctx.stroke();
    ctx.strokeStyle = '#5A3A1C'; ctx.lineWidth = 3.2; ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
  }

  // 木板：细长横梁
  function drawPlankBlock(x, y, w, h) {
    ctx.fillStyle = 'rgba(10,30,55,.15)';
    roundRectPath(ctx, x + 2, y + 3, w, h, 5); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#F3BF7C'); g.addColorStop(0.5, '#DDA059'); g.addColorStop(1, '#BC7F3E');
    ctx.fillStyle = g; roundRectPath(ctx, x, y, w, h, 5); ctx.fill();
    ctx.save(); roundRectPath(ctx, x, y, w, h, 5); ctx.clip();
    ctx.strokeStyle = 'rgba(120,72,28,.4)'; ctx.lineWidth = 1.5; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x + 10, y + h * 0.34); ctx.lineTo(x + w * 0.42, y + h * 0.3);
    ctx.moveTo(x + w * 0.5, y + h * 0.62); ctx.lineTo(x + w - 14, y + h * 0.66);
    ctx.moveTo(x + w * 0.22, y + h * 0.76); ctx.lineTo(x + w * 0.58, y + h * 0.74);
    ctx.stroke();
    ctx.fillStyle = 'rgba(140,86,36,.35)'; ctx.fillRect(x, y, 6, h); ctx.fillRect(x + w - 6, y, 6, h);
    ctx.fillStyle = 'rgba(255,232,190,.45)'; ctx.fillRect(x + 4, y + 2, w - 8, 2.4);
    for (const nx of [x + 9, x + w - 9]) {
      ctx.fillStyle = '#6E4A24'; ctx.beginPath(); ctx.arc(nx, y + h * 0.5, 2, 0, TAU); ctx.fill();
      ctx.fillStyle = '#FFE0A6'; ctx.beginPath(); ctx.arc(nx - 0.6, y + h * 0.5 - 0.6, 0.8, 0, TAU); ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = '#5A3A1C'; ctx.lineWidth = 2.8; ctx.lineJoin = 'round';
    roundRectPath(ctx, x, y, w, h, 5); ctx.stroke();
  }

  // 石板：整块切割的长石板
  function drawSlabBlock(x, y, w, h) {
    ctx.fillStyle = 'rgba(10,30,55,.16)'; slabPath(x + 2, y + 4, w, h); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#E2ECF7'); g.addColorStop(0.5, '#B9C8DB'); g.addColorStop(1, '#8E9FB6');
    ctx.fillStyle = g; slabPath(x, y, w, h); ctx.fill();
    ctx.save(); slabPath(x, y, w, h); ctx.clip();
    ctx.strokeStyle = 'rgba(48,66,92,.5)'; ctx.lineWidth = 2;
    const n = Math.max(2, Math.round(w / 46));
    ctx.beginPath();
    for (let i = 1; i < n; i++) {
      const sx = x + (w / n) * i;
      ctx.moveTo(sx, y + 1); ctx.lineTo(sx + (i % 2 ? 4 : -4), y + h - 1);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.48)'; ctx.fillRect(x + 5, y + 2.5, w - 10, 2.6);
    ctx.fillStyle = 'rgba(40,56,80,.2)'; ctx.fillRect(x, y + h - 5, w, 5);
    ctx.fillStyle = 'rgba(60,80,108,.4)';
    for (let i = 0; i < n; i++) { ctx.beginPath(); ctx.arc(x + (w / n) * (i + 0.5), y + h * 0.52, 1.2, 0, TAU); ctx.fill(); }
    ctx.restore();
    ctx.strokeStyle = '#2A3A50'; ctx.lineWidth = 2.8; ctx.lineJoin = 'round'; slabPath(x, y, w, h); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.32)'; ctx.lineWidth = 1.3; slabPath(x + 3, y + 3, w - 6, h - 6); ctx.stroke();
  }

  // 石柱：竖向立柱，带柱头柱脚与横向石缝
  function drawColumnBlock(x, y, w, h) {
    ctx.fillStyle = 'rgba(10,30,55,.16)';
    roundRectPath(ctx, x + 2, y + 4, w, h, 4); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x + w, y);
    g.addColorStop(0, '#D6E1EE'); g.addColorStop(0.45, '#B3C2D5'); g.addColorStop(1, '#8697AE');
    ctx.fillStyle = g; roundRectPath(ctx, x, y, w, h, 4); ctx.fill();
    ctx.save(); roundRectPath(ctx, x, y, w, h, 4); ctx.clip();
    ctx.strokeStyle = 'rgba(48,66,92,.42)'; ctx.lineWidth = 2;
    ctx.beginPath();
    for (const k of [0.34, 0.66]) { ctx.moveTo(x + w * k, y + 9); ctx.lineTo(x + w * k, y + h - 9); }
    ctx.stroke();
    ctx.fillStyle = 'rgba(40,56,80,.26)';
    ctx.fillRect(x, y + 6, w, 3); ctx.fillRect(x, y + h - 9, w, 3); ctx.fillRect(x, y + h * 0.5 - 1.5, w, 3);
    ctx.fillStyle = 'rgba(255,255,255,.42)'; ctx.fillRect(x + 3, y + 3, 3, h - 6);
    ctx.strokeStyle = 'rgba(48,66,92,.4)'; ctx.lineWidth = 1.8;
    ctx.beginPath();
    const segs = Math.max(2, Math.round(h / 44));
    for (let i = 1; i < segs; i++) { const sy = y + (h / segs) * i; ctx.moveTo(x + 1, sy); ctx.lineTo(x + w - 1, sy); }
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = '#2A3A50'; ctx.lineWidth = 2.8; ctx.lineJoin = 'round';
    roundRectPath(ctx, x, y, w, h, 4); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = 1.2;
    roundRectPath(ctx, x + 2.5, y + 2.5, w - 5, h - 5, 2.5); ctx.stroke();
  }

  // 钢梁：带斜撑与铆钉的钢桁架
  function drawGirderBlock(x, y, w, h) {
    const r = 4;
    ctx.fillStyle = 'rgba(10,30,55,.18)';
    roundRectPath(ctx, x + 2, y + 4, w, h, r); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#93AAC8'); g.addColorStop(0.45, '#617A9A'); g.addColorStop(1, '#3E526E');
    ctx.fillStyle = g; roundRectPath(ctx, x, y, w, h, r); ctx.fill();
    ctx.save(); roundRectPath(ctx, x, y, w, h, r); ctx.clip();
    ctx.fillStyle = 'rgba(18,30,48,.42)'; ctx.fillRect(x, y, w, 4); ctx.fillRect(x, y + h - 4, w, 4);
    ctx.fillStyle = 'rgba(255,255,255,.3)'; ctx.fillRect(x + 3, y + 1.5, w - 6, 1.8);
    ctx.strokeStyle = 'rgba(20,34,54,.55)'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    const n = Math.max(2, Math.round(w / 44));
    const step = w / n;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x0 = x + step * i, x1 = x0 + step;
      if (i % 2 === 0) { ctx.moveTo(x0 + 4, y + h - 5); ctx.lineTo(x1 - 4, y + 5); }
      else { ctx.moveTo(x0 + 4, y + 5); ctx.lineTo(x1 - 4, y + h - 5); }
    }
    ctx.stroke();
    for (let i = 0; i <= n; i++) {
      const rx = clamp(x + step * i, x + 5, x + w - 5);
      for (const ry of [y + 6.5, y + h - 6.5]) {
        ctx.fillStyle = '#C9D8EC'; ctx.beginPath(); ctx.arc(rx, ry, 1.8, 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
    ctx.strokeStyle = '#1B2638'; ctx.lineWidth = 2.8; ctx.lineJoin = 'round';
    roundRectPath(ctx, x, y, w, h, r); ctx.stroke();
  }

  // 草土台：土坡块 + 顶部草皮（草地场景的不可炸地基）
  function drawGrassBlock(x, y, w, h) {
    const r = 7;
    ctx.fillStyle = 'rgba(10,30,55,.16)';
    roundRectPath(ctx, x + 2, y + 4, w, h, r); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#B98C5E'); g.addColorStop(0.55, '#9A6F48'); g.addColorStop(1, '#7A5638');
    ctx.fillStyle = g; roundRectPath(ctx, x, y, w, h, r); ctx.fill();
    ctx.save(); roundRectPath(ctx, x, y, w, h, r); ctx.clip();
    ctx.fillStyle = 'rgba(60,40,24,.35)';
    ctx.beginPath(); ctx.arc(x + w * 0.28, y + h * 0.6, 2.2, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(x + w * 0.66, y + h * 0.74, 1.8, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(x + w * 0.52, y + h * 0.88, 1.5, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(70,46,26,.4)'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x + w * 0.18, y + h * 0.62); ctx.lineTo(x + w * 0.4, y + h * 0.68); ctx.stroke();
    const gg = ctx.createLinearGradient(x, y, x, y + h * 0.42);
    gg.addColorStop(0, '#8FDD6A'); gg.addColorStop(0.6, '#5DBE52'); gg.addColorStop(1, '#3E9A44');
    ctx.fillStyle = gg;
    ctx.beginPath();
    ctx.moveTo(x, y + 1); ctx.lineTo(x + w, y + 1);
    ctx.lineTo(x + w, y + h * 0.3);
    ctx.quadraticCurveTo(x + w * 0.82, y + h * 0.42, x + w * 0.66, y + h * 0.32);
    ctx.quadraticCurveTo(x + w * 0.5, y + h * 0.46, x + w * 0.34, y + h * 0.32);
    ctx.quadraticCurveTo(x + w * 0.16, y + h * 0.42, x, y + h * 0.28);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#3E9A44'; ctx.lineWidth = 2; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x + w * 0.22, y + h * 0.26); ctx.lineTo(x + w * 0.16, y + h * 0.06);
    ctx.moveTo(x + w * 0.52, y + h * 0.3); ctx.lineTo(x + w * 0.56, y + h * 0.08);
    ctx.moveTo(x + w * 0.78, y + h * 0.26); ctx.lineTo(x + w * 0.86, y + h * 0.1);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.22)';
    ctx.fillRect(x + 4, y + 3, w - 8, 2.2);
    ctx.restore();
    ctx.strokeStyle = '#4A3423'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
    roundRectPath(ctx, x, y, w, h, r); ctx.stroke();
  }

  // 木桩：竖向原木柱 + 铁箍
  function drawWoodPostBlock(x, y, w, h) {
    ctx.fillStyle = 'rgba(10,30,55,.16)';
    roundRectPath(ctx, x + 2, y + 4, w, h, 5); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x + w, y);
    g.addColorStop(0, '#F0C081'); g.addColorStop(0.45, '#D39A55'); g.addColorStop(1, '#A9713A');
    ctx.fillStyle = g; roundRectPath(ctx, x, y, w, h, 5); ctx.fill();
    ctx.save(); roundRectPath(ctx, x, y, w, h, 5); ctx.clip();
    ctx.strokeStyle = 'rgba(120,72,28,.42)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x + w * 0.36, y + 8); ctx.lineTo(x + w * 0.32, y + h * 0.42);
    ctx.moveTo(x + w * 0.64, y + h * 0.3); ctx.lineTo(x + w * 0.68, y + h * 0.62);
    ctx.moveTo(x + w * 0.4, y + h * 0.68); ctx.lineTo(x + w * 0.36, y + h - 8);
    ctx.stroke();
    for (const k of [0.16, 0.5, 0.84]) {
      ctx.fillStyle = '#5E6C82'; ctx.fillRect(x, y + h * k - 3, w, 6);
      ctx.fillStyle = 'rgba(255,255,255,.3)'; ctx.fillRect(x, y + h * k - 2.4, w, 1.6);
    }
    ctx.fillStyle = 'rgba(255,235,200,.4)'; ctx.fillRect(x + 3, y + 3, 3, h - 6);
    ctx.restore();
    ctx.strokeStyle = '#5A3A1C'; ctx.lineWidth = 2.8; ctx.lineJoin = 'round';
    roundRectPath(ctx, x, y, w, h, 5); ctx.stroke();
  }

  // 木梁：粗木横梁 + 两端年轮 + 铁箍
  function drawLogBeamBlock(x, y, w, h) {
    const r = 4;
    ctx.fillStyle = 'rgba(10,30,55,.16)';
    roundRectPath(ctx, x + 2, y + 4, w, h, r); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#F2C486'); g.addColorStop(0.5, '#D9A25D'); g.addColorStop(1, '#B27A3E');
    ctx.fillStyle = g; roundRectPath(ctx, x, y, w, h, r); ctx.fill();
    ctx.save(); roundRectPath(ctx, x, y, w, h, r); ctx.clip();
    ctx.strokeStyle = 'rgba(120,72,28,.4)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x + 16, y + h * 0.36); ctx.lineTo(x + w * 0.38, y + h * 0.32);
    ctx.moveTo(x + w * 0.46, y + h * 0.66); ctx.lineTo(x + w * 0.78, y + h * 0.7);
    ctx.moveTo(x + w * 0.62, y + h * 0.36); ctx.lineTo(x + w - 18, y + h * 0.4);
    ctx.stroke();
    for (const ex of [x + 3, x + w - 12]) {
      ctx.fillStyle = '#C98F4E'; roundRectPath(ctx, ex, y + 2.5, 9, h - 5, 3); ctx.fill();
      ctx.strokeStyle = 'rgba(90,58,28,.6)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.ellipse(ex + 4.5, y + h / 2, 2.6, (h - 8) / 2, 0, 0, TAU); ctx.stroke();
    }
    const n = Math.max(2, Math.round(w / 84));
    for (let i = 0; i < n; i++) {
      const bx = x + (w / (n + 1)) * (i + 1);
      ctx.fillStyle = '#5E6C82'; ctx.fillRect(bx - 4, y, 8, h);
      ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fillRect(bx - 3, y, 2, h);
      ctx.fillStyle = '#D7E3F2'; ctx.beginPath(); ctx.arc(bx, y + h * 0.5, 1.8, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,236,204,.42)'; ctx.fillRect(x + 12, y + 2, w - 24, 2.4);
    ctx.fillStyle = 'rgba(90,50,15,.2)'; ctx.fillRect(x, y + h - 5, w, 5);
    ctx.restore();
    ctx.strokeStyle = '#5A3A1C'; ctx.lineWidth = 2.8; ctx.lineJoin = 'round';
    roundRectPath(ctx, x, y, w, h, r); ctx.stroke();
  }

  // 干草垛：金黄色草垛 + 两道草绳
  function drawHayBaleBlock(x, y, w, h) {
    const r = 11;
    ctx.fillStyle = 'rgba(10,30,55,.15)';
    roundRectPath(ctx, x + 2, y + 4, w, h, r); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#FFE487'); g.addColorStop(0.5, '#F0C955'); g.addColorStop(1, '#C79A2E');
    ctx.fillStyle = g; roundRectPath(ctx, x, y, w, h, r); ctx.fill();
    ctx.save(); roundRectPath(ctx, x, y, w, h, r); ctx.clip();
    ctx.strokeStyle = 'rgba(160,112,24,.55)'; ctx.lineWidth = 1.5; ctx.lineCap = 'round';
    ctx.beginPath();
    const straw = [[0.2, 0.24, 0.06], [0.5, 0.18, 0.08], [0.76, 0.3, 0.05], [0.3, 0.55, 0.08], [0.62, 0.6, 0.07], [0.84, 0.66, 0.05], [0.18, 0.8, 0.06], [0.46, 0.82, 0.08], [0.7, 0.86, 0.05]];
    for (const s of straw) { ctx.moveTo(x + w * s[0], y + h * s[1]); ctx.lineTo(x + w * (s[0] + s[2]), y + h * (s[1] - 0.05)); }
    ctx.stroke();
    for (const k of [0.3, 0.7]) { ctx.fillStyle = 'rgba(120,80,20,.55)'; ctx.fillRect(x + w * k - 1.6, y, 3.2, h); }
    ctx.fillStyle = 'rgba(255,246,200,.5)'; ctx.fillRect(x + 4, y + 3, w - 8, 3);
    ctx.restore();
    ctx.strokeStyle = '#7A5A18'; ctx.lineWidth = 2.8; ctx.lineJoin = 'round';
    roundRectPath(ctx, x, y, w, h, r); ctx.stroke();
  }

  function drawBlock(b) {
    const type = b.type;
    ctx.save();
    if (b.state === 'falling') {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const wob = Math.sin(b.wobble * 13) * 0.16;
      ctx.translate(cx, cy); ctx.rotate(wob); ctx.translate(-cx, -cy);
    }
    let ox = 0, oy = 0;
    if (b.shake > 0) { ox = vrand(-1, 1) * b.shake * 0.22; oy = vrand(-1, 1) * b.shake * 0.22; }
    const x = b.x + ox, y = b.y + oy, w = b.w, h = b.h;

    if (type === 'W') drawWoodBlock(x, y, w, h);
    else if (type === 'B') drawStoneBlock(x, y, w, h);
    else if (type === 'T') drawTntBlock(x, y, w, h, b);
    else if (type === 'L') drawLogBlock(x, y, w, h);
    else if (type === 'P') drawPlankBlock(x, y, w, h);
    else if (type === 'S') drawSlabBlock(x, y, w, h);
    else if (type === 'C') drawColumnBlock(x, y, w, h);
    else if (type === 'G') drawGirderBlock(x, y, w, h);
    else if (type === 'R') drawRockBlock(x, y, w, h);
    else if (type === 'E') drawGrassBlock(x, y, w, h);
    else if (type === 'V') drawWoodPostBlock(x, y, w, h);
    else if (type === 'H') drawLogBeamBlock(x, y, w, h);
    else if (type === 'Y') drawHayBaleBlock(x, y, w, h);
    else if (type === 'O') drawBarrelBlock(x, y, w, h, b);
    else if (type === 'M') drawMetalCrateBlock(x, y, w, h);
    else drawAnchorBlock(x, y, w, h);

    // 受损裂纹
    if (!isFixedType(type)) {
      const ratio = b.hp / b.maxHp;
      ctx.save();
      blockClipPath(type, x, y, w, h); ctx.clip();
      const cx = x + w * 0.5, cy = y + h * 0.45;
      if (ratio < 0.72) {
        ctx.strokeStyle = 'rgba(35,30,28,.65)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - w * 0.06, cy - h * 0.32); ctx.lineTo(cx - w * 0.12, cy - h * 0.06);
        ctx.lineTo(cx - w * 0.02, cy + h * 0.14); ctx.lineTo(cx - w * 0.08, cy + h * 0.38);
        ctx.stroke();
      }
      if (ratio < 0.4) {
        ctx.strokeStyle = 'rgba(35,30,28,.65)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx + w * 0.16, cy - h * 0.2); ctx.lineTo(cx + w * 0.3, cy - h * 0.02); ctx.lineTo(cx + w * 0.2, cy + h * 0.16);
        ctx.moveTo(cx - w * 0.28, cy + h * 0.1); ctx.lineTo(cx - w * 0.18, cy + h * 0.26);
        ctx.stroke();
        ctx.fillStyle = 'rgba(20,20,20,.12)'; ctx.fillRect(x, y, w, h);
      }
      // 命中白闪
      if (b.hitFlash > 0) {
        ctx.globalAlpha = Math.min(1, b.hitFlash) * 0.8;
        ctx.fillStyle = '#fff';
        ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    } else if (b.hitFlash > 0) {
      ctx.save();
      blockClipPath(type, x, y, w, h); ctx.clip();
      ctx.globalAlpha = Math.min(1, b.hitFlash) * 0.8;
      ctx.fillStyle = '#fff';
      ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawPreview() {
    if (previewShape) {
      // 预计弹坑轮廓（随力度与炮弹变化）
      const sd = SHELLS[previewShape.id] || SHELLS.std;
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = sd.id === 'std' ? '#FFFFFF' : sd.color;
      ctx.lineWidth = 2.6; ctx.lineJoin = 'round';
      ctx.setLineDash([7, 6]);
      shapePath(previewShape, 1); ctx.stroke();
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = sd.id === 'std' ? '#FFFFFF' : sd.color;
      shapePath(previewShape, 1); ctx.fill();
      ctx.restore();
    }
    if (!previewDots.length) return;
    const T = TEAM[current];
    const ctk = tanks[current];
    const sd = ctk ? (SHELLS[ctk.shell] || SHELLS.std) : SHELLS.std;
    const inner = sd.id === 'std' ? T.main : sd.color;
    for (let i = 0; i < previewDots.length; i++) {
      const d = previewDots[i];
      const k = i / Math.max(1, previewDots.length - 1);
      const r = lerp(5.4, 2.7, k);
      const a = lerp(0.95, 0.48, k);
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(12,32,56,.45)';
      ctx.beginPath(); ctx.arc(d.x + 1, d.y + 2, r + 2.2, 0, TAU); ctx.fill();
      ctx.fillStyle = i === 0 ? '#FFFFFF' : T.light;
      ctx.beginPath(); ctx.arc(d.x, d.y, r + 0.8, 0, TAU); ctx.fill();
      ctx.fillStyle = inner;
      ctx.beginPath(); ctx.arc(d.x, d.y, Math.max(1.2, r - 1.8), 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // 当前行动坦克的可行走范围（地面上的双向箭头底轨）
  function drawMoveRange(tk) {
    if (state !== 'aiming' || !isHumanTurn() || paused) return;
    if (!tk || !tk.alive || tk.state !== 'grounded') return;
    const b = walkBounds(tk, tk.moveFuel);
    if (b.max - b.min < 4) return;
    const T = TEAM[tk.i];
    const y = tk.y + 5;
    ctx.save();
    ctx.lineCap = 'round';
    // 深色底衬，保证在浅色石砖上也清晰
    ctx.strokeStyle = 'rgba(10,28,50,.55)'; ctx.lineWidth = 8;
    ctx.beginPath(); ctx.moveTo(b.min + 9, y); ctx.lineTo(b.max - 9, y); ctx.stroke();
    // 亮色主线
    ctx.strokeStyle = T.light; ctx.globalAlpha = 0.98; ctx.lineWidth = 3.6;
    ctx.beginPath(); ctx.moveTo(b.min + 9, y); ctx.lineTo(b.max - 9, y); ctx.stroke();
    ctx.globalAlpha = 1;
    const arrow = (x, dir) => {
      ctx.beginPath();
      ctx.moveTo(x + dir * 3, y); ctx.lineTo(x - dir * 10, y - 7.5); ctx.lineTo(x - dir * 10, y + 7.5); ctx.closePath();
      ctx.fillStyle = T.light; ctx.fill();
      ctx.strokeStyle = 'rgba(10,28,50,.8)'; ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.stroke();
    };
    if (b.min < tk.x - 0.5) arrow(b.min, -1);
    if (b.max > tk.x + 0.5) arrow(b.max, 1);
    ctx.restore();
  }

  function drawTank(tk) {
    if (!tk.alive) return;
    const T = TEAM[tk.i];
    const f = tk.facing;

    // 出场 / 落地形变
    const sp = tk.spawnT === undefined ? 1 : tk.spawnT;
    const s = sp < 1 ? Math.max(0.01, easeOutBack(sp)) : 1;
    const squash = tk.squash || 0;

    // 落体摇晃
    ctx.save();
    if (tk.state === 'falling') {
      const wob = Math.sin(tk.wobble * 14) * 0.22;
      ctx.translate(tk.x, tk.y - 20); ctx.rotate(wob); ctx.translate(-tk.x, -(tk.y - 20));
    }
    ctx.translate(tk.x, tk.y);
    ctx.scale(s * (1 + squash * 0.18), s * (1 - squash * 0.22));
    // 移动时的轻微颠簸与前倾
    if (tk.moving) {
      ctx.translate(0, -Math.abs(Math.sin(tk.walkT * 5)) * 1.8);
      ctx.rotate(tk.moving * 0.024);
    }

    const outline = '#1D2B42';

    // 履带
    ctx.fillStyle = T.track; ctx.strokeStyle = outline; ctx.lineWidth = 3.4; ctx.lineJoin = 'round';
    roundRectPath(ctx, -36, -14, 72, 15, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.12)';
    roundRectPath(ctx, -32, -12.5, 64, 4, 2); ctx.fill();
    for (let wi = 0; wi < 4; wi++) {
      const wx = [-23, -8, 7, 22][wi];
      ctx.fillStyle = '#6C7E9A'; ctx.beginPath(); ctx.arc(wx, -6.2, 4.1, 0, TAU); ctx.fill();
      ctx.fillStyle = '#B3C2D8'; ctx.beginPath(); ctx.arc(wx, -6.2, 1.6, 0, TAU); ctx.fill();
      if (tk.moving) {
        const wa = tk.walkT * 3.2;
        ctx.strokeStyle = 'rgba(220,235,255,.55)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(wx + Math.cos(wa) * 1.4, -6.2 + Math.sin(wa) * 1.4); ctx.lineTo(wx + Math.cos(wa) * 3.6, -6.2 + Math.sin(wa) * 3.6); ctx.stroke();
      }
    }

    // 车身
    const grd = ctx.createLinearGradient(0, -38, 0, -10);
    grd.addColorStop(0, T.main); grd.addColorStop(1, T.dark);
    ctx.fillStyle = grd; ctx.strokeStyle = outline; ctx.lineWidth = 3.4;
    roundRectPath(ctx, -32, -38, 64, 28, 10); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.28)';
    roundRectPath(ctx, -26, -35.5, 52, 7, 3.5); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.14)';
    roundRectPath(ctx, -28, -18.5, 56, 5, 2.5); ctx.fill();

    // 车尾编号徽章
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.beginPath(); ctx.arc(-f * 21, -21.5, 6.2, 0, TAU); ctx.fill();
    ctx.strokeStyle = T.dark; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = T.dark; ctx.font = '900 9px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(tk.i + 1), -f * 21, -21);

    // 受伤绷带
    if (tk.hp > 0 && tk.hp < (tk.hpMax || MAX_HP) * 0.5) {
      ctx.save();
      ctx.translate(-f * 19, -32);
      ctx.fillStyle = '#FFE9C4'; ctx.strokeStyle = '#8A5A2B'; ctx.lineWidth = 1.5;
      for (const a of [-0.62, 0.62]) {
        ctx.save(); ctx.rotate(a); roundRectPath(ctx, -9, -2.6, 18, 5.2, 2.4); ctx.fill(); ctx.stroke(); ctx.restore();
      }
      ctx.restore();
    }

    // 眼睛
    const look = tk.state === 'falling' ? { x: 0, y: 1.4 } : { x: Math.cos(tk.aimAngle) * 1.7, y: Math.sin(tk.aimAngle) * 1.3 };
    const eyeXs = [f * 3, f * 19];
    for (let ei = 0; ei < 2; ei++) {
      const ex = eyeXs[ei], ey = -26.5;
      ctx.fillStyle = '#fff'; ctx.strokeStyle = outline; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(ex, ey, 6.6, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1E2B42';
      ctx.beginPath(); ctx.arc(ex + look.x, ey + look.y, 3.1, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(ex + look.x - 1.1, ey + look.y - 1.2, 1.05, 0, TAU); ctx.fill();
    }
    // 担忧的眉毛（血量低于一半）
    if (tk.hp > 0 && tk.hp < (tk.hpMax || MAX_HP) * 0.5) {
      ctx.strokeStyle = outline; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
      ctx.beginPath();
      // 内侧眼睛（靠近车体中心）
      const inX = eyeXs[0], outX = eyeXs[1];
      ctx.moveTo(inX - f * 5, -34.5); ctx.lineTo(inX + f * 5, -36.5);
      ctx.moveTo(outX - f * 5, -36.5); ctx.lineTo(outX + f * 5, -34.5);
      ctx.stroke();
    }

    // 炮管（绕炮塔旋转）
    const ang = tk.aimAngle;
    ctx.save();
    ctx.translate(0, -38);
    ctx.rotate(ang);
    const rec = (tk.recoil || 0) * 7;
    ctx.fillStyle = '#3B4B63'; ctx.strokeStyle = outline; ctx.lineWidth = 3.2; ctx.lineJoin = 'round';
    roundRectPath(ctx, -rec - 2, -6.5, 48, 13, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#8397B2';
    roundRectPath(ctx, -rec + 2, -4.2, 39, 3.6, 1.8); ctx.fill();
    ctx.fillStyle = '#2B3A50';
    roundRectPath(ctx, -rec + 39.5, -8.6, 9.5, 17.2, 4.2); ctx.fill(); ctx.stroke();
    ctx.restore();

    // 炮塔
    const dg = ctx.createRadialGradient(-5, -44, 2, 0, -38, 18);
    dg.addColorStop(0, T.light); dg.addColorStop(0.55, T.main); dg.addColorStop(1, T.dark);
    ctx.fillStyle = dg; ctx.strokeStyle = outline; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.arc(0, -38, 16.5, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.42)';
    ctx.beginPath(); ctx.arc(-4.5, -43.5, 4.8, 0, TAU); ctx.fill();
    ctx.fillStyle = T.dark;
    ctx.beginPath(); ctx.arc(0, -38, 3.2, 0, TAU); ctx.fill();

    // 受击白闪
    if (tk.hitFlash > 0) {
      ctx.globalAlpha = Math.min(1, tk.hitFlash) * 0.72;
      ctx.fillStyle = '#fff';
      roundRectPath(ctx, -36, -56, 72, 56, 12); ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    if (!tk.alive) return;

    // 世界坐标 UI：血条 & 当前行动者力度条
    if (tk.state !== 'falling') {
      const hw = 64, hh = 7, hx = tk.x - hw / 2, hy = tk.y - 76;
      const ratio = clamp(tk.hp / (tk.hpMax || MAX_HP), 0, 1);
      ctx.save();
      ctx.fillStyle = 'rgba(10,28,50,.74)'; ctx.strokeStyle = 'rgba(255,255,255,.88)'; ctx.lineWidth = 1.8;
      roundRectPath(ctx, hx - 2, hy - 2, hw + 4, hh + 4, 6); ctx.fill(); ctx.stroke();
      if (ratio > 0) {
        ctx.fillStyle = ratio <= 0.3 ? '#FF5A4A' : T.main;
        roundRectPath(ctx, hx, hy, Math.max(4, hw * ratio), hh, 4); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.35)';
        roundRectPath(ctx, hx + 1, hy + 1, Math.max(3, hw * ratio - 2), 2.2, 1.2); ctx.fill();
      }
      ctx.restore();

      if (state === 'aiming' && tk.i === current) {
        const p = isAITank(tk) ? (ai ? ai.power : 0) : (charging ? chargePower : (inputMode === 'key' ? tk.keyPower : 0));
        const cx = tk.x, cy = tk.y - 38, R = 23;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(10,28,50,.28)'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
        if (p > 0.01) {
          ctx.strokeStyle = 'hsl(' + Math.round(lerp(140, 8, p)) + ', 92%, 54%)';
          ctx.lineWidth = 5.5;
          ctx.beginPath(); ctx.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(p, 0, 1)); ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  // 坦克上方的力量条：按住空格/左键蓄力时实时增长，满力闪烁
  function drawPowerGauge(tk) {
    const isAI = isAITank(tk);
    const p = isAI ? (ai ? ai.power : 0) : (charging ? chargePower : tk.keyPower);
    const active = isAI ? !!(ai && (ai.phase === 'aim' || ai.phase === 'hold')) : true;
    if (!active) return;
    const pct = Math.round(clamp(p, 0, 1) * 100);
    const bw = 150, bh = 18, bx = clamp(tk.x - bw / 2, 14, W - bw - 14), by = tk.y - 118;
    ctx.save();
    if (charging || (isAI && ai.phase === 'aim')) {
      const k = 1 + 0.03 * Math.sin(timeNow * 16);
      ctx.translate(bx + bw / 2, by + bh / 2); ctx.scale(k, k); ctx.translate(-(bx + bw / 2), -(by + bh / 2));
    }
    const hue = Math.round(lerp(140, 6, p));
    ctx.font = '900 15px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const label = pct >= 100 ? '力度 MAX!' : '力度 ' + pct + '%';
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(8,22,40,.9)'; ctx.lineJoin = 'round';
    ctx.strokeText(label, bx + bw / 2, by - 12);
    ctx.fillStyle = pct >= 100 ? '#FF5A3C' : 'hsl(' + hue + ',95%,62%)';
    ctx.fillText(label, bx + bw / 2, by - 12);
    ctx.fillStyle = 'rgba(8,22,40,.86)';
    roundRectPath(ctx, bx - 3, by - 3, bw + 6, bh + 6, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 2;
    roundRectPath(ctx, bx - 3, by - 3, bw + 6, bh + 6, 12); ctx.stroke();
    const fw = Math.max(0, bw * clamp(p, 0, 1));
    if (fw > 1) {
      ctx.save();
      roundRectPath(ctx, bx, by, bw, bh, 9); ctx.clip();
      const g = ctx.createLinearGradient(bx, 0, bx + bw, 0);
      g.addColorStop(0, '#4FD98A'); g.addColorStop(0.45, '#FFD23F'); g.addColorStop(0.78, '#FF8A3C'); g.addColorStop(1, '#FF3B30');
      ctx.fillStyle = g; ctx.fillRect(bx, by, fw, bh);
      ctx.fillStyle = 'rgba(255,255,255,.34)'; ctx.fillRect(bx, by + 2, fw, 4.5);
      ctx.fillStyle = 'rgba(0,0,0,.14)'; ctx.fillRect(bx, by + bh - 4, fw, 4);
      ctx.fillStyle = 'rgba(8,22,40,.42)';
      for (const k of [0.25, 0.5, 0.75]) ctx.fillRect(bx + bw * k - 1, by, 2, bh);
      if (p >= 0.999) {
        ctx.globalAlpha = 0.35 + 0.35 * Math.sin(timeNow * 20);
        ctx.fillStyle = '#fff'; ctx.fillRect(bx, by, bw, bh); ctx.globalAlpha = 1;
      }
      ctx.restore();
      ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(8,22,40,.9)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(bx + fw, by + bh / 2, 4.4, 0, TAU); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  function drawProjectile() {
    if (!projectile) return;
    const p = projectile;
    const sd = SHELLS[p.shell] || SHELLS.std;
    ctx.save();
    if (sd.id === 'drill') {
      // 钻地弹：旋转的青色钻头
      const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, 24);
      glow.addColorStop(0, 'rgba(140,235,255,.75)');
      glow.addColorStop(1, 'rgba(80,190,255,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(p.x, p.y, 24, 0, TAU); ctx.fill();
      ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.vy, p.vx));
      ctx.fillStyle = '#6FE3FF'; ctx.strokeStyle = '#123A52'; ctx.lineWidth = 2.4; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(14, 0); ctx.lineTo(2, -7.5); ctx.lineTo(-9, -7.5); ctx.lineTo(-9, 7.5); ctx.lineTo(2, 7.5);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(7, -3.6); ctx.lineTo(-5, -3.6); ctx.moveTo(10, 0.4); ctx.lineTo(-5, 0.4); ctx.moveTo(6, 4); ctx.lineTo(-5, 4);
      ctx.stroke();
      ctx.fillStyle = '#2C3B54';
      roundRectPath(ctx, -12.5, -6.5, 5, 13, 2); ctx.fill();
    } else if (sd.id === 'napalm') {
      // 燃烧弹：跳动的火球
      const pulse = 1 + 0.15 * Math.sin(timeNow * 18 + p.rot);
      const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, 32 * pulse);
      glow.addColorStop(0, 'rgba(255,220,90,.9)');
      glow.addColorStop(0.45, 'rgba(255,94,43,.6)');
      glow.addColorStop(1, 'rgba(255,60,20,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(p.x, p.y, 32 * pulse, 0, TAU); ctx.fill();
      ctx.translate(p.x, p.y);
      ctx.fillStyle = '#FF5E2B'; ctx.strokeStyle = '#8E2B12'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(0, 0, 10, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#FFE066';
      ctx.beginPath(); ctx.moveTo(0, -8); ctx.quadraticCurveTo(6, 0, 0, 8); ctx.quadraticCurveTo(-6, 0, 0, -8); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.beginPath(); ctx.arc(-3, -3.5, 2.4, 0, TAU); ctx.fill();
    } else if (sd.id === 'cluster') {
      // 集束弹：粉色弹体 + 三粒子弹标记
      const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, 27);
      glow.addColorStop(0, 'rgba(255,180,232,.8)');
      glow.addColorStop(1, 'rgba(255,120,210,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(p.x, p.y, 27, 0, TAU); ctx.fill();
      ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = '#FF8AD8'; ctx.strokeStyle = '#7A2E63'; ctx.lineWidth = 2.2;
      roundRectPath(ctx, -11, -8, 22, 16, 5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#FFF0A8'; ctx.beginPath(); ctx.arc(2, 0, 4, 0, TAU); ctx.fill();
      for (const d of [-6, 0, 6]) { ctx.fillStyle = '#FFC93C'; ctx.beginPath(); ctx.arc(-4 + d * 0.4, d, 1.6, 0, TAU); ctx.fill(); }
    } else if (sd.id === 'he') {
      // 高爆弹：更大、带橙红光晕
      const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, 30);
      glow.addColorStop(0, 'rgba(255,170,90,.8)');
      glow.addColorStop(1, 'rgba(255,90,40,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(p.x, p.y, 30, 0, TAU); ctx.fill();
      ctx.translate(p.x, p.y); ctx.rotate(p.rot * 0.6);
      ctx.fillStyle = '#3A2A2A'; ctx.strokeStyle = '#1A0E0E'; ctx.lineWidth = 2.8;
      ctx.beginPath(); ctx.arc(0, 0, 12, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#FF7A4A';
      ctx.beginPath(); ctx.arc(0, 0, 12, -0.5, 0.5); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#FFE066'; ctx.beginPath(); ctx.arc(0, 0, 4.2, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.65)'; ctx.beginPath(); ctx.arc(-4, -4.5, 2.6, 0, TAU); ctx.fill();
    } else {
      const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, 26);
      glow.addColorStop(0, 'rgba(255,220,120,.75)');
      glow.addColorStop(1, 'rgba(255,180,60,0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(p.x, p.y, 26, 0, TAU); ctx.fill();
      ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = '#2A3142'; ctx.strokeStyle = '#131A28'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.arc(0, 0, 9.5, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.beginPath(); ctx.arc(-3, -3.2, 2.8, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,180,80,.8)';
      ctx.beginPath(); ctx.arc(3.5, 3.2, 1.8, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  function drawParticles() {
    // 非叠加层
    for (const p of particles) {
      if (p.type === 'fire' || p.type === 'spark' || p.type === 'flash' || p.type === 'ring' || p.type === 'ripple') continue;
      const k = clamp(p.life / p.maxLife, 0, 1);
      if (p.type === 'blastWave') {
        // 不规则弹坑冲击波轮廓：深色描边 + 亮色主线，保证在天空/爆炸闪光上都看得清
        const prog = clamp((p.age || 0) / 0.42, 0, 1);
        const sc = 0.22 + 0.78 * easeOutCubic(prog);
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.globalAlpha = (1 - prog) * 0.75;
        ctx.strokeStyle = 'rgba(12,32,56,.8)'; ctx.lineWidth = 10 - 4.5 * prog;
        shapePath(p.shape, sc); ctx.stroke();
        ctx.globalAlpha = (1 - prog) * 0.95;
        ctx.strokeStyle = p.color; ctx.lineWidth = 5.5 - 2.5 * prog;
        shapePath(p.shape, sc); ctx.stroke();
        ctx.globalAlpha = (1 - prog) * 0.22;
        ctx.fillStyle = p.color;
        shapePath(p.shape, sc); ctx.fill();
        ctx.restore();
        continue;
      }
      if (p.type === 'smoke') {
        ctx.globalAlpha = k * 0.55;
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
      } else if (p.type === 'debris') {
        ctx.globalAlpha = Math.min(1, k * 2.2);
        ctx.save();
        ctx.translate(p.x, p.y); ctx.rotate(p.rot || 0);
        ctx.fillStyle = p.color; ctx.strokeStyle = 'rgba(20,30,45,.45)'; ctx.lineWidth = 1.5;
        roundRectPath(ctx, -p.size / 2, -p.size * 0.32, p.size, p.size * 0.64, 2); ctx.fill(); ctx.stroke();
        ctx.restore();
      } else if (p.type === 'drop') {
        ctx.globalAlpha = Math.min(1, k * 2) * 0.9;
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
      } else if (p.type === 'confetti') {
        ctx.globalAlpha = Math.min(1, k * 2.5);
        ctx.save();
        ctx.translate(p.x, p.y); ctx.rotate(p.rot || 0);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size * 0.32, p.size, p.size * 0.64);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    // 叠加发光层
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      const k = clamp(p.life / p.maxLife, 0, 1);
      if (p.type === 'fire') {
        ctx.globalAlpha = k * 0.95;
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(0.5, p.size * (0.45 + 0.55 * k)), 0, TAU); ctx.fill();
      } else if (p.type === 'spark') {
        ctx.globalAlpha = k;
        ctx.strokeStyle = p.color; ctx.lineWidth = p.size || 2; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03); ctx.stroke();
      } else if (p.type === 'flash') {
        const r = p.size * (1.15 - 0.35 * k);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        g.addColorStop(0, 'rgba(255,255,255,.95)');
        g.addColorStop(0.35, p.color || '#FFD66B');
        g.addColorStop(1, 'rgba(255,180,60,0)');
        ctx.globalAlpha = k;
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
      } else if (p.type === 'ring') {
        ctx.globalAlpha = k * 0.8;
        ctx.strokeStyle = p.color; ctx.lineWidth = 3 + 4 * k;
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1, p.size), 0, TAU); ctx.stroke();
      } else if (p.type === 'ripple') {
        ctx.globalAlpha = k * 0.75;
        ctx.strokeStyle = p.color; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, Math.max(1, p.size), Math.max(1, p.size * 0.28), 0, 0, TAU); ctx.stroke();
      }
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function drawFloatTexts() {
    for (const t of floatTexts) {
      const k = t.life / t.maxLife;
      const a = k > 0.75 ? (1 - k) / 0.25 : Math.min(1, k / 0.35);
      const pop = k > 0.8 ? lerp(1.35, 1, (1 - k) / 0.2) : 1;
      ctx.save();
      ctx.globalAlpha = clamp(a, 0, 1);
      ctx.font = '900 ' + Math.round(t.size * pop) + 'px ' + FONT;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(11,30,52,.92)';
      ctx.lineWidth = Math.max(5, t.size * 0.26);
      ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }
  }

  // ============================================================
  // 16. 主渲染
  // ============================================================
  function draw() {
    ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0);
    ctx.clearRect(0, 0, W, H);

    drawSky();

    ctx.save();
    if (shake > 0.25) ctx.translate(vrand(-1, 1) * shake * 0.55, vrand(-1, 1) * shake * 0.55);

    drawBackdrop();

    // 当前行动者脚下的光环（画在方块之上、坦克之下）
    if (state === 'aiming' && tanks[current] && tanks[current].alive && tanks[current].state === 'grounded') {
      const tk = tanks[current], T = TEAM[tk.i];
      const pul = 0.5 + 0.5 * Math.sin(timeNow * 5);
      ctx.save();
      ctx.strokeStyle = T.light;
      ctx.globalAlpha = 0.5 + 0.35 * pul;
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(tk.x, tk.y + 2, 42 + pul * 4, 8 + pul * 1.5, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }

    for (const b of blocks) if (b.state !== 'falling') drawBlock(b);
    if (state === 'aiming' && tanks[current]) drawMoveRange(tanks[current]);
    drawPreview();
    for (const tk of tanks) drawTank(tk);
    if (state === 'aiming' && tanks[current] && tanks[current].alive && tanks[current].state === 'grounded') drawPowerGauge(tanks[current]);
    for (const b of blocks) if (b.state === 'falling') drawBlock(b);
    if (projectile) drawProjectile();

    drawParticles();
    drawFloatTexts();
    ctx.restore();
  }

  // ============================================================
  // 16.5 联机同步内核（锁步 / lockstep）
  // ------------------------------------------------------------
  // 原理：两端跑同一套确定性代码，网络只传"指令"（角度、力度、炮弹、移动），
  // 不传状态。指令进入队列后，在物理步边界统一应用，两端执行序列完全相同。
  // 因此两端战果必然一致，带宽极低（一条指令几十字节）。
  // ============================================================
  let tick = 0;                 // 物理步计数（同步锚点）
  let _cmdQueue = [];           // 待应用指令队列
  let _netRole = 'local';       // 'local' | 'host' | 'guest'
  let _netTurnOwner = -1;       // 联机时本机控制的坦克编号
  let _desyncCount = 0;         // 不同步检出次数
  let _hashHistory = [];        // 近期状态哈希（排查用）

  // 指令序列化：只保留影响战局的最小字段
  // 移动采用「绝对位置」传输：本机实时行走的结果直接带给对端，
  // 避免两端因步进细分不同而产生位置漂移（移动是玩家意图的一部分）
  function encodeCmd(cmd) {
    return JSON.stringify({
      t: tick, p: cmd.player,
      a: Math.round(cmd.theta * 100) / 100,   // 角度（0.01° 精度，肉眼无差）
      w: Math.round(cmd.power * 1000) / 1000, // 力度（0.001 精度）
      s: cmd.shell,                           // 炮弹
      x: Math.round(cmd.x * 100) / 100,
      y: Math.round(cmd.y * 100) / 100,
      f: Math.round(cmd.fuel)
    });
  }
  function decodeCmd(str) {
    const o = JSON.parse(str);
    return {
      tick: o.t, player: o.p, theta: o.a, power: o.w, shell: o.s,
      x: o.x, y: o.y, fuel: o.f
    };
  }

  // 入队：本机操作与网络指令走同一条路径，保证两端等价
  function enqueueCmd(cmd) {
    _cmdQueue.push(cmd);
    return cmd;
  }

  // 步边界统一应用：把角度/力度/炮弹/移动一次性落到当前坦克上，然后开火
  function drainCommands() {
    // FIFO 顺序应用：一回合只有一条指令，顺序即因果
    const batch = _cmdQueue;
    _cmdQueue = [];
    for (const cmd of batch) applyCmd(cmd);
  }

  function applyCmd(cmd) {
    if (state !== 'aiming') return false;
    const tk = tanks[cmd.player];
    if (!tk || !tk.alive) return false;
    // 同步位置（本机实时行走的结果）：两端落到同一坐标，物理才一致
    if (cmd.x !== undefined && isFinite(cmd.x)) {
      tk.x = cmd.x;
      if (cmd.y !== undefined && isFinite(cmd.y)) tk.y = cmd.y;
      if (cmd.fuel !== undefined && isFinite(cmd.fuel)) tk.moveFuel = Math.max(0, cmd.fuel);
    }
    if (cmd.shell && canUseShell(tk, cmd.shell)) tk.shell = cmd.shell;
    tk.theta = clamp(cmd.theta * DEG, AIM_MIN, AIM_MAX);
    fireShot(tk, cmd.power);
    return true;
  }

  // 状态哈希：把影响战局的量量化成字符串，再折叠成 32 位整数
  // 用途：两端每 N 步比对一次，不一致就报警（开发期诊断 + 联机防漂移）
  // 注意：不含 tick（tick 随墙钟增长，两端采样时刻不同会造成假报警）；
  //      改用 round/turnPos/current 作为"逻辑进度"标识。
  function stateHash() {
    const parts = [round, state, current, turnPos, Math.round(wind)];
    for (const tk of tanks) {
      parts.push(tk.i, Math.round(tk.x), Math.round(tk.y), tk.hp, tk.alive ? 1 : 0, tk.state,
        Math.round(tk.theta * 100), tk.moveFuel | 0, tk.ammo.he, tk.ammo.drill, tk.ammo.napalm, tk.ammo.cluster);
    }
    for (const b of blocks) parts.push(Math.round(b.cx), Math.round(b.cy), Math.round(b.hp), b.state);
    if (projectile) parts.push(Math.round(projectile.x), Math.round(projectile.y), Math.round(projectile.vx), Math.round(projectile.vy));
    parts.push(burnZones.length, pendingExplosions.length);
    const s = parts.join(',');
    // FNV-1a 32bit
    let h = 0x811C9DC5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }

  // 联机：记录本机角色（'host' 房主 / 'guest' 客机 / 'local' 单机）
  function setNetRole(role, turnOwner) {
    _netRole = role;
    _netTurnOwner = turnOwner === undefined ? -1 : turnOwner;
    return _netRole;
  }

  // ============================================================
  // 16.6 联机客户端（WebSocket 房间 + 指令收发）
  // ============================================================
  const Net = {
    ws: null,
    room: '',
    seat: -1,
    seed: 0,
    mode: 'duo',
    difficulty: 'normal',
    mapChoice: 'random',
    connected: false,
    peerReady: false,
    wantReconnect: false,
    pingTimer: 0
  };

  function netEl(id) { return $(id); }

  function netStatus(text, cls) {
    const el = netEl('netStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'net-status' + (cls ? ' ' + cls : '');
  }

  function netShowRoom(code, hint) {
    const box = netEl('netRoomBox');
    if (!box) return;
    if (!code) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    netEl('netRoomCode').textContent = code;
    if (hint) netEl('netRoomHint').textContent = hint;
  }

  function netDefaultUrl() {
    // 若页面本身就是服务器下发的（http://host:8787），直接连同源 ws
    try {
      if (location.protocol === 'http:' || location.protocol === 'https:') {
        return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
      }
    } catch (e) {}
    return 'ws://127.0.0.1:8787';
  }

  function netServerUrl() {
    const inp = netEl('netServerInput');
    const v = inp && inp.value ? inp.value.trim() : '';
    return v || netDefaultUrl();
  }

  function netClose() {
    Net.wantReconnect = false;
    if (Net.ws) {
      try { Net.ws.onclose = null; Net.ws.close(); } catch (e) {}
      Net.ws = null;
    }
    Net.connected = false;
    Net.peerReady = false;
  }

  function netSend(obj) {
    if (!Net.ws || Net.ws.readyState !== 1) return false;
    try { Net.ws.send(JSON.stringify(obj)); return true; } catch (e) { return false; }
  }

  // 建立连接（返回 Promise，连上才 resolve）
  function netConnect() {
    return new Promise((resolve, reject) => {
      netClose();
      const url = netServerUrl();
      let ws;
      try { ws = new WebSocket(url); } catch (e) { reject(new Error('地址无效：' + url)); return; }
      Net.ws = ws;
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        netClose();
        reject(new Error('连接超时，请检查服务器地址与网络'));
      }, 6000);

      ws.onopen = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        Net.connected = true;
        resolve();
      };
      ws.onerror = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(new Error('连接失败，请检查服务器是否已启动'));
      };
      ws.onclose = () => {
        Net.connected = false;
        if (!done) { done = true; clearTimeout(timer); reject(new Error('连接已断开')); return; }
        if (Net.wantReconnect) {
          netStatus('与服务器的连接已断开', 'err');
          netShowRoom('', '');
        }
      };
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        netHandle(msg);
      };
    });
  }

  function netHandle(msg) {
    switch (msg.t) {
      case 'created':
        Net.room = msg.room; Net.seat = msg.seat; Net.seed = msg.seed;
        Net.mode = msg.mode || 'duo';
        Net.difficulty = msg.difficulty || 'normal';
        Net.mapChoice = msg.map || 'random';
        Net.peerReady = false;
        netShowRoom(msg.room, '把房间号告诉对手，让他输入后点「加入房间」');
        netStatus('房间已创建，等待对手加入…', 'ok');
        break;
      case 'joined':
        Net.room = msg.room; Net.seat = msg.seat; Net.seed = msg.seed;
        Net.mode = msg.mode || 'duo';
        Net.difficulty = msg.difficulty || 'normal';
        Net.mapChoice = msg.map || 'random';
        Net.peerReady = true;
        netShowRoom(msg.room, '已加入房间，等待房主开始…');
        netStatus('已加入房间 ' + msg.room + '，等待房主开始…', 'ok');
        break;
      case 'peer':
        Net.peerReady = true;
        netStatus('对手已加入，正在开局…', 'ok');
        // 房主自动开局
        netSend({ t: 'start' });
        break;
      case 'start':
        // 两端收到同一份种子与配置，同时进入对局
        Net.seed = msg.seed;
        Net.mode = msg.mode || 'duo';
        Net.difficulty = msg.difficulty || 'normal';
        Net.mapChoice = msg.map || 'random';
        Net.wantReconnect = true;
        netStartMatch();
        break;
      case 'cmd':
        if (msg.cmd) {
          // 服务器原样转发的是 encodeCmd 产出的字符串，这里解码后入队
          const c = (typeof msg.cmd === 'string') ? decodeCmd(msg.cmd) : {
            tick: tick, player: msg.cmd.p, theta: msg.cmd.a, power: msg.cmd.w,
            shell: msg.cmd.s, x: msg.cmd.x, y: msg.cmd.y, fuel: msg.cmd.f
          };
          enqueueCmd(c);
        }
        break;
      case 'peerLeft':
        Net.peerReady = false;
        if (state === 'aiming' || state === 'flying' || state === 'settling') {
          // 对手掉线：立即暂停并弹出遮罩，避免玩家卡在"等待对手"无法操作
          if (!paused) togglePause(true);
          $('pauseSub').textContent = '对手已离开房间，本局无法继续';
          netStatus('对手已离开房间', 'err');
        } else {
          netStatus('对手已离开房间', 'err');
          netShowRoom(Net.room, '等待新对手加入…');
        }
        break;
      case 'rematchWait':
        netStatus('已请求再来一局，等待对手确认…', 'ok');
        break;
      case 'error':
        netStatus(msg.msg || '服务器返回错误', 'err');
        break;
      case 'pong':
        break;
      default: break;
    }
  }

  // 由服务器下发的种子 + 角色开始一局联机对战
  function netStartMatch() {
    setSeed(Net.seed);
    setNetRole(Net.seat === 0 ? 'host' : 'guest', Net.seat);
    mode = 'duo';
    duoAI = false;
    mapChoice = Net.mapChoice || 'random';
    startMatch('duo', Net.difficulty || 'normal', 1);
    paused = false;
    netStatus('对局进行中 · 房间 ' + Net.room + ' · 你是' + (Net.seat === 0 ? '玩家 1' : '玩家 2'), 'ok');
  }

  // 本机开火：本地执行 + 广播给对手（对端走同一套 applyCmd）
  function netFireLocal(tk, power) {
    if (_netRole !== 'host' && _netRole !== 'guest') return false;
    const cmd = {
      tick: tick,
      player: tk.i,
      theta: tk.theta / DEG,
      power: clamp(power, 0.08, 1),
      shell: tk.shell,
      x: tk.x, y: tk.y, fuel: tk.moveFuel
    };
    // 先编码再解码，本地与对端使用同一份量化后的数值，
    // 否则本机用原始浮点、对端用四舍五入值，会产生细微漂移
    const wire = encodeCmd(cmd);
    enqueueCmd(decodeCmd(wire));
    netSend({ t: 'cmd', cmd: wire });
    return true;
  }

  function netIsActive() { return _netRole === 'host' || _netRole === 'guest'; }

  // ============================================================
  // 17. 更新循环
  // ============================================================
  function updateTankCosmetics(dt) {
    for (const tk of tanks) {
      tk.recoil = Math.max(0, tk.recoil - dt * 5.2);
      tk.hitFlash = Math.max(0, tk.hitFlash - dt * 4.5);
      tk.squash = Math.max(0, tk.squash - dt * 5);
      if (tk.spawnT < 1) tk.spawnT = Math.min(1, tk.spawnT + dt / 0.42);
      tk.aimAngle = thetaToAngle(tk);
      if (tk.alive && tk.hp > 0 && tk.hp < (tk.hpMax || MAX_HP) * 0.5) {
        tk.smokeTimer -= dt;
        if (tk.smokeTimer <= 0) { tk.smokeTimer = vrand(0.16, 0.3); spawnDamageSmoke(tk); }
      }
    }
    for (const b of blocks) {
      if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt * 4.5);
      if (b.shake > 0) b.shake = Math.max(0, b.shake - dt * 42);
    }
  }

  function update(dt) {
    // 联机锁步：所有玩家指令都在步边界统一应用，保证两端时序完全一致
    // 只在 aiming 阶段消费：若对端开局 intro 还没走完，指令先留在队列里等着，
    // 否则会被 applyCmd 直接丢弃，导致这一炮永远打不出来
    if (_cmdQueue.length && state === 'aiming') drainCommands();
    tick++;
    timeNow += dt;
    updateSkyDecor(dt);
    updateParticles(dt);
    shake *= Math.exp(-dt * 6.5);
    if (shake < 0.15) shake = 0;

    updateTankCosmetics(dt);
    updateBurnZones(dt);
    // 燃烧伤害可能在瞄准阶段击毁当前行动者，立即结束其回合
    if (state === 'aiming' && (!tanks[current] || !tanks[current].alive)) resolveTurn();
    for (const tk of tanks) tk.moving = 0;

    if (state === 'intro') {
      introTimer -= dt;
      if (introTimer <= 0) beginTurn(startingPlayer);
    } else if (state === 'aiming') {
      if (charging && isHumanTurn()) {
        chargePower = Math.min(1, chargePower + dt / CHARGE_TIME);
        if (chargePower >= 1) stopChargeSound();
      }
      updateTankMovement(dt);
      if (isAITurn()) updateAI(dt);
      if (state === 'aiming') updatePreview();
    } else if (state === 'flying') {
      updateProjectile(dt);
    } else if (state === 'settling') {
      updateWorld(dt);
      if (state === 'settling') {
        if (anyWorldActivity()) settleTime = 0;
        else {
          settleTime += dt;
          if (settleTime >= 0.62) resolveTurn();
        }
      }
    } else if (state === 'switching') {
      updateWorld(dt);
      stateTimer -= dt;
      if (stateTimer <= 0 && !anyWorldActivity()) {
        const p = turnQueue[turnPos];
        if (!tanks[p] || !tanks[p].alive || tanks[p].state === 'dead') resolveTurn();
        else beginTurn(p);
      }
    } else if (state === 'roundEnd') {
      updateWorld(dt);
      stateTimer -= dt;
      if (stateTimer <= 0) {
        if (matchDone()) endMatch();
        else startRound(round + 1);
      }
    } else if (state === 'menu' || state === 'matchEnd') {
      // 场景保持静止，粒子（彩带等）继续飘落
    }
  }

  function frame(now) {
    if (!lastFrame) lastFrame = now;
    let raw = (now - lastFrame) / 1000;
    lastFrame = now;
    if (raw > 0.25) raw = 0.25;
    if (raw < 0) raw = 0;
    if (!paused) {
      // 固定步长累加：物理以 1/120s 的恒定步长推进，
      // 帧率高低只影响画面刷新次数，不影响物理结果（锁步同步的前提）
      _acc += raw;
      let guard = 0;
      while (_acc >= FIXED_DT && guard++ < 8) { update(FIXED_DT); _acc -= FIXED_DT; }
      if (guard >= 8) _acc = 0; // 极端卡顿后丢弃积压，避免追帧雪崩
    }
    draw();
    updateBottomBar();
    requestAnimationFrame(frame);
  }

  // ============================================================
  // 18. 缩放 & 初始化
  // ============================================================
  function resizeStage() {
    const pad = Math.min(window.innerWidth, window.innerHeight) < 520 ? 6 : 18;
    const s = Math.min((window.innerWidth - pad * 2) / W, (window.innerHeight - pad * 2) / H);
    stage.style.transform = 'translate(-50%, -50%) scale(' + Math.max(0.2, s) + ')';
  }

  function toggleSound() {
    Sfx.unlock();
    Sfx.setMuted(!Sfx.muted);
    try { localStorage.setItem('tinTanksMuted', Sfx.muted ? '1' : '0'); } catch (e) {}
    updateSoundBtn();
    if (!Sfx.muted) Sfx.click();
  }

  function bindEvents() {
    window.addEventListener('resize', resizeStage);
    window.addEventListener('orientationchange', () => setTimeout(resizeStage, 120));

    // 画布输入
    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('lostpointercapture', (e) => { if (pointerId === e.pointerId) cancelCharge(); });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', () => { keysDown.clear(); moveBtnDir = 0; if (charging && pointerId === null) cancelCharge(); });

    // 移动按钮（按住持续移动）
    const bindHold = (btn, dir) => {
      if (!btn) return;
      const down = (e) => {
        if (paused || state !== 'aiming' || !isHumanTurn()) return;
        e.preventDefault();
        moveBtnDir = dir;
        try { btn.setPointerCapture(e.pointerId); } catch (err) {}
        if (!charging) inputMode = 'key';
      };
      const up = () => { if (moveBtnDir === dir) moveBtnDir = 0; };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('lostpointercapture', up);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    bindHold(moveLeftBtn, -1);
    bindHold(moveRightBtn, 1);

    // 炮弹切换
    if (shellBar) {
      shellBar.addEventListener('click', (e) => {
        const btn = e.target.closest('.shell-btn');
        if (!btn) return;
        selectShell(btn.dataset.shell);
      });
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state !== 'menu' && state !== 'matchEnd' && !paused) togglePause(true);
    });

    // 菜单选择
    $('modeSeg').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      mode = btn.dataset.mode;
      for (const b of $('modeSeg').querySelectorAll('.seg-btn')) b.classList.toggle('selected', b === btn);
      diffGroup.classList.toggle('hidden', mode !== 'single' && !(mode === 'duo' && duoAI));
      const so = $('singleOpts'); if (so) so.classList.toggle('hidden', mode !== 'single');
      const duoOpts = $('duoOpts'); if (duoOpts) duoOpts.classList.toggle('hidden', mode !== 'duo');
      const netOpts = $('netOpts'); if (netOpts) netOpts.classList.toggle('hidden', mode !== 'net');
      const mapOpt = $('mapSeg');
      if (mapOpt && mapOpt.parentElement) mapOpt.parentElement.classList.toggle('hidden', mode === 'net');
      // 联机由房间流程驱动开局，隐藏"开始对战"按钮避免误触
      const sb = $('startBtn'); if (sb) sb.classList.toggle('hidden', mode === 'net');
      Sfx.unlock(); Sfx.click();
    });

    // ---- 联机面板 ----
    const netServerInput = $('netServerInput');
    if (netServerInput) netServerInput.placeholder = netDefaultUrl();
    const netCreateBtn = $('netCreateBtn');
    if (netCreateBtn) netCreateBtn.addEventListener('click', async () => {
      Sfx.unlock(); Sfx.click();
      netStatus('正在连接服务器…');
      try {
        await netConnect();
        Net.wantReconnect = true;
        Net.mapChoice = mapChoice;
        netSend({ t: 'create', mode: 'duo', difficulty: difficulty, map: mapChoice });
        netStatus('已连接，正在创建房间…', 'ok');
      } catch (e) {
        netStatus(e.message || '连接失败', 'err');
      }
    });
    const netJoinBtn = $('netJoinBtn');
    if (netJoinBtn) netJoinBtn.addEventListener('click', async () => {
      Sfx.unlock(); Sfx.click();
      const code = ($('netCodeInput').value || '').toUpperCase().trim();
      if (code.length < 4) { netStatus('请输入 4 位房间号', 'err'); return; }
      netStatus('正在连接服务器…');
      try {
        await netConnect();
        Net.wantReconnect = true;
        netSend({ t: 'join', room: code });
        netStatus('已连接，正在加入房间…', 'ok');
      } catch (e) {
        netStatus(e.message || '连接失败', 'err');
      }
    });
    const netCodeInput = $('netCodeInput');
    if (netCodeInput) netCodeInput.addEventListener('input', () => {
      netCodeInput.value = netCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    });
    const duoAISeg = $('duoAISeg');
    if (duoAISeg) duoAISeg.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      duoAI = btn.dataset.duoai === '1';
      for (const b of duoAISeg.querySelectorAll('.seg-btn')) b.classList.toggle('selected', b === btn);
      diffGroup.classList.toggle('hidden', mode !== 'single' && !duoAI);
      Sfx.unlock(); Sfx.click();
    });
    const mapSeg = $('mapSeg');
    if (mapSeg) mapSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      mapChoice = btn.dataset.map || 'random';
      for (const b of mapSeg.querySelectorAll('.seg-btn')) b.classList.toggle('selected', b === btn);
      Sfx.unlock(); Sfx.click();
    });
    const foeSeg = $('foeSeg');
    if (foeSeg) foeSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      opponentCount = clamp(Number(btn.dataset.foes) || 1, 1, 3);
      for (const b of foeSeg.querySelectorAll('.seg-btn')) b.classList.toggle('selected', b === btn);
      Sfx.unlock(); Sfx.click();
    });
    $('diffSeg').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      difficulty = btn.dataset.diff;
      for (const b of $('diffSeg').querySelectorAll('.seg-btn')) b.classList.toggle('selected', b === btn);
      Sfx.unlock(); Sfx.click();
    });

    $('startBtn').addEventListener('click', () => {
      Sfx.unlock(); Sfx.click();
      // 联机模式由房间流程驱动开局，这里不直接开本地对局
      if (mode === 'net') {
        if (!Net.connected) netStatus('请先创建或加入房间', 'err');
        return;
      }
      startMatch(mode, difficulty, opponentCount);
    });
    $('againBtn').addEventListener('click', () => {
      Sfx.unlock(); Sfx.click();
      if (netIsActive()) {
        // 联机再来一局：请求服务器重开（双方都确认后才开始）
        netSend({ t: 'rematch' });
        netStatus('已请求再来一局，等待对手确认…', 'ok');
        return;
      }
      startMatch(mode, difficulty, opponentCount);
    });
    $('menuBtn').addEventListener('click', () => { Sfx.click(); goMenu(); });

    pauseBtn.addEventListener('click', () => { Sfx.click(); togglePause(); });
    $('resumeBtn').addEventListener('click', () => { Sfx.click(); togglePause(false); });
    $('restartBtn').addEventListener('click', () => {
      Sfx.click(); pauseOverlay.classList.add('hidden'); paused = false;
      // 联机不能单方面重开（会与对手失步），改为退回菜单重新组房
      if (netIsActive()) { goMenu(); return; }
      startMatch(mode, difficulty, opponentCount);
    });
    $('quitBtn').addEventListener('click', () => { Sfx.click(); paused = false; pauseOverlay.classList.add('hidden'); goMenu(); });
    soundBtn.addEventListener('click', toggleSound);
  }

  function init() {
    pauseBtn.innerHTML = ICON_PAUSE;
    updateSoundBtn();
    try { usedTouch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); } catch (e) {}
    initSkyDecor();
    bindEvents();
    resizeStage();
    startAttract();
    requestAnimationFrame(frame);
  }

  // 调试 / 自动化测试接口（不影响正常游戏）
  window.__tinTanks = {
    snapshot() {
      return {
        state, paused, mode, difficulty, round, current, opponentCount,
        mapChoice, duoAI, seed: getSeed(),
        turnQueue: turnQueue.slice(), turnPos,
        wind: Math.round(wind), windLevel: windLevel(), windText: windText(),
        charging, chargePower: Math.round(chargePower * 1000) / 1000,
        lives: lives.slice(),
        burnZones: burnZones.length,
        tanks: tanks.map((t) => ({
          i: t.i, x: Math.round(t.x), y: Math.round(t.y), hp: t.hp, hpMax: t.hpMax, alive: t.alive, state: t.state,
          theta: t.theta / DEG, deathCause: t.deathCause, shell: t.shell,
          ammo: { he: t.ammo.he, drill: t.ammo.drill, napalm: t.ammo.napalm, cluster: t.ammo.cluster }, moveFuel: Math.round(t.moveFuel)
        })),
        blockCount: blocks.length,
        falling: blocks.filter((b) => b.state === 'falling').length,
        pendingExplosions: pendingExplosions.length,
        projectile: projectile ? { x: Math.round(projectile.x), y: Math.round(projectile.y), owner: projectile.owner, shell: projectile.shell, pierceLeft: projectile.pierceLeft, passed: projectile.passed.size } : null,
        ai: ai ? { active: ai.active, phase: ai.phase, power: ai.power, theta: ai.plan.theta / DEG, targetPower: ai.plan.power, move: ai.plan.move || 0, shell: ai.plan.shell || 'std' } : null,
        stats: JSON.parse(JSON.stringify(stats)),
        map: layout ? layout.name : null
      };
    },
    fire(thetaDeg, power, shellId) {
      if (state !== 'aiming') return false;
      const tk = tanks[current];
      if (shellId) {
        if (!canUseShell(tk, shellId)) return false;
        tk.shell = shellId;
      }
      tk.theta = clamp(thetaDeg * DEG, AIM_MIN, AIM_MAX);
      // 联机时走与真实输入相同的路径（本地入队 + 广播），否则测试会绕开网络
      if (!netFireLocal(tk, power)) fireShot(tk, power);
      return true;
    },
    // 调试用：直接设定本回合风力加速度（px/s²，正右负左）
    setWind(v) {
      wind = clamp(Number(v) || 0, -WIND_MAX, WIND_MAX);
      updateHUD();
      return wind;
    },
    aim(thetaDeg) {
      if (state !== 'aiming') return false;
      tanks[current].theta = clamp(thetaDeg * DEG, AIM_MIN, AIM_MAX);
      return true;
    },
    selectShell(id) {
      return selectShell(id);
    },
    // 调试用：按可行走规则把当前坦克移动 dx 像素
    move(dx) {
      if (state !== 'aiming') return null;
      const tk = tanks[current];
      const dir = Math.sign(dx);
      let moved = 0;
      for (let d = 2; d <= Math.abs(dx); d += 2) {
        if (tk.moveFuel <= 0) break;
        const nx = tk.x + dir * 2;
        const ny = standPoseAt(tk, nx, tk.y);
        if (ny === null) break;
        tk.x = nx; tk.y = ny; tk.moveFuel = Math.max(0, tk.moveFuel - 2); moved += 2;
      }
      return { x: tk.x, moved, moveFuel: tk.moveFuel };
    },
    walkBounds() {
      if (state !== 'aiming') return null;
      const tk = tanks[current];
      return walkBounds(tk, tk.moveFuel);
    },
    // 调试用：预演某点某力度某炮弹的弹坑（不改变世界）
    probeBlast(x, y, power, shellId) {
      const sd = SHELLS[shellId] || SHELLS.std;
      const shape = makeBlastShape(x, y, power, sd);
      const hit = [];
      for (const b of blocks) {
        if (isFixedType(b.type)) continue;
        if (shapeRatio(shape, b.cx, b.cy) <= blockToughness(b.type)) hit.push(b.type + '@' + Math.round(b.cx) + ',' + Math.round(b.cy));
      }
      return { R: Math.round(shape.R), sx: shape.sx, sy: shape.sy, radii: Array.from(shape.radii).map((v) => Math.round(v)), blocks: hit };
    },
    // 调试用：直接在指定点引爆（不消耗弹药，用于验证坍塌/坠落）
    blast(x, y, power, shellId) {
      doExplosion(x, y, { shell: shellId || 'std', power: power === undefined ? 1 : power, source: 0 });
      return { blocks: blocks.length };
    },
    dumpBlocks() {
      return blocks.map((b) => ({ t: b.type, x: Math.round(b.x), y: Math.round(b.y), w: b.w, h: b.h, cx: Math.round(b.cx), cy: Math.round(b.cy), hp: Math.round(b.hp), max: b.maxHp, st: b.state, vy: Math.round(b.vy) }));
    },
    suggest(diff) {
      if (state !== 'aiming') return null;
      const me = tanks[current];
      const foes = tanks.filter((t) => t.alive && t.i !== me.i);
      if (!foes.length) return null;
      foes.sort((a, b) => Math.abs(a.x - me.x) - Math.abs(b.x - me.x));
      const p = chooseAIShot(me, foes[0], diff || 'hard');
      return { thetaDeg: p.theta / DEG, power: p.power, move: p.move || 0, shell: p.shell || 'std' };
    },
    // 调试 / 联机用：设置随机种子（同一 seed + 同一操作序列 ⇒ 同一战果）
    setSeed(s) {
      return setSeed(s);
    },
    getSeed() { return getSeed(); },
    // 联机 / 诊断：当前物理步与状态哈希
    stateHash() { return stateHash(); },
    tick() { return tick; },
    // 联机：设置本机角色（host / guest / local）与本机控制的坦克编号
    setNetRole(role, turnOwner) { return setNetRole(role, turnOwner); },
    // 联机：房间操作（自动化测试用；界面走菜单按钮）
    async netCreate(serverUrl) {
      const inp = $('netServerInput');
      if (inp && serverUrl) inp.value = serverUrl;
      await netConnect();
      Net.wantReconnect = true;
      Net.mapChoice = mapChoice;
      netSend({ t: 'create', mode: 'duo', difficulty: difficulty, map: mapChoice });
      return true;
    },
    async netJoin(code, serverUrl) {
      const inp = $('netServerInput');
      if (inp && serverUrl) inp.value = serverUrl;
      await netConnect();
      Net.wantReconnect = true;
      netSend({ t: 'join', room: String(code || '').toUpperCase().trim() });
      return true;
    },
    netInfo() {
      return {
        room: Net.room, seat: Net.seat, seed: Net.seed, connected: Net.connected,
        peerReady: Net.peerReady, role: _netRole, turnOwner: _netTurnOwner,
        status: ($('netStatus') || {}).textContent || ''
      };
    },
    // 联机：请求再来一局（与结算屏"再来一局"按钮同一路径）
    netRematch() {
      if (!netIsActive()) return false;
      netSend({ t: 'rematch' });
      return true;
    },
    // 联机：下发网络指令（与 encodeCmd/decodeCmd 配对）
    pushCmd(str) {
      const cmd = typeof str === 'string' ? decodeCmd(str) : str;
      return enqueueCmd(cmd);
    },
    encodeCmd(cmd) { return encodeCmd(cmd); },
    // 联机：排队中的指令数（用于等待对手时判断）
    pendingCmds() { return _cmdQueue.length; },
    // 调试用：设置对手数量并重开一局（仅单人模式）
    setMatch(m, d, foes, opts) {
      if (opts && opts.map) mapChoice = opts.map;
      if (opts && opts.duoAI !== undefined) duoAI = !!opts.duoAI;
      startMatch(m || 'single', d || 'normal', foes || 1);
      return { mode, difficulty, opponentCount, mapChoice, duoAI };
    }
  };

  init();
})();
