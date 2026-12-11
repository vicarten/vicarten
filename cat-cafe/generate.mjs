#!/usr/bin/env node
// Cat Café v3: your public GitHub repos as cute pixel cats in a cosy lofi café.
// Needs sprites.json (the cat frames) in the same folder.
//
//   node generate.mjs <github-username> [output.svg]
//   node generate.mjs --sample [output.svg]          demo data, no network
//
// Environment (all optional):
//   GITHUB_TOKEN    avoids the 60 requests/hour anonymous API limit
//   CAFE_TZ         IANA time zone for day/night outside, e.g. Asia/Tokyo (default UTC)
//   CAFE_WEATHER    random (default) | live | clear | cloudy | rain | storm | snow | fog
//   CAFE_LAT/LON    coordinates for CAFE_WEATHER=live (uses open-meteo.com, no key needed)
//   CAFE_NAME       café name (default: the account's GitHub display name, else the username)
//   CAFE_HOUR       force the hour 0-23 (handy for previews)
//   CAFE_MONTH      force the month 1-12 (season of the trees)
//
// No dependencies: Node 18+.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const SAMPLE = args.includes('--sample');
const positional = args.filter((a) => !a.startsWith('--'));
const USER = SAMPLE ? 'you' : positional[0] || process.env.GITHUB_REPOSITORY_OWNER;
const OUT = (SAMPLE ? positional[0] : positional[1]) || 'cat-cafe.svg';
const env = process.env;

const W = 960;
const H = 480;
export const MAX_CATS = 12;
export const DAY = 86400000;
export const WANDER_DAYS = 30; // pushed within this → cat wanders and plays
export const ZOOMIES_DAYS = 3; // pushed within this → zoomies

const IS_MAIN = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (IS_MAIN && !USER) {
  console.error('usage: node generate.mjs <github-username> [output.svg]');
  process.exit(1);
}

// ================================================================ data

export async function gh(path) {
  const headers = { 'User-Agent': 'cat-cafe', Accept: 'application/vnd.github+json' };
  if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (!res.ok) throw new Error(`GitHub API ${res.status} on ${path}: ${await res.text()}`);
  return res.json();
}

export async function loadNickname(user) {
  if (env.CAFE_NAME) return env.CAFE_NAME;
  try {
    const u = await gh(`/users/${user}`);
    return (u.name || u.login || user).trim();
  } catch {
    return user;
  }
}

export async function loadRepos(user) {
  let all = [];
  for (let page = 1; page <= 10; page++) {
    const batch = await gh(`/users/${user}/repos?type=owner&sort=pushed&per_page=100&page=${page}`);
    all = all.concat(batch);
    if (batch.length < 100) break;
  }
  const repos = all
    .filter((r) => !r.fork && !r.private)
    .map((r) => ({ name: r.name, description: r.description, stars: r.stargazers_count, language: r.language, pushedAt: Date.parse(r.pushed_at) }));
  // The café's own hourly run pushes to the profile repo, which makes GitHub call it "updated just now".
  // For that repo, use the date of the owner's own latest commit instead.
  const profile = repos.find((r) => r.name.toLowerCase() === user.toLowerCase());
  if (profile) {
    try {
      const [last] = await gh(`/repos/${user}/${profile.name}/commits?author=${encodeURIComponent(user)}&per_page=1`);
      const when = Date.parse(last?.commit?.committer?.date || last?.commit?.author?.date || '');
      if (when) profile.pushedAt = when;
    } catch { /* keep GitHub's date */ }
  }
  return repos;
}

// how many calendar days ago, in the café's time zone (so "yesterday" is 1 even if it was 20 hours ago)
export function daysAgo(t, now = Date.now()) {
  const day = (ms) => {
    try { return new Date(new Date(ms).toLocaleDateString('en-CA', { timeZone: env.CAFE_TZ || 'UTC' })).getTime() / DAY; }
    catch { return Math.floor(ms / DAY); }
  };
  return Math.max(0, Math.round(day(now) - day(t)));
}

function sampleRepos() {
  const d = (n) => Date.now() - n * DAY;
  return [
    ['pixel-paws', 2410, 'TypeScript', d(1)],
    ['tiny-router', 1320, 'TypeScript', d(6)],
    ['dotfiles', 860, 'Shell', d(40)],
    ['yarn-ball', 640, 'Rust', d(2)],
    ['catnip-cli', 410, 'Go', d(12)],
    ['purr-ui', 380, 'Vue', d(90)],
    ['whisker-lint', 220, 'JavaScript', d(20)],
    ['nap-scheduler', 150, 'Python', d(200)],
    ['litterbox', 96, 'Rust', d(8)],
    ['meow-api', 54, 'Python', d(120)],
    ['scratch-post', 23, 'CSS', d(300)],
    ['kibble', 7, 'Lua', d(60)],
  ].map(([name, stars, language, pushedAt]) => ({ name, stars, language, pushedAt }));
}

// ================================================================ helpers

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function hash(str) {
  let h = 2166136261;
  for (const ch of String(str)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const R = (x, y, w, h, fill, extra = '') =>
  `<rect x="${+x.toFixed(1)}" y="${+y.toFixed(1)}" width="${+w.toFixed(1)}" height="${+h.toFixed(1)}" fill="${fill}"${extra}/>`;

export const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

export function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

function pixelDisk(cx, cy, r, step, fill, extra = '') {
  const out = [];
  for (let y = -r; y < r; y += step) {
    const yy = y + step / 2;
    const half = Math.floor(Math.sqrt(Math.max(0, r * r - yy * yy)) / step) * step;
    if (half > 0) out.push(R(cx - half, cy + y, half * 2, step, fill, extra));
  }
  return out.join('');
}

// ================================================================ time, season, weather

function localHour() {
  if (env.CAFE_HOUR !== undefined && env.CAFE_HOUR !== '') return Number(env.CAFE_HOUR);
  try {
    return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: env.CAFE_TZ || 'UTC' }).format(new Date()));
  } catch {
    return new Date().getUTCHours();
  }
}
function localMonth() {
  if (env.CAFE_MONTH) return Number(env.CAFE_MONTH);
  try {
    return Number(new Intl.DateTimeFormat('en-US', { month: 'numeric', timeZone: env.CAFE_TZ || 'UTC' }).format(new Date()));
  } catch {
    return new Date().getUTCMonth() + 1;
  }
}

const phaseOf = (h) => (h >= 5 && h < 8 ? 'dawn' : h >= 8 && h < 17 ? 'day' : h >= 17 && h < 20 ? 'sunset' : 'night');
const seasonOf = (m) => (m >= 3 && m <= 5 ? 'spring' : m >= 6 && m <= 8 ? 'summer' : m >= 9 && m <= 11 ? 'autumn' : 'winter');

