#!/usr/bin/env node
// Profile cards in the cat café style: about, stats, projects, activity.
//
//   node cards.mjs --from=profile.json [outdir]
//
// Each card is its own SVG (848 px wide, the width of a GitHub README), drawn on the
// same 2x pixel grid, palette, pixel font and cat sprites as the café.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import {
  esc, fmt, langColor, BREEDS, SPRITES, spriteDefs, paletteCss, breedStyle, breedsFor, gh, loadRepos,
  P, N, ptext, ptextWidth, canPixelText, icon, ICONS, MAX_CATS, WANDER_DAYS, ZOOMIES_DAYS, DAY,
} from './generate.mjs';

const args = process.argv.slice(2);
const FROM = args.find((a) => a.startsWith('--from='))?.slice(7);
const positional = args.filter((a) => !a.startsWith('--'));
const LOGIN = FROM ? null : positional[0] || process.env.GITHUB_REPOSITORY_OWNER;
const OUTDIR = (FROM ? positional[0] : positional[1]) || 'cards';
const env = process.env;
const AVATAR = (() => { try { return JSON.parse(readFileSync(new URL('./avatar.json', import.meta.url), 'utf8')); } catch { return null; } })();
mkdirSync(OUTDIR, { recursive: true });

// ---------------------------------------------------------------- data

async function gql(query, variables) {
  if (!env.GITHUB_TOKEN) throw new Error('no token');
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'cat-cafe' },
    body: JSON.stringify({ query, variables }),
  });
  const j = await res.json();
  if (!res.ok || j.errors || !j.data) throw new Error(JSON.stringify(j.errors || j));
  return j.data;
}

// public contribution calendar, read from the profile page (no token needed)
async function scrapeCalendar(login) {
  const html = await (await fetch(`https://github.com/users/${login}/contributions`, { headers: { 'User-Agent': 'cat-cafe' } })).text();
  const tips = {};
  for (const m of html.matchAll(/<tool-tip[^>]*for="([^"]+)"[^>]*>([^<]*)<\/tool-tip>/g)) tips[m[1]] = parseInt(m[2], 10) || 0;
  const days = {};
  const dates = [];
  for (const m of html.matchAll(/<td\b[^>]*>/g)) {
    const date = m[0].match(/data-date="([^"]+)"/)?.[1];
    const id = m[0].match(/\bid="([^"]+)"/)?.[1];
    if (!date) continue;
    dates.push(date);
    if (tips[id]) days[date] = tips[id];
  }
  dates.sort();
  return { days, start: dates[0], end: dates[dates.length - 1] };
}

async function loadProfile(login) {
  const repos = await loadRepos(login);
  let user = null;
  try {
    user = (await gql(`query($login:String!){user(login:$login){
      login name bio followers{totalCount} following{totalCount}
      pinnedItems(first:6,types:REPOSITORY){nodes{...on Repository{name description stargazerCount pushedAt owner{login} primaryLanguage{name}}}}
      contributionsCollection{contributionCalendar{weeks{contributionDays{date contributionCount}}}}}}`, { login })).user;
  } catch (e) {
    console.warn('GraphQL unavailable, using public pages instead:', String(e).slice(0, 120));
  }
  let days = {}, start, end, pinned = [];
  if (user) {
    const all = user.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
    for (const d of all) if (d.contributionCount) days[d.date] = d.contributionCount;
    start = all[0].date;
    end = all[all.length - 1].date;
    // every pinned repo (GitHub allows 6), with its own details, so repos the café leaves out
    // (like this profile repo) still get a project card
    pinned = user.pinnedItems.nodes.filter((n) => n && n.name).map((n) => ({
      name: n.name, description: n.description, stars: n.stargazerCount, language: n.primaryLanguage?.name || null,
      pushedAt: Date.parse(n.pushedAt), owner: n.owner?.login || login,
    }));
  } else {
    const u = await gh(`/users/${login}`);
    user = { login: u.login, name: u.name, bio: u.bio, followers: { totalCount: u.followers }, following: { totalCount: u.following } };
    ({ days, start, end } = await scrapeCalendar(login));
  }
  // nothing pinned yet: show the four best repos instead
  if (!pinned.length) pinned = [...repos].sort((a, b) => b.stars - a.stars || b.pushedAt - a.pushedAt).slice(0, 4);
  let commits = null;
  try { commits = (await gh(`/search/commits?q=author:${login}&per_page=1`)).total_count; } catch { /* leave it out */ }
  return {
    login: user.login, name: user.name, bio: user.bio,
    followers: user.followers.totalCount, following: user.following.totalCount,
    totalRepos: repos.length, commits, calendarStart: start, calendarEnd: end, days, pinned, repos,
  };
}