function wmo(code) {
  if (code <= 1) return 'clear';
  if (code <= 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'rain';
}

async function pickWeather(season, seed) {
  const mode = (env.CAFE_WEATHER || 'random').toLowerCase();
  if (['clear', 'cloudy', 'rain', 'storm', 'snow', 'fog'].includes(mode)) return mode;
  if (mode === 'live' && env.CAFE_LAT && env.CAFE_LON) {
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${env.CAFE_LAT}&longitude=${env.CAFE_LON}&current=weather_code`;
      const res = await fetch(url);
      if (res.ok) return wmo((await res.json()).current.weather_code);
    } catch { /* fall through to random */ }
    console.warn('live weather unavailable, picking random weather');
  }
  const r = rng(seed)();
  const table = {
    winter: [['clear', 0.36], ['cloudy', 0.14], ['snow', 0.38], ['fog', 0.08], ['rain', 0.04]],
    autumn: [['clear', 0.36], ['cloudy', 0.14], ['rain', 0.32], ['storm', 0.07], ['fog', 0.11]],
    spring: [['clear', 0.46], ['cloudy', 0.14], ['rain', 0.26], ['storm', 0.04], ['fog', 0.1]],
    summer: [['clear', 0.58], ['cloudy', 0.1], ['rain', 0.14], ['storm', 0.12], ['fog', 0.06]],
  }[season];
  let acc = 0;
  for (const [w, p] of table) if ((acc += p) >= r) return w;
  return 'clear';
}

// ================================================================ scene (pixel art)
// The café is drawn on a 480x240 pixel grid and scaled 2x, so one café pixel is
// exactly one cat pixel. Coordinates in this section are in those native pixels.

const PX = 2; // screen pixels per art pixel
const WIN = { x: 140, y: 22, w: 216, h: 90 }; // window glass (native)
const SILL_Y = 226; // screen y of the sill (cats sit on the cushions, 12px higher)

// cosy palette
export const P = {
  ink: '#2e1b2c', ink2: '#3d2436',
  wall: '#5b3a3d', wall2: '#553538', wallDot: '#6a4547',
  wood: '#7c4e35', woodHi: '#93613f', woodLo: '#64402c', woodDk: '#4f3223',
  plank: '#6c4a3a', plank2: '#654535', plankLo: '#513628',
  cream: '#f3e3c8', creamLo: '#dcc6a6',
  leaf: '#6f9e4f', leafLo: '#557f3b', leafDk: '#3e6230',
  pink: '#d77a86', pinkLo: '#b25f71', pinkHi: '#eda3a8',
  red: '#8e3f3c', redLo: '#723234', redHi: '#a5524a',
  teal: '#3f6b68', tealHi: '#4f8079', tealLo: '#2f5352',
  lav: '#9c84b8', lavLo: '#7d66a0', lavDk: '#5e4a82',
  sisal: '#d9b985', sisalLo: '#bc9a68',
  chalk: '#1f2b26', chalkLine: '#f4f1e6', chalkDim: '#a9bcb1',
  metal: '#c7ccd4', metalLo: '#8f96a1', gold: '#f2c35b', goldLo: '#c99a3e',
};

// native pixel rect
export const N = (x, y, w, h, fill, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${extra}/>`;
// outlined box: 1px ink border, fill, optional top highlight and bottom shade
export function box(x, y, w, h, fill, hi, lo) {
  let s = N(x, y, w, h, P.ink) + N(x + 1, y + 1, w - 2, h - 2, fill);
  if (hi) s += N(x + 1, y + 1, w - 2, 1, hi);
  if (lo) s += N(x + 1, y + h - 2, w - 2, 1, lo);
  return s;
}
export function disk(cx, cy, r, fill, extra = '') {
  let s = '';
  for (let y = -r; y < r; y++) {
    const half = Math.round(Math.sqrt(Math.max(0, r * r - (y + 0.5) ** 2)));
    if (half > 0) s += N(cx - half, cy + y, half * 2, 1, fill, extra);
  }
  return s;
}

// ---------------------------------------------------------------- pixel font (5x7)
export const GLYPHS = {
  A: '01110100011000111111100011000110001', B: '11110100011000111110100011000111110', C: '01110100011000010000100001000101110',
  D: '11110100011000110001100011000111110', E: '11111100001000011110100001000011111', F: '11111100001000011110100001000010000',
  G: '01110100011000010111100011000101111', H: '10001100011000111111100011000110001', I: '01110001000010000100001000010001110',
  J: '00111000100001000010000101001001100', K: '10001100101010011000101001001010001', L: '10000100001000010000100001000011111',
  M: '10001110111010110101100011000110001', N: '10001100011100110101100111000110001', O: '01110100011000110001100011000101110',
  P: '11110100011000111110100001000010000', Q: '01110100011000110001101011001001101', R: '11110100011000111110101001001010001',
  S: '01111100001000001110000010000111110', T: '11111001000010000100001000010000100', U: '10001100011000110001100011000101110',
  V: '10001100011000110001100010101000100', W: '10001100011000110101101011010101010', X: '10001100010101000100010101000110001',
  Y: '10001100010101000100001000010000100', Z: '11111000010001000100010001000011111',
  0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100010001000100011111',
  3: '11111000100010000010000011000101110', 4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110',
  6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000', 8: '01110100011000101110100011000101110',
  9: '01110100011000101111000010001001100', ' ': '00000000000000000000000000000000000',
  '.': '00000000000000000000000000110001100', ',': '00000000000000000000011000010001000', ':': '00000011000110000000011000110000000',
  "'": '00100001000100000000000000000000000', '-': '00000000000000011111000000000000000', '/': '00001000100001000100010000100010000',
  '!': '00100001000010000100001000000000100', '?': '01110100010000100010001000000000100', '&': '01100100101010001000101011001001101',
  '+': '00000001000010011111001000010000000', '#': '01010010101111101010111110101001010', '(': '00010001000100001000010000010000010',
  ')': '01000001000001000010000100010001000', '*': '00000001001010101110101010010000000', '_': '00000000000000000000000000000011111',
  '@': '01110100011011110101101111000001110', '~': '00000000000100010101000100000000000', '%': '11000110010001000100010001001100011',
};
export const fold = (str) => str.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
export const canPixelText = (str) => [...fold(str)].every((c) => GLYPHS[c]);
// draw pixel text at (x, y) = top-left (or centre / right with align); scale = size of one glyph pixel
export function ptext(str, x, y, fill, align = 'l', scale = 1) {
  const chars = [...fold(str)];
  const adv = 6 * scale;
  const width = chars.length * adv - scale;
  let x0 = align === 'c' ? Math.round(x - width / 2) : align === 'r' ? x - width : x;
  let d = '';
  for (const c of chars) {
    const g = GLYPHS[c] || GLYPHS['?'];
    for (let i = 0; i < 35; i++) if (g[i] === '1') d += `M${x0 + (i % 5) * scale} ${y + Math.floor(i / 5) * scale}h${scale}v${scale}h-${scale}z`;
    x0 += adv;
  }
  return `<path d="${d}" fill="${fill}"/>`;
}
export const ptextWidth = (str, scale = 1) => [...fold(str)].length * 6 * scale - scale;

// 7x7 menu icons
export const ICONS = {
  repo: ['1111110', '1000011', '1011011', '1000011', '1011011', '1000011', '1111110'],
  star: ['0001000', '0001000', '1111111', '0111110', '0011100', '0110110', '1100011'],
  paw: ['1010101', '0000000', '0111110', '1111111', '1111111', '0111110', '0000000'],
  cup: ['0010100', '0101000', '0000000', '1111110', '1111101', '1111110', '0111100'],
  clear: ['1001001', '0101010', '0011100', '1111111', '0011100', '0101010', '1001001'],
  night: ['0011100', '0110000', '1100000', '1100000', '1100000', '0110000', '0011100'],
  cloudy: ['0000000', '0011000', '0111100', '1111110', '1111111', '0000000', '0000000'],
  rain: ['0011000', '0111100', '1111110', '1111111', '0000000', '0101010', '1010100'],
  storm: ['0011000', '0111100', '1111110', '1111111', '0001000', '0010000', '0100000'],
  snow: ['0001000', '1001001', '0101010', '0011100', '0101010', '1001001', '0001000'],
  fog: ['0000000', '1111110', '0000000', '0111111', '0000000', '1111110', '0000000'],
};
export function icon(name, x, y, fill) {
  let d = '';
  ICONS[name].forEach((row, j) => [...row].forEach((b, i) => { if (b === '1') d += `M${x + i} ${y + j}h1v1h-1z`; }));
  return `<path d="${d}" fill="${fill}"/>`;
}

// ---------------------------------------------------------------- outside

const SKY = {
  dawn: ['#f3a98f', '#fde0bd'],
  day: ['#86bfe6', '#d6ecf6'],
  sunset: ['#e3694a', '#f7b36a'],
  night: ['#141a38', '#2e3262'],
};
const GLOOMY = { cloudy: 0.35, rain: 0.55, storm: 0.7, fog: 0.45, snow: 0.35, clear: 0 };
const TREE = { spring: '#f3a6c0', summer: '#5f9e5a', autumn: '#d8603e', winter: '#8b7a74' };

function outside(phase, weather, season, seed) {
  const rand = rng(seed ^ 0x9e3779b9);
  const { x: X, y: Y, w: Wd, h: Hd } = WIN;
  const grey = phase === 'night' ? '#1a1d2e' : '#9aa3ad';
  const g = GLOOMY[weather];
  const top = mix(SKY[phase][0], grey, g);
  const bot = mix(SKY[phase][1], grey, g);
  const darkness = { night: 0.7, sunset: 0.45, dawn: 0.35, day: 0.15 }[phase];
  const shadow = '#2a1c2e';
  const s = [];

  // banded sky (pixel-art gradient)
  for (let i = 0; i < 8; i++) s.push(N(X, Y + Math.floor((i * Hd) / 8), Wd, Math.ceil(Hd / 8) + 1, mix(top, bot, i / 7)));

  if (phase === 'night' && (weather === 'clear' || weather === 'cloudy')) {
    for (let i = 0; i < 22; i++) {
      s.push(`<rect class="tw" style="animation-delay:${(rand() * 3).toFixed(2)}s" x="${X + Math.floor(rand() * Wd)}" y="${Y + Math.floor(rand() * 50)}" width="1" height="1" fill="#fff6d6"/>`);
    }
  }
  if (!['rain', 'storm', 'fog'].includes(weather)) {
    const op = weather === 'clear' ? '' : ' opacity=".55"';
    if (phase === 'night') s.push(disk(X + 180, Y + 16, 8, '#fbefc4', op), disk(X + 184, Y + 13, 7, mix(top, bot, 0.15)));
    else if (phase === 'sunset') s.push(disk(X + 95, Y + 56, 22, '#fde3b0', op));
    else if (phase === 'dawn') s.push(disk(X + 45, Y + 62, 14, '#ffd9a8', op));
    else s.push(disk(X + 186, Y + 14, 8, '#fff3c2', op));
  }

  // hills
  const hill = mix(bot, shadow, 0.3 + darkness * 0.2);
  for (let x = 0; x < Wd; x += 2) {
    const h = Math.round(13 + Math.sin(x / 35 + (seed % 7)) * 6 + Math.sin(x / 11) * 2);
    s.push(N(X + x, Y + Hd - 20 - h, 2, h + 20, hill));
  }
  // town
  const town = mix(bot, shadow, 0.5 + darkness * 0.25);
  const lit = phase !== 'day' || weather === 'storm';
  for (let bx = X + 136; bx < X + Wd; ) {
    const bw = 12 + Math.floor(rand() * 10);
    const bh = 17 + Math.floor(rand() * 20);
    const by = Y + Hd - 11 - bh;
    s.push(N(bx, by, bw, bh + 11, town));
    if (weather === 'snow') s.push(N(bx, by, bw, 1, '#f4f6fa'));
    if (lit) for (let wy = by + 3; wy < Y + Hd - 13; wy += 4) for (let wx = bx + 2; wx < bx + bw - 2; wx += 3)
      if (rand() < 0.45) s.push(`<rect class="win" style="animation-delay:${(rand() * 9).toFixed(1)}s" x="${wx}" y="${wy}" width="1" height="2" fill="#ffd27a"/>`);
    bx += bw + 2;
  }
  // trees by season
  let leaf = TREE[season];
  if (weather === 'snow' && season !== 'winter') leaf = mix(leaf, '#ffffff', 0.5);
  leaf = mix(leaf, mix(bot, shadow, 0.6), darkness * 0.75 + g * 0.2);
  const leafLo = mix(leaf, shadow, 0.2);
  const trunk = mix('#4a3428', shadow, darkness * 0.6);
  for (const [tx, tr] of [[X + 18, 16], [X + 55, 12], [X + 102, 14], [X + 140, 10], [X + 196, 15]]) {
    s.push(N(tx - 1, Y + Hd - 30, 3, 20, trunk));
    if (season === 'winter' && weather !== 'snow') {
      s.push(N(tx - 7, Y + Hd - 39, 1, 11, trunk), N(tx + 5, Y + Hd - 41, 1, 12, trunk), N(tx, Y + Hd - 48, 1, 20, trunk));
    } else {
      s.push(disk(tx, Y + Hd - 37, tr, leafLo), disk(tx - 1, Y + Hd - 38, tr - 1, leaf));
      if (weather === 'snow') s.push(disk(tx, Y + Hd - 43, Math.round(tr * 0.7), '#f4f6fa', ' opacity=".9"'));
    }
  }
  const ground = weather === 'snow' ? mix('#eef2f7', shadow, darkness * 0.5) : mix('#7a6a5a', shadow, darkness * 0.7);
  s.push(N(X, Y + Hd - 11, Wd, 11, ground));
  // street lamp
  s.push(N(X + 122, Y + Hd - 37, 2, 26, mix('#3a3040', shadow, 0.3)), N(X + 119, Y + Hd - 40, 8, 3, '#3a3040'));
  if (phase !== 'day') s.push(`<g class="glow">${disk(X + 123, Y + Hd - 35, 10, '#ffd27a', ' opacity=".18"')}</g>`, N(X + 120, Y + Hd - 37, 6, 1, '#ffe9a8'));

  // clouds
  if (['cloudy', 'rain', 'storm', 'snow'].includes(weather) || (weather === 'clear' && rand() < 0.5)) {
    const n = weather === 'clear' ? 2 : 5;
    const cloud = mix(weather === 'clear' ? '#ffffff' : '#c9ced6', shadow, darkness * 0.6 + (weather === 'storm' ? 0.3 : 0));
    const cloudLo = mix(cloud, shadow, 0.15);
    for (let i = 0; i < n; i++) {
      const cy = Y + 6 + Math.floor(rand() * 26);
      const cw = 28 + Math.floor(rand() * 30);
      const dur = 60 + rand() * 60;
      const c = N(0, 5, cw, 5, cloudLo) + N(2, 4, cw - 4, 4, cloud) + N(5, 0, Math.round(cw * 0.5), 5, cloud) + N(Math.round(cw * 0.45), 2, Math.round(cw * 0.4), 4, cloud);
      s.push(`<g class="drift" style="animation-duration:${dur.toFixed(0)}s;animation-delay:-${(rand() * dur).toFixed(0)}s"><g transform="translate(${X - 60} ${cy})">${c}</g></g>`);
    }
  }
  if (weather === 'fog' && scene !== 'fog') {
    for (let i = 0; i < 4; i++) s.push(`<g class="drift" style="animation-duration:${50 + i * 15}s;animation-delay:-${i * 13}s"><rect x="${X - 130}" y="${Y + 30 + i * 15}" width="150" height="8" fill="#e8e6ee" opacity=".35"/></g>`);
    s.push(N(X, Y, Wd, Hd, '#d9d6e2', ' opacity=".28"'));
  }
  if (weather === 'rain' || weather === 'storm') {
    const n = weather === 'storm' ? 70 : 45;
    for (let i = 0; i < n; i++) {
      const d = 0.5 + rand() * 0.3;
      s.push(`<rect class="rain" style="animation-duration:${d.toFixed(2)}s;animation-delay:-${(rand() * d).toFixed(2)}s" x="${X + Math.floor(rand() * Wd)}" y="${Y - 6}" width="1" height="4" fill="#cfe0f5" opacity=".7"/>`);
    }
    if (weather === 'storm') s.push(`<rect class="flash" x="${X}" y="${Y}" width="${Wd}" height="${Hd}" fill="#ffffff"/>`);
  }
  if (weather === 'snow') {
    for (let i = 0; i < 50; i++) {
      const d = 5 + rand() * 5;
      s.push(`<rect class="snow" style="animation-duration:${d.toFixed(1)}s;animation-delay:-${(rand() * d).toFixed(1)}s" x="${X + Math.floor(rand() * Wd)}" y="${Y - 3}" width="1" height="1" fill="#ffffff"/>`);
    }
  }
  return `<clipPath id="win"><rect x="${X}" y="${Y}" width="${Wd}" height="${Hd}"/></clipPath><g clip-path="url(#win)">${s.join('')}</g>`;
}

// ---------------------------------------------------------------- interior

function plant(x, y, big = false) {
  // potted plant, pot bottom-left at (x, y)
  let s = box(x, y - 10, 14, 10, '#c9744a', '#dd8a5c', '#a85c3a') + box(x - 1, y - 12, 16, 3, '#dd8a5c');
  const leaves = big
    ? [[-6, -26, 8, 5], [2, -34, 7, 6], [9, -28, 9, 5], [-2, -20, 7, 5], [10, -19, 8, 5], [4, -24, 6, 8]]
    : [[0, -20, 5, 7], [5, -24, 5, 10], [9, -19, 5, 7]];
  for (const [dx, dy, w, h] of leaves) s += box(x + dx, y + dy, w, h, P.leaf, P.leaf, P.leafLo);
  s += N(x + 6, y - 14, 2, 3, P.leafDk);
  return s;
}

const SKYWORD = { clear: 'CLEAR', cloudy: 'CLOUDY', rain: 'RAINY', storm: 'STORMY', snow: 'SNOWY', fog: 'FOGGY' };

// hanging wooden sign with the café name, centred over the window
function nameSign(owner) {
  const text = `${owner} CAT CAFE`;
  const pixel = canPixelText(text);
  let scale = pixel && ptextWidth(text, 2) <= 210 ? 2 : 1;
  let label = text;
  if (pixel) while (ptextWidth(label, scale) > 300 && label.length > 4) label = label.slice(0, -1);
  const tw = pixel ? ptextWidth(label, scale) : Math.min(300, text.length * 8);
  const w = tw + 16;
  const h = scale === 2 ? 22 : 15;
  const cx = WIN.x + WIN.w / 2;
  const x = Math.round(cx - w / 2);
  const y = 4;
  let s = N(x + 10, 0, 1, y, P.ink) + N(x + w - 11, 0, 1, y, P.ink);
  s += box(x, y, w, h, P.woodHi, '#ab7449', P.woodLo) + N(x + 2, y + h - 3, w - 4, 1, P.woodLo);
  s += N(x + 3, y + 3, 1, 1, P.woodDk) + N(x + w - 4, y + 3, 1, 1, P.woodDk);
  if (pixel) {
    const ty = y + Math.round((h - 7 * scale) / 2);
    s += ptext(label, cx, ty + scale, P.woodDk, 'c', scale) + ptext(label, cx, ty, '#fff2d6', 'c', scale);
  } else {
    s += `<text x="${cx}" y="${y + 11}" class="t" font-size="10" font-weight="700" text-anchor="middle" fill="#fff2d6">${esc(text)}</text>`;
  }
  return { svg: s, x0: x, x1: x + w };
}

function plantPot(x, y, big = false) {
  let s = box(x, y - 10, 14, 10, '#b5643f', '#c9774f', '#93502f') + box(x - 1, y - 12, 16, 3, '#c9774f');
  const leaves = big
    ? [[-6, -26, 8, 5], [2, -34, 7, 6], [9, -28, 9, 5], [-2, -20, 7, 5], [10, -19, 8, 5], [4, -24, 6, 8]]
    : [[0, -20, 5, 7], [5, -24, 5, 10], [9, -19, 5, 7]];
  for (const [dx, dy, w, h] of leaves) s += box(x + dx, y + dy, w, h, P.leaf, P.leaf, P.leafLo);
  s += N(x + 6, y - 14, 2, 3, P.leafDk);
  return s;
}

function interior(phase, weather, stats, seed) {
  const rand = rng(seed ^ 0x51f);
  const s = [];
  const { x: X, y: Y, w: Wd, h: Hd } = WIN;

  // wall: soft stripes + dots
  s.push(N(0, 0, 480, 132, P.wall));
  for (let x = 0; x < 480; x += 12) s.push(N(x, 0, 6, 96, P.wall2));
  for (let y = 10, j = 0; y < 92; y += 12, j++) for (let x = (j % 2) * 6 + 3; x < 480; x += 12) s.push(N(x, y, 1, 1, P.wallDot));
  s.push(N(0, 0, 480, 3, P.woodDk), N(0, 3, 480, 1, P.ink));
  // wainscot
  s.push(N(0, 96, 480, 3, P.woodHi), N(0, 99, 480, 1, P.ink), N(0, 100, 480, 32, P.wood));
  for (let x = 4; x < 480; x += 30) s.push(N(x, 104, 24, 24, P.woodLo), N(x + 1, 105, 22, 22, P.wood), N(x + 1, 105, 22, 1, P.woodHi));
  s.push(N(0, 131, 480, 1, P.ink));

  // floor
  for (let y = 132, i = 0; y < 224; y += 6, i++) {
    s.push(N(0, y, 480, 6, i % 2 ? P.plank : P.plank2), N(0, y + 5, 480, 1, P.plankLo));
    for (let x = (i * 53) % 90; x < 480; x += 90) s.push(N(x, y, 1, 5, P.plankLo));
  }
  const rug = (cx, cy, rx, ry, fill) => {
    for (let y = -ry; y < ry; y++) {
      const half = Math.round(rx * Math.sqrt(1 - ((y + 0.5) / ry) ** 2));
      s.push(N(cx - half, cy + y, half * 2, 1, fill));
    }
  };
  rug(248, 197, 96, 17, P.ink);
  rug(248, 197, 95, 16, P.tealLo);
  rug(248, 197, 89, 13, P.teal);
  for (let x = 166; x < 332; x += 10) s.push(N(x, 196, 4, 2, P.cream, ' opacity=".55"'));

  // window
  s.push(outside(phase, weather, stats.season, seed));
  s.push(N(X - 4, Y - 4, Wd + 8, 4, P.woodDk), N(X - 4, Y, 4, Hd, P.woodDk), N(X + Wd, Y, 4, Hd, P.woodDk));
  s.push(N(X - 5, Y - 5, Wd + 10, 1, P.ink), N(X - 5, Y - 5, 1, Hd + 5, P.ink), N(X + Wd + 4, Y - 5, 1, Hd + 5, P.ink));
  for (const mx of [X + 71, X + 143]) s.push(N(mx, Y, 3, Hd, P.woodDk), N(mx + 3, Y, 1, Hd, P.ink));
  s.push(N(X, Y + 28, Wd, 2, P.woodDk), N(X, Y + 30, Wd, 1, P.ink));
  if (weather === 'rain' || weather === 'storm') {
    for (let i = 0; i < 24; i++) s.push(`<rect class="drip" style="animation-delay:-${(rand() * 6).toFixed(1)}s" x="${X + Math.floor(rand() * Wd)}" y="${Y + 34 + Math.floor(rand() * (Hd - 42))}" width="1" height="2" fill="#e6f0ff" opacity=".6"/>`);
  }
  if (weather === 'snow') s.push(N(X, Y + Hd - 3, Wd, 3, '#f4f6fa'));
  s.push(box(X - 10, 112, Wd + 20, 7, P.woodHi, '#ab7449', P.woodLo), N(X - 8, 119, Wd + 16, 2, P.woodLo), N(X - 8, 121, Wd + 16, 1, P.ink));
  for (const cx of [X + 36, X + 108, X + 180]) s.push(box(cx - 28, 107, 56, 6, P.pinkHi, '#f6c3c2', P.pink));
  // curtains
  for (const cx of [X - 20, X + Wd + 5]) {
    s.push(N(cx, Y - 8, 15, Hd + 20, P.ink), N(cx + 1, Y - 8, 13, Hd + 19, P.red));
    for (let fx = cx + 3; fx < cx + 13; fx += 4) s.push(N(fx, Y - 8, 1, Hd + 19, P.redLo), N(fx + 1, Y - 8, 1, Hd + 19, P.redHi));
    s.push(box(cx - 1, Y + 50, 17, 4, P.gold, '#f7d98a'));
  }
  s.push(N(X - 26, Y - 11, Wd + 52, 3, P.woodDk), N(X - 26, Y - 8, Wd + 52, 1, P.ink));
  // candle + cactus on the sill
  s.push(box(132, 104, 5, 8, P.cream, '#fff6e6'), `<rect class="flame" x="134" y="101" width="1" height="3" fill="${P.gold}"/>`);
  s.push(box(X + Wd + 1, 105, 7, 7, '#b5643f', '#c9774f'), box(X + Wd + 2, 97, 5, 9, P.leaf, P.leaf, P.leafLo));

  // chalkboard menu
  s.push(box(4, 14, 112, 80, P.woodHi, '#ab7449', P.woodLo), N(8, 18, 104, 70, P.ink), N(9, 19, 102, 68, P.chalk));
  s.push(N(10, 89, 100, 3, P.woodDk), N(16, 88, 8, 1, P.cream), N(28, 88, 4, 1, P.pinkHi));
  s.push(ptext('MENU', 60, 23, P.gold, 'c'), N(18, 26, 22, 1, P.goldLo), N(80, 26, 22, 1, P.goldLo));
  const skyIcon = weather === 'clear' && phase === 'night' ? 'night' : weather;
  const rows = [
    ['repo', fmt(stats.repos), 'REPOS'],
    ['star', fmt(stats.stars), 'STARS'],
    ['paw', `${stats.awake}/${stats.cats}`, 'AWAKE'],
    ['cup', stats.topLang || 'TEA', ''],
    [skyIcon, SKYWORD[weather], phase.toUpperCase()],
  ];
  rows.forEach(([ic, value, unit], i) => {
    const y = 35 + i * 10;
    s.push(icon(ic, 13, y, ic === 'star' ? P.gold : P.chalkDim));
    let v = canPixelText(value) ? value : '?';
    const room = 84;
    while (ptextWidth(v) > room && v.length > 2) v = v.slice(0, -1);
    s.push(ptext(v, 24, y, P.chalkLine));
    const ux = 24 + ptextWidth(v) + 6;
    if (unit && ux + ptextWidth(unit) <= 108) s.push(ptext(unit, ux, y, P.chalkDim));
  });

  // counter
  s.push(box(6, 121, 118, 5, P.woodHi, '#ab7449', P.woodLo));
  s.push(N(8, 126, 114, 40, P.ink), N(9, 126, 112, 39, P.woodLo));
  for (let x = 12; x < 118; x += 27) s.push(box(x, 129, 24, 33, P.wood, P.woodHi, P.woodDk));
  s.push(box(10, 99, 26, 22, P.metal, '#e3e7ec', P.metalLo), box(13, 102, 20, 6, '#6a7079'), N(15, 104, 3, 2, '#9be37b'));
  s.push(N(20, 108, 6, 4, P.ink), N(21, 112, 4, 2, P.ink), box(17, 115, 12, 6, P.cream, '#fff6e6'));
  for (const [x, d] of [[20, 0], [24, 0.9]]) s.push(`<rect class="steam" style="animation-delay:${d}s" x="${x}" y="108" width="1" height="3" fill="#fff"/>`);
  s.push(box(38, 114, 7, 7, P.pink, P.pinkHi), N(45, 116, 2, 3, P.ink));
  s.push(box(98, 108, 22, 13, P.redLo, P.red, P.woodDk), box(100, 110, 10, 9, P.ink2), N(112, 111, 6, 2, P.gold), N(112, 115, 6, 2, P.gold), N(103, 103, 1, 5, P.ink));
  const note = (c) => N(0, 3, 3, 2, c) + N(2, 0, 1, 4, c) + N(2, 0, 3, 1, c);
  for (const [d, c] of [[0, '#ffd1dc'], [1.3, '#cfe6ff'], [2.6, '#fff0b8']])
    s.push(`<g class="note" style="animation-delay:${d}s"><g transform="translate(108 98)">${note(c)}</g></g>`);

  // right wall: shelf
  s.push(box(382, 50, 94, 4, P.woodHi, '#ab7449', P.woodLo), N(388, 54, 2, 5, P.woodDk), N(468, 54, 2, 5, P.woodDk));
  let bx = 386;
  [P.lavLo, P.red, P.gold, '#5b7fae', P.leafLo, P.pinkLo, P.cream].forEach((c, i) => {
    const h = 12 + ((i * 7) % 5);
    s.push(box(bx, 50 - h, 5, h, c, mix(c, '#ffffff', 0.25)));
    bx += 5;
  });
  s.push(box(428, 36, 16, 14, P.cream, '#fff6e6'), box(431, 39, 10, 8, P.pinkHi));
  s.push(N(434, 42, 4, 3, P.cream), N(433, 40, 1, 1, P.cream), N(438, 40, 1, 1, P.cream));
  s.push(plantPot(454, 50));

  // cat tree
  s.push(N(431, 86, 10, 74, P.ink), N(432, 86, 8, 74, P.sisal));
  for (let y = 89; y < 160; y += 4) s.push(N(432, y, 8, 1, P.sisalLo));
  s.push(box(406, 82, 60, 6, P.lav, '#b6a0d0', P.lavLo));
  s.push(box(399, 120, 44, 6, P.lav, '#b6a0d0', P.lavLo));
  s.push(box(414, 158, 44, 6, P.lav, '#b6a0d0', P.lavLo));
  s.push(N(461, 88, 1, 17, P.cream), `<g class="swing">${disk(461, 107, 3, P.pink)}${N(460, 105, 1, 1, P.pinkHi)}</g>`);

  s.push(plantPot(382, 158, true));
  // yarn basket
  s.push(box(126, 148, 22, 10, '#b98a4a', '#cfa462', '#94692f'));
  for (let x = 128; x < 146; x += 3) s.push(N(x, 150, 1, 7, '#94692f'));
  s.push(disk(132, 147, 4, P.lav), disk(140, 146, 4, P.pink), disk(137, 143, 3, '#7fb3d8'));
  // floor cushions
  for (const [cx, cy] of [[178, 164], [318, 164]]) s.push(box(cx - 28, cy - 4, 56, 6, P.pink, P.pinkHi, P.pinkLo), N(cx - 3, cy - 3, 6, 1, P.pinkLo));

  // name sign + string lights around it
  const sign = nameSign(stats.owner);
  for (let x = 4, i = 0; x < 480; x += 16, i++) {
    if (x + 16 > sign.x0 - 4 && x < sign.x1 + 4) continue;
    const y = 9 + Math.round(Math.sin(i * 0.9) * 2);
    s.push(N(x, y - 2, 16, 1, P.ink), N(x + 7, y - 1, 2, 1, P.ink));
    s.push(`<rect class="bulb" style="animation-delay:${(i * 0.31).toFixed(2)}s" x="${x + 7}" y="${y}" width="2" height="3" fill="${['#ffd27a', '#ffb3c7', '#bfe3ff'][i % 3]}"/>`);
  }
  s.push(sign.svg);
  return s.join('');
}

function lighting(phase, weather) {
  const s = [];
  const tint = { day: ['#2a2440', 0], dawn: ['#ffb38a', 0.06], sunset: ['#ff8a4c', 0.1], night: ['#140d2c', 0.14] }[phase];
  const extra = ['rain', 'storm', 'fog'].includes(weather) ? 0.04 : 0;
  const { x: X, y: Y, w: Wd, h: Hd } = WIN;
  if (tint[1] + extra > 0) {
    s.push(`<path d="M0 0H480V224H0Z M${X} ${Y}V${Y + Hd}H${X + Wd}V${Y}Z" fill-rule="evenodd" fill="${tint[0]}" opacity="${(tint[1] + extra).toFixed(2)}"/>`);
  }
  if (weather === 'clear' && phase !== 'night') {
    const c = phase === 'day' ? '#fff3c8' : '#ffc38a';
    for (const [a, b] of [[X, X + 71], [X + 74, X + 143], [X + 146, X + Wd]]) {
      let d = '';
      for (let y = 122; y < 224; y += 2) {
        const t = (y - 122) / 102;
        const x0 = Math.round(a + t * 30);
        const x1 = Math.round(b + t * 60);
        d += `M${x0} ${y}h${x1 - x0}v2h-${x1 - x0}z`;
      }
      s.push(`<path class="beam" d="${d}" fill="${c}" opacity=".07"/>`);
    }
  }
  return s.join('');
}

// ================================================================ cats

// Sprite frames (cut from the sprite sheet) live in sprites.json next to this script.
export const SPRITES = JSON.parse(readFileSync(new URL('./sprites.json', import.meta.url), 'utf8')); // { palette, frames }

export const LANG = {
  TypeScript: '#3178c6', JavaScript: '#f1e05a', Python: '#3572A5', Rust: '#dea584', Go: '#00ADD8',
  Java: '#b07219', 'C++': '#f34b7d', C: '#8a8a8a', 'C#': '#178600', Ruby: '#cc342d', Vue: '#41b883',
  Shell: '#89e051', HTML: '#e34c26', CSS: '#7b52c9', SCSS: '#c6538c', Swift: '#F05138', Kotlin: '#A97BFF',
  Lua: '#4b6fd6', Dart: '#00B4AB', PHP: '#4F5D95', Svelte: '#ff3e00', Zig: '#ec915c', Elixir: '#6e4a7e',
  Haskell: '#5e5086', Nix: '#7e7eff', 'Jupyter Notebook': '#DA5B0B', Astro: '#ff5a03', MDX: '#fcb32c',
};
export const langColor = (l) => LANG[l] || '#e8e0d4';

// Breeds: each one recolours the sprite palette.
// Sprite palette slots: 0 outline/eyes · 1-3 main fur light→dark · 4 stripes ·
// 5-7 bib, muzzle and socks light→dark · 9-10 pink (ears, nose, tongue).
export const BREEDS = [
  { name: 'Ginger Tabby', c: {} },
  { name: 'Cream Tabby', c: { 1: '#fae4bd', 2: '#f2d2a0', 3: '#e6be86', 4: '#d1a266' } },
  { name: 'Silver Tabby', c: { 1: '#d6d4d2', 2: '#bdbab7', 3: '#9f9b98', 4: '#5f5a5c' } },
  { name: 'Brown Tabby', c: { 1: '#b8895a', 2: '#9f7146', 3: '#815737', 4: '#4b3123', 6: '#ecd9bd', 7: '#d9c0a0' } },
  { name: 'Russian Blue', c: { 1: '#a3b2ca', 2: '#8f9fba', 3: '#7d8da8', 4: '#7d8da8', 5: '#bcc8db', 6: '#b0bdd2', 7: '#a3b1c8', 9: '#c08aa0' } },
  { name: 'Tuxedo', c: { 0: '#1f1a26', 1: '#4c4b5e', 2: '#3e3d50', 3: '#333244', 4: '#333244' } },
  { name: 'Siamese', c: { 1: '#f8eedf', 2: '#e9d3b6', 3: '#6f4d3d', 4: '#5a3d31', 6: '#f6ead9', 7: '#e8d6bd' } },
  { name: 'Calico', c: { 1: '#f5a750', 2: '#ffffff', 3: '#3f3540', 4: '#2f2732', 6: '#fbf3ea', 7: '#eee2d4' } },
  { name: 'Turkish Angora', c: { 0: '#5c4a63', 1: '#ffffff', 2: '#f8f5f2', 3: '#ece5df', 4: '#e0d7cf', 6: '#fbf8f4', 7: '#ece6df' } },
  { name: 'Sphynx', c: { 1: '#f5cdbf', 2: '#ecbcab', 3: '#dfa794', 4: '#dfa794', 5: '#f8dbd0', 6: '#f2cdbf', 7: '#e8bcac', 9: '#e98a9c' } },
  { name: 'Havana Brown', c: { 1: '#93604a', 2: '#7f513e', 3: '#6b4232', 4: '#6b4232', 5: '#a8765d', 6: '#9c6b53', 7: '#8e604a' } },
  { name: 'Smoke', c: { 0: '#1d1822', 1: '#6e6c7a', 2: '#5c5a68', 3: '#4b4957', 4: '#3c3a47', 5: '#a9a7b4', 6: '#9896a3', 7: '#878594' } },
];

// Actions: frames, seconds per frame, how frames are anchored, and movement speed (px/s).
export const ACT = {
  idle: { frames: ['idle0', 'idle2', 'idle0', 'idle2', 'idle1', 'idle0', 'idle2', 'idle3', 'idle3'], fd: 0.45, anchor: 'c' },
  walk: { frames: ['walk0', 'walk1', 'walk2', 'walk3'], fd: 0.17, anchor: 'r', speed: 42 },
  run: { frames: ['run0', 'run1', 'run2'], fd: 0.11, anchor: 'r', speed: 150 },
  jump: { frames: ['jump0', 'jump1', 'jump2', 'jump1'], fd: 0.2, anchor: 'r', speed: 70 },
  pounce: { frames: ['pounce0', 'pounce0', 'pounce1', 'pounce2'], fd: 0.3, anchor: 'r', speed: 34 },
  play: { frames: ['play0', 'play1', 'play0', 'play2'], fd: 0.4, anchor: 'r' },
  roll: { frames: ['roll0', 'roll1', 'roll2', 'roll1'], fd: 0.32, anchor: 'c' },
  sleep: { frames: ['sleep0', 'sleep1'], fd: 1.5, anchor: 'c', zz: true },
  loaf: { frames: ['sleep2'], fd: 1, anchor: 'c', zz: true },
  eat: { frames: ['eat0', 'eat1', 'eat2', 'eat1'], fd: 0.45, anchor: 'c' },
  stretch: { frames: ['stretch'], fd: 1, anchor: 'c' },
  groom: { frames: ['groom', 'idle0', 'groom', 'love'], fd: 0.55, anchor: 'c' },
  cheer: { frames: ['cheer', 'idle3'], fd: 0.4, anchor: 'c' },
};

// Build the shared <defs>: one <image> per frame, used by every cat.
export function spriteDefs(used) {
  const keys = '0123456789abcde';
  let s = '';
  for (const name of used) {
    const f = SPRITES.frames[name];
    const d = {};
    f.rows.forEach((row, y) => {
      let x = 0;
      while (x < row.length) {
        const ch = row[x];
        if (ch === '.') { x++; continue; }
        let e = x + 1;
        while (e < row.length && row[e] === ch) e++;
        (d[ch] ||= []).push(`M${x} ${y}h${e - x}v1h${x - e}z`);
        x = e;
      }
    });
    s += `<g id="s_${name}">${Object.entries(d).map(([k, p]) => `<path class="k${keys.indexOf(k)}" d="${p.join('')}"/>`).join('')}</g>`;
  }
  return s;
}

// CSS: each palette slot reads a variable that a breed can override.
export const paletteCss = () => SPRITES.palette.map((c, i) => `.k${i}{fill:var(--c${i},${c})}`).join('');
export const breedStyle = (b) => Object.entries(b.c).map(([k, v]) => `--c${k}:${v}`).join(';');

// One action group: a flipbook of <use> frames anchored at the cat's feet (0,0).
export function flipbook(actName, scale) {
  const a = ACT[actName];
  const n = a.frames.length;
  const T = (a.fd * n).toFixed(2);
  const k = scale; // whole pixels: 2 or 3 screen pixels per sprite pixel
  return a.frames.map((name, i) => {
    const f = SPRITES.frames[name];
    const x = a.anchor === 'r' ? -f.w + 14 : -Math.round(f.w / 2);
    const style = n > 1 ? ` style="animation:fb${n} ${T}s steps(1,end) infinite;animation-delay:-${(((n - i) % n) * a.fd).toFixed(2)}s"` : '';
    return `<use href="#s_${name}" transform="scale(${k}) translate(${x} ${-f.h})"${style}/>`;
  }).join('');
}

// A behaviour script is a list of segments {act, dur, x0, x1}. Returns CSS + SVG for one cat.
function animateCat(id, segs, startDir, phase = 0) {
  const T = segs.reduce((n, s) => n + s.dur, 0);
  const pct = (t) => ((t / T) * 100).toFixed(3);
  const pos = [];
  const dir = [];
  const vis = {};
  let t = 0;
  let d = startDir;
  const at = (x, y) => `transform:translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
  for (const s of segs) {
    if (s.x1 !== s.x0) d = s.x1 > s.x0 ? 1 : -1;
    const y0 = s.y0 || 0, y1 = s.y1 || 0;
    pos.push(`${pct(t)}%{${at(s.x0, y0)}}`);
    if (s.arc) {
      // a hop: a little parabola through a few keyframes
      for (const u of [0.2, 0.4, 0.6, 0.8]) {
        const x = s.x0 + (s.x1 - s.x0) * u;
        const y = y0 + (y1 - y0) * u - 4 * s.arc * u * (1 - u);
        pos.push(`${pct(t + s.dur * u)}%{${at(x, y)}}`);
      }
    }
    pos.push(`${pct(t + s.dur - 0.001)}%{${at(s.x1, y1)}}`);
    dir.push(`${pct(t)}%{transform:scaleX(${d})}`);
    for (const a of new Set(segs.map((x) => x.act))) {
      (vis[a] ||= []).push(`${pct(t)}%{opacity:${a === s.act ? 1 : 0}}`);
    }
    t += s.dur;
  }
  pos.push(`100%{${at(segs[0].x0, segs[0].y0 || 0)}}`);
  const css = [
    `@keyframes p${id}{${pos.join('')}}`,
    `@keyframes d${id}{${dir.join('')}100%{transform:scaleX(${startDir})}}`,
    ...Object.entries(vis).map(([a, k]) => `@keyframes v${id}${a}{${k.join('')}}`),
    `.p${id}{animation:p${id} ${T.toFixed(1)}s linear -${(phase * T).toFixed(1)}s infinite}`,
    `.d${id}{animation:d${id} ${T.toFixed(1)}s steps(1,end) -${(phase * T).toFixed(1)}s infinite}`,
    ...Object.keys(vis).map((a) => `.v${id}${a}{animation:v${id}${a} ${T.toFixed(1)}s steps(1,end) -${(phase * T).toFixed(1)}s infinite}`),
  ].join('\n');
  return { css, acts: Object.keys(vis), T };
}

// ---------------------------------------------------------------- behaviour scripts

function pick(rand, list) {
  return list[Math.floor(rand() * list.length)];
}

// Floor cats roam between random points and do things in between.
function roamScript(rand, kind, minX, maxX) {
  const segs = [];
  const start = minX + rand() * (maxX - minX);
  let x = start;
  const target = kind === 'zoomies' ? 34 : 46;
  const move = kind === 'zoomies' ? ['run', 'run', 'jump'] : kind === 'slow' ? ['walk'] : ['walk', 'walk', 'walk', 'run'];
  const stops =
    kind === 'zoomies' ? [['pounce', 1.2], ['cheer', 1.6], ['idle', 2], ['play', 3.2], ['roll', 2.6]]
      : kind === 'slow' ? [['idle', 5], ['groom', 4.4], ['stretch', 2], ['loaf', 6], ['idle', 4]]
        : [['idle', 4], ['groom', 4.4], ['play', 4.8], ['eat', 3.6], ['stretch', 2], ['roll', 2.6], ['pounce', 1.2], ['idle', 3]];
  let total = 0;
  while (total < target) {
    const act = pick(rand, move);
    const speed = ACT[act].speed;
    let nx = minX + rand() * (maxX - minX);
    const reach = Math.min(160, (maxX - minX) * 0.5);
    if (Math.abs(nx - x) < reach) nx = x > (minX + maxX) / 2 ? x - reach - rand() * reach : x + reach + rand() * reach;
    nx = Math.max(minX, Math.min(maxX, nx));
    const dur = Math.abs(nx - x) / speed;
    segs.push({ act, dur, x0: x, x1: nx });
    total += dur;
    x = nx;
    const [stop, sd] = pick(rand, stops);
    const dur2 = sd * (0.8 + rand() * 0.5);
    if (stop === 'pounce' || stop === 'jump') {
      const dir = x > (minX + maxX) / 2 ? -1 : 1;
      const nx2 = Math.max(minX, Math.min(maxX, x + dir * ACT.pounce.speed * dur2));
      segs.push({ act: 'pounce', dur: dur2, x0: x, x1: nx2 });
      x = nx2;
    } else segs.push({ act: stop, dur: dur2, x0: x, x1: x });
    total += dur2;
  }
  // head home so the loop is seamless
  const back = kind === 'zoomies' ? 'run' : 'walk';
  segs.push({ act: back, dur: Math.max(0.5, Math.abs(start - x) / ACT[back].speed), x0: x, x1: start });
  return segs;
}

// Loungers stay in their spot: mostly idle and grooming, short naps (never most of the time).
function loungeScript(rand, roomy) {
  const pool = roomy
    ? [['idle', 6], ['groom', 4.4], ['idle', 5], ['sleep', 7], ['cheer', 1.6], ['stretch', 2.2], ['loaf', 6], ['idle', 4]]
    : [['idle', 6], ['groom', 4.4], ['idle', 5], ['loaf', 6], ['cheer', 1.6], ['idle', 4]];
  const segs = [];
  let total = 0;
  let napped = 0;
  while (total < 44) {
    let [act, d] = pick(rand, pool);
    if ((act === 'sleep' || act === 'loaf') && (napped > 6 || !segs.length)) act = 'groom';
    const dur = d * (0.8 + rand() * 0.5);
    if (act === 'sleep' || act === 'loaf') napped += dur;
    if (segs.length && segs[segs.length - 1].act === act) continue;
    segs.push({ act, dur, x0: 0, x1: 0 });
    total += dur;
  }
  return segs;
}

// Perched cats don't just sit: they nap a while, hop down (step by step along the cat tree),
// go eat at the bowl, play or roll on the floor, then climb back up. Coordinates are absolute
// here and turned into offsets from the perch at the end.
function excursionScript(rand, spot, floor) {
  const abs = [];
  const nap = (secs) => {
    const pool = [['idle', 4], ['groom', 4.4], ['loaf', 6], ['sleep', 6], ['stretch', 2.2], ['idle', 3]];
    let total = 0;
    while (total < secs) {
      const [act, d] = pick(rand, pool);
      if (abs.length && abs[abs.length - 1].act === act) continue;
      const dur = d * (0.8 + rand() * 0.4);
      abs.push({ act, dur, x0: spot.x, x1: spot.x, y0: spot.y, y1: spot.y });
      total += dur;
    }
  };
  const path = [[spot.x, spot.y], ...(spot.down || [[spot.x + (rand() < 0.5 ? -40 : 40), floor.y]])];
  const hop = (a, b) => {
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    abs.push({ act: 'jump', dur: 0.5 + dist / 500, x0: a[0], x1: b[0], y0: a[1], y1: b[1], arc: 30 + Math.max(0, a[1] - b[1]) * 0.25 });
  };
  const go = (x0, x1, y) => {
    if (Math.abs(x1 - x0) < 2) return;
    const act = Math.abs(x1 - x0) > 260 && rand() < 0.5 ? 'run' : 'walk';
    abs.push({ act, dur: Math.abs(x1 - x0) / ACT[act].speed, x0, x1, y0: y, y1: y });
  };
  const stay = (act, secs, x, y) => abs.push({ act, dur: secs * (0.8 + rand() * 0.4), x0: x, x1: x, y0: y, y1: y });

  nap(12 + rand() * 22);
  for (let i = 1; i < path.length; i++) hop(path[i - 1], path[i]);
  let [x] = path[path.length - 1];
  const y = path[path.length - 1][1];
  // a snack first (approach the bowl from the right so the cat faces it), then some fun
  if (floor.bowl && rand() < 0.75) {
    const ex = floor.bowl + 34;
    if (x < ex + 20) { go(x, ex + 70, y); x = ex + 70; }
    go(x, ex, y); x = ex;
    stay('eat', 5, x, y);
  }
  for (let k = 0, n = rand() < 0.5 ? 1 : 2; k < n; k++) {
    const nx = floor.minX + rand() * (floor.maxX - floor.minX);
    go(x, nx, y); x = nx;
    const [act, secs] = pick(rand, [['play', 4.8], ['roll', 2.6], ['pounce', 1.2], ['groom', 4.4], ['stretch', 2.2], ['cheer', 1.6], ['idle', 3]]);
    stay(act, secs, x, y);
  }
  const land = path[path.length - 1][0];
  go(x, land, y);
  for (let i = path.length - 1; i > 0; i--) hop(path[i], path[i - 1]);
  nap(16 + rand() * 22);
  return abs.map((s) => ({ ...s, x0: s.x0 - spot.x, x1: s.x1 - spot.x, y0: s.y0 - spot.y, y1: s.y1 - spot.y }));
}

// ---------------------------------------------------------------- placing cats

// Lounge spots for cats of older repos: centre x, surface y, room (px).
const LOUNGE = [
  { x: 352, y: SILL_Y - 12, w: 112 },
  { x: 496, y: SILL_Y - 12, w: 112 },
  { x: 640, y: SILL_Y - 12, w: 112 },
  { x: 872, y: 164, w: 110 },
  { x: 842, y: 240, w: 84 },
  { x: 142, y: 242, w: 84 },
  { x: 356, y: 320, w: 110 },
  { x: 636, y: 320, w: 110 },
];
const LANES = [344, 380, 416];

// Where cats can be: the drawn pixel café by default; replaced by PHOTO_STAGE when the
// ChatGPT backgrounds in ./backgrounds are present.
let STAGE = { w: W, lanes: LANES, lounge: LOUNGE, loungeScale: 2, floorScale: null };
const PHOTO_STAGE = {
  // measured on the 1532x678 backgrounds: every y is the exact surface a cat stands or sits on
  w: 1532,
  lanes: [600, 616, 630],          // the floor; leaves room for the name tags under the front row
  loungeScale: 3,
  floorScale: 3,
  minX: 120,
  maxX: 1250,                      // stay left of the cat tree's base
  bowl: 330,                       // food bowl on the floor, in front of the cabinet
  // perches, each with its way down to the floor (hops, in order)
  lounge: [
    { x: 600, y: 478, w: 112, down: [[640, 616]] },                        // window sill
    { x: 780, y: 478, w: 112, down: [[740, 616]] },
    { x: 950, y: 478, w: 84, down: [[990, 616]] },
    { x: 1425, y: 262, w: 84, down: [[1330, 382], [1395, 524], [1240, 616]] }, // cat tree: top
    { x: 1320, y: 382, w: 84, down: [[1395, 524], [1240, 616]] },              // cat tree: middle
    { x: 1250, y: 588, w: 112, down: [[1190, 616]] },                        // the round pouf
    { x: 1398, y: 524, w: 84, down: [[1240, 616]] },                         // cat tree: lower
  ],
};

// name tag: a dark pill with the language dot and the repo name, under the cat's feet,
// big enough to read when GitHub shrinks the picture. CAFE_TAGS=off hides them.
const SHOW_TAGS = env.CAFE_TAGS !== 'off';
function label(text, cx, y, colour, max = 14) {
  const name = text.length > max ? `${text.slice(0, max - 1)}…` : text;
  const w = Math.round(name.length * 12.1 + 40);
  const x = Math.round(cx - w / 2);
  return `<g class="t">` +
    `<rect x="${x}" y="${y - 15}" width="${w}" height="30" rx="15" fill="#1a1024" opacity=".85"/>` +
    `<rect x="${x + 11}" y="${y - 6}" width="12" height="12" rx="6" fill="${colour}"/>` +
    `<text x="${x + 30}" y="${y + 7}" class="name">${esc(name)}</text></g>`;
}

// which breed each repo gets (same rule the café uses), for other cards
export function breedsFor(repos) {
  const taken = new Set();
  const out = {};
  [...repos].sort((a, b) => b.stars - a.stars || b.pushedAt - a.pushedAt).forEach((r) => {
    let bi = hash(r.name) % BREEDS.length;
    for (let k = 0; k < BREEDS.length && taken.has(bi); k++) bi = (bi + 1) % BREEDS.length;
    taken.add(bi);
    out[r.name] = BREEDS[bi];
  });
  return out;
}

function buildCats(repos, runSeed) {
  const now = Date.now();
  const maxStars = Math.max(1, ...repos.map((r) => r.stars));
  const css = [];
  const items = [];
  const runRand = rng(runSeed);
  const spots = [...STAGE.lounge].sort(() => runRand() - 0.5);
  const used = new Set(['yarn']);
  const takenBreeds = new Set();
  let lounge = 0;
  let older = 0;
  let awake = 0;
  const floor = [];

  repos.forEach((repo, i) => {
    const h = hash(repo.name);
    const rand = rng(h ^ runSeed);
    let bi = h % BREEDS.length;
    for (let k = 0; k < BREEDS.length && takenBreeds.has(bi); k++) bi = (bi + 1) % BREEDS.length;
    takenBreeds.add(bi);
    const breed = BREEDS[bi];
    const collar = langColor(repo.language);
    const size = Math.log10(repo.stars + 1) / Math.log10(maxStars + 1) >= 0.88 ? 3 : 2; // pixel size: popular repos are bigger cats
    const age = (now - repo.pushedAt) / DAY;
    const zoomies = age <= ZOOMIES_DAYS;
    const active = age <= WANDER_DAYS;
    if (active) awake++;
    const tip = `<title>${esc(repo.name)} · ${breed.name} · ★${repo.stars}${repo.language ? ` · ${esc(repo.language)}` : ''}</title>`;

    let segs;
    let baseX;
    let groundY;
    let scale = STAGE.floorScale || size;
    let stroll = false;
    if (!active) stroll = lounge >= spots.length || older++ % 4 === 3;

    if (!active && !stroll) {
      const spot = spots[lounge++];
      scale = STAGE.loungeScale;
      segs = spot.down || STAGE.bowl ? excursionScript(rand, spot, { y: STAGE.floorY || 616, minX: STAGE.minX ?? 60, maxX: STAGE.maxX ?? STAGE.w - 60, bowl: STAGE.bowl }) : loungeScript(rand, spot.w >= 110);
      baseX = spot.x;
      groundY = spot.y;
    } else {
      // floor cats get their lane and patch of floor once everyone is counted
      floor.push({ i, repo, rand, scale, breed, collar, tip, kind: zoomies ? 'zoomies' : active ? 'normal' : 'slow' });
      return;
    }
    emit(i, repo, rand, segs, baseX, groundY, scale, breed, collar, tip);
  });

  // spread floor cats over the lanes; each gets its own stretch of floor so they don't pile up
  const lanes = STAGE.lanes.map(() => []);
  floor.forEach((c, k) => lanes[k % STAGE.lanes.length].push(c));
  lanes.forEach((cats, li) => {
    const minX = STAGE.minX ?? 60;
    const maxX = STAGE.maxX ?? STAGE.w - 60;
    const span = (maxX - minX) / Math.max(1, cats.length);
    cats.forEach((c, k) => {
      const lo = minX + k * span;
      const hi = lo + span;
      const pad = Math.min(40, span * 0.15);
      const segs = roamScript(c.rand, c.kind, Math.max(minX, lo - pad), Math.min(maxX, hi + pad));
      emit(c.i, c.repo, c.rand, segs, 0, STAGE.lanes[li], c.scale, c.breed, c.collar, c.tip);
    });
  });

  function emit(i, repo, rand, segs, baseX, groundY, scale, breed, collar, tip) {
    const id = `c${i}`;
    const startDir = rand() < 0.5 ? 1 : -1;
    const anim = animateCat(id, segs, startDir, rand());
    css.push(anim.css);
    anim.acts.forEach((a) => ACT[a].frames.forEach((f) => used.add(f)));

    const groups = anim.acts.map((a) => `<g class="v${id}${a}">${flipbook(a, scale)}</g>`).join('');
    const zz = anim.acts.filter((a) => ACT[a].zz).map((a) =>
      `<g class="v${id}${a}">${['z', 'z', 'Z'].map((z, k) =>
        `<text class="t zz" style="animation-delay:${(k * 0.7).toFixed(1)}s" x="${6 * scale}" y="${-20 * scale}" font-size="${9 + k * 2}">${z}</text>`).join('')}</g>`).join('');
    const shadow = `<ellipse cx="0" cy="-1" rx="${10 * scale}" ry="3" fill="#2b1a14" opacity=".18"/>`;
    const svg =
      `<g>${tip}<g transform="translate(${baseX} ${groundY})"><g class="p${id}">` +
      shadow +
      `<g class="d${id}"><g style="${breedStyle(breed)}">${groups}</g></g>${zz}` +
      (SHOW_TAGS ? label(repo.name, 0, STAGE.floorScale ? 26 : 14, collar) : '') +
      `</g></g></g>`;
    items.push({ y: groundY, svg });
  }

  items.sort((a, b) => a.y - b.y);
  return { css: css.join('\n'), svg: items.map((c) => c.svg).join(''), used, awake };
}


// ================================================================ photo café (ChatGPT backgrounds)

const BG_DIR = new URL('./backgrounds/', import.meta.url);
const BG_META = (() => { try { return JSON.parse(readFileSync(new URL('meta.json', BG_DIR), 'utf8')); } catch { return null; } })();
const PHOTO_WIN = BG_META?.window || { x: 390, y: 106, w: 756, h: 356 }; // window glass (screen px)

// ---- the date, for holidays and the moon (CAFE_DATE=YYYY-MM-DD to test a day)
function localDate() {
  if (env.CAFE_DATE) { const [y, m, d] = env.CAFE_DATE.split('-').map(Number); return { y, m, d }; }
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: env.CAFE_TZ || 'UTC' })
      .formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
  } catch {
    const n = new Date(); return { y: n.getUTCFullYear(), m: n.getUTCMonth() + 1, d: n.getUTCDate() };
  }
}
// 0 = new moon, 0.5 = full moon
function moonPhase({ y, m, d }) {
  const syn = 29.530588853;
  const days = (Date.UTC(y, m - 1, d, 12) - Date.UTC(2000, 0, 6, 18, 14)) / 864e5;
  return (((days % syn) + syn) % syn) / syn;
}
const holidayOf = ({ m, d }, hour) =>
  (m === 10 && d >= 15) ? 'halloween'
    : (m === 12 && d === 31 && hour >= 18) || (m === 1 && d === 1 && hour < 3) ? 'newyear'
      : m === 12 ? 'december' : null;

// little pixel pictures: one character per pixel, '.' is empty
function pixmap(rows, colours, x, y, p) {
  let s = '';
  rows.forEach((row, j) => {
    let i = 0;
    while (i < row.length) {
      const ch = row[i];
      let e = i + 1;
      while (e < row.length && row[e] === ch) e++;
      if (colours[ch]) s += `<rect x="${x + i * p}" y="${y + j * p}" width="${(e - i) * p}" height="${p}" fill="${colours[ch]}"/>`;
      i = e;
    }
  });
  return s;
}
const BAT = ['x.........x', 'xx..x.x..xx', '.xxxxxxxxx.', '...x...x...'];
const BAT2 = ['...........', 'x...x.x...x', 'xxxxxxxxxxx', '...x...x...'];
const PUMPKIN = ['....gg.....', '.ooOoooOoo.', 'ooOoooooOoo', 'oO.y.o.y.Oo', 'oOoooooooOo', 'oO.yyyyy.Oo', 'ooOy.y.yOoo', '.ooOoooOoo.', '..ooooooo..'];

// ---- the sky behind the buildings: stars, moon, sun, rainbow, shooting stars, lightning, fireworks, bats
function skyFx(time, weather, season, date, holiday, rand) {
  const W = PHOTO_WIN;
  let s = '';
  // twinkling stars on clear winter nights (that view's painted snowflakes were removed)
  if (time === 'night' && season === 'winter' && weather === 'clear') {
    for (let i = 0; i < 34; i++) {
      const x = W.x + Math.floor(rand() * W.w / 2) * 2, y = W.y + Math.floor(rand() * W.h * 0.22) * 2;
      s += `<rect class="tw2" style="animation-delay:-${(rand() * 3).toFixed(1)}s" x="${x}" y="${y}" width="${rand() < 0.3 ? 4 : 2}" height="${rand() < 0.3 ? 4 : 2}" fill="#fff6dc"/>`;
    }
  }
  // shooting stars on clear nights
  if (time === 'night' && weather === 'clear') {
    for (let k = 0; k < 2; k++) {
      const x = W.x + W.w * (0.35 + rand() * 0.5), y = W.y + 16 + rand() * 50, d = 9 + k * 6 + rand() * 4;
      s += `<g class="shoot" style="animation-duration:${d.toFixed(1)}s;animation-delay:-${(rand() * d).toFixed(1)}s"><path d="M${x.toFixed(0)} ${y.toFixed(0)}l46 -16" stroke="#fff6d8" stroke-width="2" opacity=".9"/><rect x="${(x - 2).toFixed(0)}" y="${(y - 2).toFixed(0)}" width="4" height="4" fill="#ffffff"/></g>`;
    }
  }
  // storms: a lightning bolt and a flash of the whole sky, on and off
  if (weather === 'storm') {
    const x = W.x + W.w * (0.38 + rand() * 0.25), y0 = W.y + 10;
    const zig = [[0, 0], [-26, 70], [-4, 70], [-36, 150], [-12, 150], [-50, 236]];
    const d = zig.map(([dx, dy], i) => `${i ? 'L' : 'M'}${(x + dx).toFixed(0)} ${y0 + dy}`).join('');
    s += `<g class="bolt"><path d="${d}" stroke="#b9d4ff" stroke-width="14" fill="none" opacity=".35"/><path d="${d}" stroke="#e6f0ff" stroke-width="7" fill="none"/><path d="${d}" stroke="#ffffff" stroke-width="3" fill="none"/></g>`;
    s += `<rect class="flash" x="${W.x}" y="${W.y}" width="${W.w}" height="${W.h}" fill="#e8f0ff"/>`;
  }
  if (holiday === 'newyear' && time === 'night') {
    ['#ff6b8a', '#ffd25a', '#7ad8ff', '#b88cff', '#8cff9a', '#ff9a5a'].forEach((c, k) => {
      const x = W.x + W.w * (0.3 + rand() * 0.6), y = W.y + 40 + rand() * 80, d = 2.4 + rand() * 1.6;
      let dots = '';
      for (let a = 0; a < 16; a++) {
        const an = (a / 16) * 2 * Math.PI;
        for (const [rr, sz] of [[48, 6], [30, 4]]) dots += `<rect x="${(Math.cos(an) * rr - sz / 2).toFixed(0)}" y="${(Math.sin(an) * rr - sz / 2).toFixed(0)}" width="${sz}" height="${sz}" fill="${c}"/>`;
      }
      s += `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)})"><g class="burst" style="animation-duration:${d.toFixed(1)}s;animation-delay:-${(k * 0.7).toFixed(1)}s">${dots}<rect x="-3" y="-3" width="6" height="6" fill="#ffffff"/></g></g>`;
    });
  }
  if (holiday === 'halloween') {
    const c = time === 'day' ? '#3a2a44' : '#120c1a';
    for (let k = 0; k < 4; k++) {
      const y = W.y + 30 + rand() * W.h * 0.35, d = 10 + rand() * 8;
      s += `<g class="bat" style="animation-duration:${d.toFixed(1)}s;animation-delay:-${(rand() * d).toFixed(1)}s"><g transform="translate(${W.x - 40} ${y.toFixed(0)})"><g class="flapA">${pixmap(BAT, { x: c }, 0, 0, 3)}</g><g class="flapB">${pixmap(BAT2, { x: c }, 0, 0, 3)}</g></g></g>`;
    }
  }
  return s;
}

// ---- in front of the city but behind the glass: rain, snow, petals, leaves, fireflies, fog
function weatherFx(season, time, weather, rand) {
  const W = PHOTO_WIN;
  let s = '';
  const top = (w = 0) => `x="${W.x + Math.floor(rand() * (W.w + w))}" y="${W.y - 14}"`;
  if (weather === 'rain' || weather === 'storm') {
    for (let i = 0; i < (weather === 'storm' ? 90 : 60); i++) {
      const d = 0.5 + rand() * 0.3;
      s += `<rect class="prain" style="animation-duration:${d.toFixed(2)}s;animation-delay:-${(rand() * d).toFixed(2)}s" ${top(30)} width="2" height="12" fill="#d8e6f8" opacity=".5"/>`;
    }
  }
  if (weather === 'snow') {
    for (let i = 0; i < 60; i++) {
      const d = 6 + rand() * 5;
      s += `<rect class="psnow" style="animation-duration:${d.toFixed(1)}s;animation-delay:-${(rand() * d).toFixed(1)}s" ${top()} width="4" height="4" fill="#ffffff" opacity=".9"/>`;
    }
  }
  const calm = !['rain', 'storm', 'snow'].includes(weather);
  // petals and leaves: little pixel shapes that tumble (flip) and drift sideways in the breeze,
  // so they never read as snow
  const drifters = (n, shapes, palettes, minD, spanD) => {
    let out = '';
    for (let i = 0; i < n; i++) {
      const d = minD + rand() * spanD;
      const x = W.x - 80 + Math.floor(rand() * (W.w - 40)), y = W.y - 20 - Math.floor(rand() * 40);
      const shape = shapes[i % shapes.length], pal = palettes[i % palettes.length];
      const flip = (1.1 + rand() * 1.2).toFixed(1);
      out += `<g class="drift2" style="animation-duration:${d.toFixed(1)}s;animation-delay:-${(rand() * d).toFixed(1)}s"><g transform="translate(${x} ${y})"><g class="tumble" style="animation-duration:${flip}s;animation-delay:-${(rand() * 2).toFixed(1)}s">${pixmap(shape, pal, -8, -6, 4)}</g></g></g>`;
    }
    return out;
  };
  if (season === 'spring' && calm) {
    const PETAL = [['.ab.', 'abbc', '.bc.'], ['.aa..', 'abbbc', '..bc.']];
    s += drifters(30, PETAL, [{ a: '#ffe4ef', b: '#f9a8c8', c: '#e07aa3' }, { a: '#fff0f6', b: '#ffc2da', c: '#ec8fb5' }], 11, 7);
  }
  if (season === 'autumn' && weather !== 'snow') {
    const LEAF = [['..a.', '.abb', 'abbc', '.bc.', 'c...'], ['.aa.', 'abbc', 'abbc', '.cc.']];
    s += drifters(16, LEAF, [{ a: '#f2a03a', b: '#d9572b', c: '#8c3a1e' }, { a: '#f6cf55', b: '#e8902e', c: '#9a5a1c' }, { a: '#e86a4a', b: '#c23a2a', c: '#7a2418' }], 9, 6);
  }
  if (season === 'summer' && time === 'night' && calm) {
    for (let i = 0; i < 14; i++) {
      const x = W.x + 20 + rand() * (W.w - 40), y = W.y + W.h * (0.45 + rand() * 0.5), d = 6 + rand() * 5;
      s += `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)})"><g class="ffly" style="animation-duration:${d.toFixed(1)}s;animation-delay:-${(rand() * d).toFixed(1)}s"><g class="fglow" style="animation-delay:-${(rand() * 2).toFixed(1)}s"><circle r="6" fill="#fff59a" opacity=".25"/><rect x="-2" y="-2" width="4" height="4" fill="#fff8b0"/></g></g></g>`;
    }
  }
  if (weather === 'fog') {
    s += `<filter id="mist" x="-30%" y="-80%" width="160%" height="260%"><feGaussianBlur stdDeviation="14"/></filter>`;
    s += `<rect x="${W.x}" y="${W.y}" width="${W.w}" height="${W.h}" fill="#e6e1ef" opacity=".22"/>`;
    for (let i = 0; i < 7; i++) {
      const y = W.y + W.h * (0.25 + 0.1 * i) , rx = 160 + rand() * 120, d = 40 + rand() * 30;
      s += `<g class="mistdrift" style="animation-duration:${d.toFixed(0)}s;animation-delay:-${(rand() * d).toFixed(0)}s"><ellipse cx="${W.x - rx}" cy="${y.toFixed(0)}" rx="${rx.toFixed(0)}" ry="${(18 + rand() * 16).toFixed(0)}" fill="#f1edf7" opacity="${(0.35 + rand() * 0.25).toFixed(2)}" filter="url(#mist)"/></g>`;
    }
  }
  return s;
}