function fromFile(file) {
  const p = JSON.parse(readFileSync(file, 'utf8'));
  p.repos = p.repos.map(([name, description, language, stars, pushed]) => ({ name, description, language, stars, pushedAt: Date.parse(pushed) }));
  return p;
}

const prof = FROM ? fromFile(FROM) : await loadProfile(LOGIN);
if (env.CAFE_BIO) prof.bio = env.CAFE_BIO;
const LINKEDIN = /^https:\/\/([a-z]+\.)?linkedin\.com\//i.test(env.CAFE_LINKEDIN || '') ? env.CAFE_LINKEDIN.trim() : null;
const repos = prof.repos;
const breeds = breedsFor(repos);

// ---------------------------------------------------------------- look
const C = {
  // purples picked from the café walls, rug and cat tree, so the cards sit in the same room
  bg: '#211530', bg2: '#2c1c40', edge: '#5b3b7e', hi: '#35234c',
  cream: '#f5e9f4', dim: '#cdbbe0', faint: '#9682b0', gold: P.gold,
  levels: ['#2c1c40', '#4e2f72', '#7448a3', '#a874d4', '#e2b8ff'],
};
const UI = `ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace`;

// pixel-rounded panel (native units)
function panel(x, y, w, h, bg = C.bg) {
  return N(x + 2, y, w - 4, 1, C.edge) + N(x + 2, y + h - 1, w - 4, 1, C.edge) + N(x, y + 2, 1, h - 4, C.edge) + N(x + w - 1, y + 2, 1, h - 4, C.edge) +
    N(x + 1, y + 1, 1, 1, C.edge) + N(x + w - 2, y + 1, 1, 1, C.edge) + N(x + 1, y + h - 2, 1, 1, C.edge) + N(x + w - 2, y + h - 2, 1, 1, C.edge) +
    N(x + 2, y + 1, w - 4, 1, bg) + N(x + 1, y + 2, w - 2, h - 4, bg) + N(x + 2, y + h - 2, w - 4, 1, bg) + N(x + 2, y + 1, w - 4, 1, C.hi);
}
const PAW = ['0100010', '1010101', '0100010', '0001000', '0111110', '0111110', '0011100'];
function paw(x, y, fill) {
  let d = '';
  PAW.forEach((row, j) => [...row].forEach((b, i) => { if (b === '1') d += `M${x + i} ${y + j}h1v1h-1z`; }));
  return `<path d="${d}" fill="${fill}"/>`;
}
// "🐾 TITLE ·········" section header
function header(title, x, y, w) {
  let s = paw(x, y, C.gold) + ptext(title, x + 11, y, C.gold);
  for (let dx = x + 11 + ptextWidth(title) + 6; dx < x + w; dx += 3) s += N(dx, y + 3, 1, 1, C.faint);
  return s;
}
// UI text in screen pixels (2x native)
const ui = (str, x, y, size, fill, extra = '') =>
  `<text x="${x * 2}" y="${y * 2}" font-family="${UI}" font-size="${size}" fill="${fill}"${extra}>${esc(str)}</text>`;