// ---- inside the room, in front: the fire's glow, string lights, pumpkins
function roomFx(season, time, holiday, rand) {
  let s = '';
  const F = BG_META.fire;
  if (season === 'winter' && F) {
    s += `<circle class="fireglow" cx="${F.x}" cy="${F.y}" r="80" fill="#ff9a3c"/>`;
    for (let k = 0; k < 4; k++) {
      const d = 1.8 + rand() * 1.2;
      s += `<rect class="spark" style="animation-duration:${d.toFixed(1)}s;animation-delay:-${(rand() * d).toFixed(1)}s" x="${F.x - 20 + Math.floor(rand() * 40)}" y="${F.y - 10}" width="3" height="3" fill="#ffd36a"/>`;
    }
  }
  if (holiday === 'december' || holiday === 'newyear') {
    const W = PHOTO_WIN, x0 = W.x - 10, x1 = W.x + W.w + 10, y = W.y - 10;
    const n = 18, step = (x1 - x0) / n;
    let wire = `M${x0} ${y}`, bulbs = '';
    for (let i = 0; i < n; i++) {
      const a = x0 + i * step, b = a + step;
      wire += ` Q${(a + b) / 2} ${y + 22} ${b} ${y}`;
      const bx = Math.round(a + step / 2), by = y + 11;
      const c = ['#ff5a6e', '#ffd25a', '#6ad2ff', '#8cff8a', '#d58cff'][i % 5];
      bulbs += `<g class="bulb${i % 2 ? '2' : ''}"><rect x="${bx - 3}" y="${by}" width="6" height="8" fill="${c}"/><circle cx="${bx}" cy="${by + 5}" r="7" fill="${c}" opacity=".3"/></g><rect x="${bx - 2}" y="${by - 3}" width="4" height="3" fill="#2a1d24"/>`;
    }
    s += `<path d="${wire}" stroke="#2a1d24" stroke-width="2" fill="none"/>${bulbs}`;
  }
  if (holiday === 'halloween') {
    const glow = time === 'night' || time === 'sunset';
    const col = { g: '#5a8a3a', o: '#e8782a', O: '#b8521c', y: glow ? '#ffd45a' : '#4a2410' };
    for (const [x, y] of BG_META.pumpkins || [[268, 450], [1010, 452]]) {
      if (glow) s += `<circle cx="${x + 22}" cy="${y + 20}" r="26" fill="#ffb347" opacity=".22"/>`;
      s += pixmap(PUMPKIN, col, x, y, 4);
    }
  }
  return s;
}


// the live menu, drawn over the board in the background (native units, drawn at 2x).
// When the painting keeps its own "MENU" heading (rowsTop), only the rows are drawn, centred under it.
function photoMenu(sc, stats, weather, phase) {
  const { board, chalk } = sc;
  const [x0, y0, x1, y1] = board.map((v) => Math.round(v / 2));
  const bw = x1 - x0;
  let s = '';
  let top;
  if (sc.rowsTop) {
    top = Math.round(sc.rowsTop / 2) + Math.max(2, Math.round((y1 - Math.round(sc.rowsTop / 2) - 50) / 2));
  } else {
    const bx = x0 + 4, by = y0 + 4, bh = y1 - y0 - 8;
    s += N(bx, by, bw - 8, bh, `rgb(${chalk.join(',')})`);
    const cx = x0 + Math.round(bw / 2);
    const head = by + Math.max(3, Math.round((bh - 62) / 2));
    s += ptext('MENU', cx, head, P.gold, 'c') + N(bx + 8, head + 3, Math.max(0, bw / 2 - 26), 1, P.goldLo) + N(cx + 18, head + 3, Math.max(0, bw / 2 - 26), 1, P.goldLo);
    top = head + 12;
  }
  // short rows in 1.5x letters so they stay readable when GitHub shrinks the picture
  const K = 1.5;
  const skyIcon = weather === 'clear' && phase === 'night' ? 'night' : weather;
  // each row is a short phrase; if it is too wide for the board it becomes icon + number
  // only what matters about the work: how many repos, stars, and the main language
  const LANG_SHORT = { JavaScript: 'JS', TypeScript: 'TS', 'Jupyter Notebook': 'JUPYTER', 'C++': 'C++', 'C#': 'C#' };
  const lang = stats.topLang ? (LANG_SHORT[stats.topLang] || stats.topLang).toUpperCase() : '';
  const rows = [
    ['repo', fmt(stats.repos), 'REPOS'],
    ['star', fmt(stats.stars), 'STARS'],
    ...(lang ? [['cup', lang, 'MOSTLY']] : []),
  ];
  const room = bw - 6;
  const lines = rows.map(([ic, value, unit]) => {
    const phrase = unit === 'MOSTLY' ? `MOSTLY ${value}` : unit ? `${value} ${unit}` : value;
    if (canPixelText(phrase) && ptextWidth(phrase, K) <= room) return { ic: null, v: phrase, w: ptextWidth(phrase, K) };
    let v = canPixelText(value) ? value : '?';
    while (ptextWidth(v, K) > room - 7 * K - 4 && v.length > 2) v = v.slice(0, -1);
    return { ic, v, w: 7 * K + 4 + ptextWidth(v, K) };
  });
  const step = 7 * K + 6;
  const block = lines.length * step - 6;
  const rt = sc.rowsTop ? Math.round(sc.rowsTop / 2) : top - 12;
  const start = rt + Math.max(2, Math.round((y1 - rt - block) / 2));
  lines.forEach(({ ic, v, w }, i) => {
    const y = start + i * step;
    const lx = x0 + Math.round((bw - w) / 2);
    if (ic) s += `<g transform="translate(${lx} ${y}) scale(${K})">${icon(ic, 0, 0, ic === 'star' ? P.gold : P.chalkDim)}</g>`;
    s += ptext(v, ic ? lx + 7 * K + 4 : lx, y, P.chalkLine, 'l', K);
  });
  return `<g transform="scale(2)">${s}</g>`;
}