// one cat sprite, feet at (x, y) native
function cat(frame, breed, x, y) {
  const f = SPRITES.frames[frame];
  return `<g style="${breedStyle(breed)}"><use href="#s_${frame}" transform="translate(${Math.round(x - f.w / 2)} ${y - f.h})"/></g>`;
}
function svg(hNative, body, uiText = '', frames = [], wNative = 424) {
  const W = wNative * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${hNative * 2}" viewBox="0 0 ${W} ${hNative * 2}" shape-rendering="crispEdges">
<style>${paletteCss()}</style>
<defs>${spriteDefs(new Set(frames))}</defs>
<g transform="scale(2)">${body}</g>${uiText}
</svg>
`;
}

// ---------------------------------------------------------------- data helpers
const langs = Object.entries(repos.reduce((m, r) => (r.language ? ((m[r.language] = (m[r.language] || 0) + 1), m) : m), {}))
  .sort((a, b) => b[1] - a[1]).map(([l]) => l);
const listing = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

function streaks(days, start, end) {
  let best = 0, run = 0, current = 0;
  for (let t = Date.parse(start); t <= Date.parse(end); t += 86400000) {
    const k = new Date(t).toISOString().slice(0, 10);
    run = days[k] ? run + 1 : 0;
    best = Math.max(best, run);
  }
  for (let t = Date.parse(end); t >= Date.parse(start); t -= 86400000) {
    if (days[new Date(t).toISOString().slice(0, 10)]) current++;
    else if (t !== Date.parse(end)) break; // today may still be empty
  }
  return { best, current };
}
const yearTotal = Object.values(prof.days).reduce((a, b) => a + b, 0);
const st = streaks(prof.days, prof.calendarStart, prof.calendarEnd);

// ---------------------------------------------------------------- ABOUT
{
  // the bio wraps onto up to 3 lines and the card grows to fit
  const bio = prof.bio || (langs.length ? `Codes in ${listing(langs)}.` : '');
  const lines = [''];
  for (const word of bio.split(/\s+/).filter(Boolean)) {
    if ((lines[lines.length - 1] + ' ' + word).trim().length > 74) lines.push(word);
    else lines[lines.length - 1] = (lines[lines.length - 1] + ' ' + word).trim();
  }
  if (lines.length > 3) { lines.length = 3; lines[2] = `${lines[2].slice(0, 72)}…`; }
  const h = Math.max(LINKEDIN ? 90 : 74, 66 + lines.length * 8);
  let s = panel(0, 0, 424, h);
  s += header('ABOUT', 12, 9, 300);
  const nameUp = prof.name || prof.login;
  s += canPixelText(nameUp) ? ptext(nameUp, 12, 24, C.cream, 'l', 2) : '';
  // avatar in a cream frame, with the shop cat sitting beside it
  const ax = 424 - 14 - 46, ay = 14;
  s += N(ax, ay, 46, 46, P.ink) + N(ax + 1, ay + 1, 44, 44, C.cream);
  if (AVATAR) {
    AVATAR.rows.forEach((row, y) => [...row].forEach((ch, x) => {
      s += N(ax + 3 + x, ay + 3 + y, 1, 1, AVATAR.palette['abcdefghijklmnopqrstuvwxyz'.indexOf(ch)]);
    }));
  }
  s += cat('idle0', BREEDS[0], ax - 20, ay + 46);
  // "MORE ON LINKEDIN ->" button, bottom right, in the café's gold
  if (LINKEDIN) {
    const label = 'MORE ON LINKEDIN';
    const bw = ptextWidth(label) + 24, bh = 15;
    const bx = 424 - 14 - bw, by = h - 12 - bh;
    const gold = C.gold, goldLo = P.goldLo;
    // pixel-rounded gold outline with a darker drop edge
    s += N(bx + 1, by + bh, bw - 2, 1, goldLo);
    s += N(bx + 1, by, bw - 2, 1, gold) + N(bx + 1, by + bh - 1, bw - 2, 1, gold) + N(bx, by + 1, 1, bh - 2, gold) + N(bx + bw - 1, by + 1, 1, bh - 2, gold);
    s += N(bx + 1, by + 1, bw - 2, bh - 2, '#3a2654') + N(bx + 1, by + 1, bw - 2, 1, '#4b3168');
    s += ptext(label, bx + 7, by + 4, gold);
    const ax2 = bx + bw - 12, ay2 = by + 4; // pixel arrow
    s += N(ax2, ay2 + 3, 6, 1, gold) + N(ax2 + 3, ay2 + 1, 1, 5, gold) + N(ax2 + 4, ay2 + 2, 1, 3, gold) + N(ax2 + 5, ay2 + 3, 1, 1, gold);
  }
  let t = canPixelText(nameUp) ? '' : ui(nameUp, 12, 36, 26, C.cream, ' font-weight="700"');
  lines.forEach((ln, i) => { t += ui(ln, 12, 50 + i * 8, 13, C.cream); });
  t += ui(`@${prof.login} · ${prof.followers} followers · ${prof.following} following · ${prof.totalRepos} public repos`, 12, 50 + (lines.length - 1) * 8 + 13, 12, C.dim);
  writeFileSync(`${OUTDIR}/about.svg`, svg(h, s, t, ['idle0']));
}

// ---------------------------------------------------------------- STATS
{
  const h = 36;
  let s = panel(0, 0, 424, h);
  const cells = [
    prof.commits == null ? [String(prof.totalRepos), 'REPOS'] : [fmt(prof.commits), 'COMMITS'],
    [fmt(yearTotal), 'THIS YEAR'],
    [String(langs.length), 'LANGUAGES'],
    [`${st.best}D`, 'BEST STREAK'],
  ];
  cells.forEach(([v, label], i) => {
    const x = 12 + i * 103;
    s += ptext(v, x, 7, C.cream, 'l', 2) + ptext(label, x, 24, C.dim);
    if (i) for (let y = 8; y < 30; y += 3) s += N(x - 9, y, 1, 1, C.faint);
  });
  writeFileSync(`${OUTDIR}/stats.svg`, svg(h, s));
}

// ---------------------------------------------------------------- section titles
const title = (text) => svg(14, header(text, 2, 3, 422));
writeFileSync(`${OUTDIR}/title-cats.svg`, title('MEET THE CATS'));
writeFileSync(`${OUTDIR}/title-projects.svg`, title('PROJECTS'));

// file name for a repo's picture (repo names are already safe characters)
const slug = (name) => name.replace(/[^A-Za-z0-9._-]/g, '_');

// ---------------------------------------------------------------- PROJECTS: one card per pinned repo
const pinned = prof.pinned
  .map((p) => (typeof p === 'string' ? repos.find((r) => r.name === p) : p))
  .filter(Boolean).slice(0, 6);
// a pinned repo that is not one of the café cats still gets a cat for its card
for (const r of pinned) if (!breeds[r.name]) breeds[r.name] = BREEDS[[...r.name].reduce((n, ch) => n + ch.charCodeAt(0), 0) % BREEDS.length];
{
  const month = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).toUpperCase();
  for (const r of pinned) {
    const x = 0, y = 0, w = 208, ch = 56;
    let s = panel(x, y, w, ch);
    let t = '';
    s += N(x + 7, y + 7, 42, 42, C.bg2) + N(x + 7, y + 41, 42, 8, '#3a2654');
    s += cat('idle0', breeds[r.name], x + 28, y + 45);
    t += ui(r.name.length > 22 ? `${r.name.slice(0, 21)}…` : r.name, x + 56, y + 14, 15, C.cream, ' font-weight="700"');
    const desc = r.description || 'no description yet';
    const lines = [''];
    for (const word of desc.split(' ')) {
      if ((lines[lines.length - 1] + ' ' + word).trim().length > 30) lines.push(word);
      else lines[lines.length - 1] = (lines[lines.length - 1] + ' ' + word).trim();
    }
    lines.slice(0, 2).forEach((ln, k) => { t += ui(ln + (k === 1 && lines.length > 2 ? '…' : ''), x + 56, y + 24 + k * 8, 12.5, C.dim); });
    s += icon('star', x + 56, y + 42, C.gold) + ptext(fmt(r.stars), x + 66, y + 42, C.cream);
    s += ptext(month(r.pushedAt), x + 66 + ptextWidth(fmt(r.stars)) + 10, y + 42, C.faint);
    if (r.language) {
      // keep the language clear of the date on the left
      const dateEnd = x + 66 + ptextWidth(fmt(r.stars)) + 10 + ptextWidth(month(r.pushedAt)) + 6;
      const fit = Math.floor((x + 200 - 8 - dateEnd) / 3.8);
      if (r.language === 'Jupyter Notebook') r.language = 'Jupyter';
      if (r.language.length > fit) r.language = `${r.language.slice(0, Math.max(1, fit - 1))}…`;
      const lw = (r.language.length * 7.6) / 2;
      s += N(Math.round(x + 200 - lw - 8), y + 44, 4, 4, langColor(r.language));
      t += ui(r.language, x + 200, y + 48, 12.5, C.dim, ' text-anchor="end"');
    }
    writeFileSync(`${OUTDIR}/project-${slug(r.name)}.svg`, svg(ch, s, t, ['idle0'], w));
  }
}

// ---------------------------------------------------------------- MEET THE CATS: a name tag per café cat
const cafeCats = [...repos].sort((a, b) => b.stars - a.stars || b.pushedAt - a.pushedAt).slice(0, MAX_CATS);
{
  const now = Date.now();
  for (const r of cafeCats) {
    const w = 104, h = 40;
    const age = (now - r.pushedAt) / DAY;
    let s = panel(0, 0, w, h);
    s += N(5, 5, 30, 30, C.bg2) + N(5, 30, 30, 5, '#3a2654');
    s += cat('idle0', breeds[r.name], 20, 34);
    let t = ui(r.name.length > 15 ? `${r.name.slice(0, 14)}…` : r.name, 40, 13, 13, C.cream, ' font-weight="700"');
    if (r.language) {
      s += N(40, 18, 3, 3, langColor(r.language));
      const lang = r.language.length > 14 ? `${r.language.slice(0, 13)}…` : r.language;
      t += ui(lang, 45, 21.8, 12, C.dim);
    }
    // bottom line: stars and when it was last worked on, instead of the cat's mood
    const ago = age < 1 ? 'TODAY' : age < 30 ? `${Math.floor(age)}D AGO` : age < 365 ? `${Math.floor(age / 30)}MO AGO` : `${Math.floor(age / 365)}Y AGO`;
    s += ptext(ago, 40, 27, age <= WANDER_DAYS ? '#9fd38a' : C.dim);
    if (r.stars > 0) s += ptext(fmt(r.stars), w - 6, 27, C.cream, 'r') + icon('star', w - 6 - ptextWidth(fmt(r.stars)) - 9, 27, C.gold);
    writeFileSync(`${OUTDIR}/cat-${slug(r.name)}.svg`, svg(h, s, t, ['idle0'], w));
  }
}

// ---------------------------------------------------------------- ACTIVITY
{
  const h = 110;
  let s = panel(0, 0, 424, h);
  s += header('ACTIVITY', 12, 9, 400);
  const gx = 12, gy = 62;
  const start = Date.parse(prof.calendarStart);
  const end = Date.parse(prof.calendarEnd);
  const max = Math.max(1, ...Object.values(prof.days));
  let best = null;
  let lastMonth = -1;
  let t = '';
  for (let tms = start; tms <= end; tms += 86400000) {
    const d = new Date(tms);
    const k = d.toISOString().slice(0, 10);
    const i = Math.floor((tms - start) / 86400000);
    const col = Math.floor((i + new Date(start).getUTCDay()) / 7);
    const row = d.getUTCDay();
    const n = prof.days[k] || 0;
    const lvl = n === 0 ? 0 : Math.min(4, 1 + Math.floor((n / max) * 3.999));
    s += N(gx + col * 5, gy + row * 5, 4, 4, C.levels[lvl]);
    if (n && (!best || n > best.n)) best = { n, col };
    if (row === 0 && d.getUTCMonth() !== lastMonth && d.getUTCDate() <= 7) {
      lastMonth = d.getUTCMonth();
      t += ui(d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), gx + col * 5, gy - 3, 11, C.dim);
    }
  }
  // a cat naps on top of your busiest day
  if (best) s += cat('idle0', BREEDS[7], gx + best.col * 5 + 2, gy - 7);
  // legend
  C.levels.forEach((c, i) => { s += N(gx + 222 + i * 6, gy + 40, 4, 4, c); });
  t += ui('less', gx + 204, gy + 45, 11, C.dim) + ui('more', gx + 254, gy + 45, 11, C.dim);
  // streak column
  const sx = 300;
  [['CURRENT STREAK', `${st.current} DAYS`], ['BEST STREAK', `${st.best} DAYS`], ['THIS YEAR', fmt(yearTotal)]].forEach(([label, v], i) => {
    const y = 24 + i * 28;
    s += ptext(label, sx, y, C.dim) + ptext(v, sx, y + 11, i === 2 ? C.gold : C.cream, 'l', 2);
  });
  writeFileSync(`${OUTDIR}/activity.svg`, svg(h, s, t, ['idle0']));
}

// ---------------------------------------------------------------- README
// Fills cat-cafe/README.template.md with the pictures, each wrapped in a link,
// so clicking anything opens a repo or your profile instead of the image file.
{
  const owner = prof.login;
  const slugRepo = env.GITHUB_REPOSITORY || `${owner}/${owner}`;
  const base = `https://github.com/${slugRepo}/raw/cafe`;
  const profile = `https://github.com/${owner}`;
  const reposTab = `${profile}?tab=repositories`;
  const repoUrl = (r) => (r.owner && r.owner.toLowerCase() !== prof.login.toLowerCase()
    ? `https://github.com/${r.owner}/${encodeURIComponent(r.name)}`
    : `${profile}/${encodeURIComponent(r.name)}`);
  const img = (file, alt, width) => `<img src="${base}/${file}" alt="${esc(alt)}" width="${width}">`;
  const link = (href, inner) => `<a href="${href}">${inner}</a>`;
  const parts = {
    CAFE: link(reposTab, img('cat-cafe.svg', `${prof.name || owner}'s cat café: every cat is one of my repositories`, '100%')),
    CATS: [link(reposTab, img('title-cats.svg', 'Meet the cats', '100%')),
      cafeCats.map((r) => link(repoUrl(r), img(`cat-${slug(r.name)}.svg`, r.name, '24%'))).join(' ')].join('\n'),
    ABOUT: LINKEDIN
      ? link(LINKEDIN, img('about.svg', `About ${prof.name || owner}: more on LinkedIn`, '100%'))
      : link(profile, img('about.svg', `About ${prof.name || owner}`, '100%')),
    STATS: link(reposTab, img('stats.svg', 'GitHub stats', '100%')),
    PROJECTS: pinned.length ? [link(reposTab, img('title-projects.svg', 'Projects', '100%')),
      pinned.map((r) => link(repoUrl(r), img(`project-${slug(r.name)}.svg`, r.name, '49%'))).join(' ')].join('\n') : '',
    ACTIVITY: link(`${profile}?tab=overview`, img('activity.svg', 'Contribution activity', '100%')),
  };
  let template;
  try { template = readFileSync(new URL('./README.template.md', import.meta.url), 'utf8'); } catch {
    template = '{{CAFE}}\n\n{{CATS}}\n\n{{ABOUT}}\n{{STATS}}\n\n{{PROJECTS}}\n\n{{ACTIVITY}}\n';
  }
  const readme = template.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in parts ? parts[k] : m));
  writeFileSync(`${OUTDIR}/README.md`, `<!-- Made by the cat café workflow: edit cat-cafe/README.template.md, not this file. -->\n${readme}`);
}

console.log(`wrote the café cards and README.md to ${OUTDIR}/`);