// the hanging sign above the window: "<Name>'s Cat Cafe" in a baked two-tone bitmap font
// (backgrounds/signfont.json) sized and coloured like ChatGPT's painted lettering.
let SIGN_FONT;
function signText(text, cx, cy, ink, soft) {
  SIGN_FONT ??= JSON.parse(readFileSync(new URL('signfont.json', BG_DIR), 'utf8'));
  const { height, glyphs } = SIGN_FONT;
  const chars = [...text].map((c) => glyphs[c] || glyphs['?']);
  const width = chars.reduce((n, [adv]) => n + adv, 0);
  let x = Math.round(cx - width / 2) - 1;
  const y0 = Math.round(cy - height / 2) + 1;
  const runs = { 1: [], 2: [] };
  for (const [adv, rows] of chars) {
    rows.forEach((row, ry) => {
      let k = 0;
      while (k < row.length) {
        const t = row[k];
        let e = k;
        while (e < row.length && row[e] === t) e++;
        if (t !== '0') runs[t].push(`M${x + k} ${y0 + ry}h${e - k}v1h-${e - k}z`);
        k = e;
      }
    });
    x += adv;
  }
  return { width, svg: `<path fill="${soft}" d="${runs[1].join('')}"/><path fill="${ink}" d="${runs[2].join('')}"/>` };
}

function photoSign(sc, owner) {
  if (!sc.sign) return '';
  const [x0, y0, x1, y1] = sc.sign.map((v) => v / 2);
  const plank = sc.plank || [40, 24, 40];
  const ink = [248, 239, 241];
  const soft = `rgb(${ink.map((v, i) => Math.round((v + plank[i]) / 2)).join(',')})`;
  const room = x1 - x0 - 6;
  for (const text of [`${owner} Cat Cafe`, `${owner} Cafe`, 'Cat Cafe']) {
    const t = signText(text, (x0 + x1) / 2, (y0 + y1) / 2, `rgb(${ink.join(',')})`, soft);
    if (t.width <= room) return `<g transform="scale(2)">${t.svg}</g>`;
  }
  return '';
}

// a little food bowl with kibble, where the cats come to eat (feet line y, screen px)
function foodBowl(cx, y) {
  const p = 4;
  const r = (x, yy, w, h, c) => `<rect x="${cx + x * p}" y="${y + yy * p}" width="${w * p}" height="${h * p}" fill="${c}"/>`;
  return `<g>${r(-8, -1, 16, 1, '#1a1024')}` +
    r(-7, -5, 14, 4, '#8e5cc0') + r(-8, -6, 16, 2, '#b27ee0') + r(-6, -2, 12, 1, '#6c4294') +
    r(-6, -7, 12, 1, '#7a4a2a') + r(-5, -8, 3, 1, '#a8693e') + r(-1, -8, 3, 1, '#c27f4c') + r(3, -8, 2, 1, '#a8693e') +
    r(-2, -4, 4, 1, '#e6c1ff') + `</g>`;
}

// the room follows the light outside: dimmer and bluer at night with the lanterns glowing,
// warmer at sunset, a little rosy at sunrise
function roomLight(time) {
  const { width: w, height: h } = BG_META;
  const W = PHOTO_WIN;
  // the whole room except the glass (the view has its own light)
  const room = (fill, op) => `<path fill-rule="evenodd" d="M0 0H${w}V${h}H0Z M${W.x} ${W.y}h${W.w}v${W.h}h${-W.w}Z" fill="${fill}" opacity="${op}"/>`;
  if (time === 'night') return room('#140c33', 0.3);
  if (time === 'sunset') return room('#ff8a3c', 0.06);
  if (time === 'sunrise') return room('#ffb4c8', 0.05);
  return '';
}

// which ChatGPT view to show: the season's view for this time of day, or its snowy / foggy /
// cloudy one when the weather calls for it; falls back to the nearest time that exists
function pickView(season, time, weather) {
  const V = BG_META.views || {};
  const s = V[season] || V.summer || Object.values(V)[0] || {};
  const dark = time === 'night' || time === 'sunset';
  if (weather === 'snow' && (s.snow || s.snownight)) return dark ? (s.snownight || s.snow) : (s.snow || s.snownight);
  if (weather === 'fog' && s.fog && !dark) return s.fog;
  if ((weather === 'cloudy' || weather === 'rain') && s.cloudy && !dark) return s.cloudy;
  const order = { sunrise: ['sunrise', 'day', 'sunset', 'night'], day: ['day', 'sunrise', 'sunset', 'night'],
    sunset: ['sunset', 'sunrise', 'day', 'night'], night: ['night', 'sunset', 'sunrise', 'day'] }[time];
  for (const t of order) if (s[t]) return s[t];
  return Object.values(s)[0];
}

function photoScene(season, stats, weather, phase, seed, owner, date, hour) {
  const time = { dawn: 'sunrise', day: 'day', sunset: 'sunset', night: 'night' }[phase];
  const holiday = holidayOf(date, hour);
  const rand = rng(seed ^ 0x5eed);
  const W = PHOTO_WIN;
  const img = (file, x, y, w, h) => `<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none" style="image-rendering:crisp-edges;image-rendering:pixelated" href="data:image/png;base64,${readFileSync(new URL(file, BG_DIR)).toString('base64')}"/>`;
  // grey the view a little for rain, storms and clouds (the views are painted in fair weather)
  const tint = { rain: 0.3, storm: 0.45, cloudy: 0.2 }[weather] || 0;
  const view = pickView(season, time, weather);
  const room = BG_META;
  return `<clipPath id="pwin"><rect x="${W.x}" y="${W.y}" width="${W.w}" height="${W.h}"/></clipPath>` +
    `<g clip-path="url(#pwin)">` +
    img(view, W.x, W.y, W.w, W.h) +
    (tint ? `<rect x="${W.x}" y="${W.y}" width="${W.w}" height="${W.h}" fill="#4a4d6e" opacity="${tint}"/>` : '') +
    skyFx(time, weather, season, date, holiday, rand) +
    weatherFx(season, time, weather, rand) +
    `</g>` +
    img(room.room, 0, 0, room.width, room.height) +
    roomLight(time) +
    roomFx(season, time, holiday, rand) +
    photoMenu(room, stats, weather, phase) + photoSign(room, owner) + (STAGE.bowl ? foodBowl(STAGE.bowl, (STAGE.floorY || 616) + 2) : '');
}

// ================================================================ assemble

async function render(user, allRepos, nick) {
  const owner = /s$/i.test(nick) ? `${nick}'` : `${nick}'s`;
  const now = Date.now();
  const hour = localHour();
  const month = localMonth();
  const phase = phaseOf(hour);
  const season = seasonOf(month);
  const runSeed = hash(`${user}:${new Date().toISOString().slice(0, 13)}`); // changes every hour
  let weather = await pickWeather(season, runSeed);

  const repos = [...allRepos].sort((a, b) => b.stars - a.stars || b.pushedAt - a.pushedAt).slice(0, MAX_CATS);
  const photo = BG_META && env.CAFE_STYLE !== 'pixel';
  if (photo) STAGE = BG_META.stage || PHOTO_STAGE;
  const date = localDate();
  const cats = buildCats(repos, runSeed);
  const icon = { clear: phase === 'night' ? '☾' : '☀', cloudy: '☁', rain: '☂', storm: '⚡', snow: '❄', fog: '≋' }[weather];
  const langCount = {};
  for (const r of allRepos) if (r.language) langCount[r.language] = (langCount[r.language] || 0) + 1;
  const stats = {
    repos: allRepos.length,
    stars: allRepos.reduce((n, r) => n + r.stars, 0),
    season,
    icon,
    awake: cats.awake,
    cats: repos.length,
    owner,
    topLang: Object.entries(langCount).sort((a, b) => b[1] - a[1])[0]?.[0],
  };
  const fbCss = [...new Set(Object.values(ACT).map((a) => a.frames.length))].filter((n) => n > 1)
    .map((n) => `@keyframes fb${n}{0%{opacity:1}${(100 / n).toFixed(3)}%,100%{opacity:0}}`).join('\n');
  const empty = repos.length ? '' : `<text x="${(photo ? BG_META.width : W) / 2}" y="390" class="t name" text-anchor="middle">no public repos yet, the cats are on their way</text>`;

  const CW = photo ? BG_META.width : W;
  const CH = photo ? BG_META.height : H;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CW}" height="${CH}" viewBox="0 0 ${CW} ${CH}" shape-rendering="crispEdges" role="img" aria-label="${esc(owner)} cat café: each cat is one of @${esc(user)}'s public repositories">
<title>${esc(owner)} cat café · ${weather} ${phase}</title>
<defs>
${spriteDefs(cats.used)}
<clipPath id="card"><rect width="${CW}" height="${CH}" rx="16" ry="16"/></clipPath>
</defs>
<style>
.t{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace}
.name{font-size:${photo ? 20 : 10}px;font-weight:700;fill:#fbeedd}
.name.hot{fill:#ffd27a}
.chalk{fill:#e9efe6}.dim{fill:#b9c7bf}
.foot{font-size:11px;fill:#b39cc8}.strong{fill:#f5e9f4;font-weight:700}
.zz{fill:#dbe8ff;font-weight:700;opacity:0;animation:zz 2.4s linear infinite}
@keyframes zz{0%{opacity:0;transform:translate(0,0)}25%{opacity:1}100%{opacity:0;transform:translate(10px,-22px)}}
.steam{opacity:0;animation:steam 2.4s ease-out infinite}
@keyframes steam{0%{opacity:0;transform:translateY(0)}30%{opacity:.7}100%{opacity:0;transform:translateY(-11px)}}
.note{opacity:0;animation:note 3.9s ease-out infinite}
@keyframes note{0%{opacity:0;transform:translate(0,0)}20%{opacity:1}100%{opacity:0;transform:translate(13px,-30px)}}
.flame{animation:flame .6s steps(1) infinite}@keyframes flame{50%{transform:translateY(1px);opacity:.75}}
.tw{animation:tw 2.2s steps(1) infinite}@keyframes tw{50%{opacity:.2}}
.win{animation:win 12s steps(1) infinite}@keyframes win{80%{opacity:0}}
.bulb{animation:bulb 3s ease-in-out infinite}@keyframes bulb{50%{opacity:.45}}
.glow{animation:glow 5s ease-in-out infinite}@keyframes glow{50%{opacity:.6}}
.beam{animation:beam 8s ease-in-out infinite}@keyframes beam{50%{opacity:.11}}
.swing{transform-origin:461px 88px;animation:swing 2.2s ease-in-out infinite alternate}
@keyframes swing{from{transform:rotate(-12deg)}to{transform:rotate(12deg)}}
.drift{animation-name:drift;animation-timing-function:linear;animation-iteration-count:infinite}
@keyframes drift{from{transform:translateX(0)}to{transform:translateX(${WIN.w + 130}px)}}
.rain{animation-name:rain;animation-timing-function:linear;animation-iteration-count:infinite}
@keyframes rain{from{transform:translate(0,0)}to{transform:translate(-7px,${WIN.h + 10}px)}}
.snow{animation-name:snow;animation-timing-function:linear;animation-iteration-count:infinite}
@keyframes snow{0%{transform:translate(0,0)}25%{transform:translate(3px,${Math.round(WIN.h * 0.25)}px)}50%{transform:translate(-2px,${Math.round(WIN.h * 0.5)}px)}75%{transform:translate(2px,${Math.round(WIN.h * 0.75)}px)}100%{transform:translate(0,${WIN.h + 5}px)}}
.drip{animation:drip 6s linear infinite}@keyframes drip{0%,60%{transform:translateY(0)}100%{transform:translateY(13px);opacity:0}}
.prain{animation-name:prain;animation-timing-function:linear;animation-iteration-count:infinite}
@keyframes prain{from{transform:translate(0,0)}to{transform:translate(-14px,${PHOTO_WIN.h + 20}px)}}
.psnow{animation-name:psnow;animation-timing-function:linear;animation-iteration-count:infinite}
@keyframes psnow{0%{transform:translate(0,0)}25%{transform:translate(6px,${PHOTO_WIN.h * 0.25}px)}50%{transform:translate(-4px,${PHOTO_WIN.h * 0.5}px)}75%{transform:translate(5px,${PHOTO_WIN.h * 0.75}px)}100%{transform:translate(0,${PHOTO_WIN.h + 10}px)}}
.pdrift{animation-name:pdrift;animation-timing-function:linear;animation-iteration-count:infinite}
@keyframes pdrift{from{transform:translateX(0)}to{transform:translateX(${PHOTO_WIN.w + 300}px)}}
.flash{opacity:0;animation:flash 9s steps(1) infinite}@keyframes flash{0%{opacity:0}62%{opacity:.4}63%{opacity:0}65%{opacity:.25}66.5%{opacity:0}}
.bolt{opacity:0;animation:bolt 9s steps(1) infinite}@keyframes bolt{0%{opacity:0}62%{opacity:1}63%{opacity:0}65%{opacity:1}66.5%{opacity:0}100%{opacity:0}}
.drift2{animation-name:drift2;animation-timing-function:linear;animation-iteration-count:infinite}
@keyframes drift2{0%{transform:translate(0,0)}20%{transform:translate(46px,${PHOTO_WIN.h * 0.2}px)}40%{transform:translate(70px,${PHOTO_WIN.h * 0.42}px)}60%{transform:translate(118px,${PHOTO_WIN.h * 0.62}px)}80%{transform:translate(146px,${PHOTO_WIN.h * 0.84}px)}100%{transform:translate(196px,${PHOTO_WIN.h + 40}px)}}
.tumble{animation-name:tumble;animation-timing-function:ease-in-out;animation-iteration-count:infinite;animation-direction:alternate}
@keyframes tumble{0%{transform:scale(1,1) rotate(0deg)}50%{transform:scale(.6,1) rotate(25deg)}100%{transform:scale(1,.7) rotate(-20deg)}}
.mistdrift{animation-name:mistdrift;animation-timing-function:linear;animation-iteration-count:infinite}@keyframes mistdrift{from{transform:translateX(0)}to{transform:translateX(${PHOTO_WIN.w + 600}px)}}
.pfall{animation-name:pfall;animation-timing-function:linear;animation-iteration-count:infinite}
@keyframes pfall{0%{transform:translate(0,0)}25%{transform:translate(22px,${PHOTO_WIN.h * 0.25}px)}50%{transform:translate(4px,${PHOTO_WIN.h * 0.5}px)}75%{transform:translate(30px,${PHOTO_WIN.h * 0.75}px)}100%{transform:translate(48px,${PHOTO_WIN.h + 20}px)}}
.tw2{animation:tw2 3.2s ease-in-out infinite}@keyframes tw2{0%,100%{opacity:.25}50%{opacity:1}}
.shoot{opacity:0;animation-name:shoot;animation-timing-function:linear;animation-iteration-count:infinite}
@keyframes shoot{0%{opacity:0;transform:translate(0,0)}1%{opacity:1}5%{opacity:0;transform:translate(-150px,52px)}100%{opacity:0;transform:translate(-150px,52px)}}
.burst{animation-name:burst;animation-timing-function:ease-out;animation-iteration-count:infinite}
@keyframes burst{0%{transform:scale(.05);opacity:0}8%{opacity:1}60%{transform:scale(1);opacity:.9}100%{transform:scale(1.15);opacity:0}}
.bat{animation-name:bat;animation-timing-function:linear;animation-iteration-count:infinite}
@keyframes bat{0%{transform:translate(0,0)}25%{transform:translate(${PHOTO_WIN.w * 0.27}px,-18px)}50%{transform:translate(${PHOTO_WIN.w * 0.55}px,10px)}75%{transform:translate(${PHOTO_WIN.w * 0.8}px,-14px)}100%{transform:translate(${PHOTO_WIN.w + 80}px,0)}}
.flapA{animation:flapA .5s steps(1) infinite}.flapB{animation:flapB .5s steps(1) infinite}
@keyframes flapA{0%{opacity:1}50%{opacity:0}}@keyframes flapB{0%{opacity:0}50%{opacity:1}}
.ffly{animation-name:ffly;animation-timing-function:ease-in-out;animation-iteration-count:infinite}
@keyframes ffly{0%,100%{transform:translate(0,0)}25%{transform:translate(18px,-12px)}50%{transform:translate(6px,-26px)}75%{transform:translate(-14px,-10px)}}
.fglow{animation:fglow 2.2s ease-in-out infinite}@keyframes fglow{0%,100%{opacity:.15}50%{opacity:1}}
.fireglow{animation:fireglow 1.6s ease-in-out infinite;opacity:.14}@keyframes fireglow{0%,100%{opacity:.1}40%{opacity:.22}70%{opacity:.14}}
.spark{animation-name:spark;animation-timing-function:ease-out;animation-iteration-count:infinite}
@keyframes spark{0%{transform:translate(0,0);opacity:0}10%{opacity:1}100%{transform:translate(6px,-58px);opacity:0}}
.bulb{animation:bulb 1.6s steps(1) infinite}.bulb2{animation:bulb 1.6s steps(1) -.8s infinite}@keyframes bulb{0%{opacity:1}50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.drift,.rain,.snow,.drip,.flash,.note,.steam,.zz,.tw,.bulb,.glow,.beam,.prain,.psnow,.pfall,.mistdrift,.drift2,.tumble,.pdrift,.tw2,.shoot,.burst,.bat,.ffly,.fglow,.fireglow,.spark,.bulb2{animation:none!important}}
${paletteCss()}
${fbCss}
${cats.css}
</style>
<g clip-path="url(#card)">
${photo ? photoScene(season, stats, weather, phase, runSeed, owner, date, hour) : `<g transform="scale(${PX})">${interior(phase, weather, stats, runSeed)}${lighting(phase, weather)}</g>`}
${cats.svg}
${empty}
</g>
</svg>
`;
}

if (IS_MAIN) {
// --from file.json: render from saved data instead of the API (for previews)
const FROM = args.find((a) => a.startsWith('--from='))?.slice(7);
const saved = FROM ? JSON.parse(readFileSync(FROM, 'utf8')) : null;
const repos = saved
  ? saved.repos.map(([name, stars, language, pushed]) => ({ name, stars, language, pushedAt: Date.parse(pushed) }))
  : SAMPLE ? sampleRepos() : await loadRepos(USER);
const nick = env.CAFE_NAME || (saved ? saved.name : SAMPLE ? 'Mochi' : await loadNickname(USER));
writeFileSync(OUT, await render(USER, repos, nick));
console.log(`wrote ${OUT}: ${Math.min(repos.length, MAX_CATS)} cats from ${repos.length} public repos`);
}
