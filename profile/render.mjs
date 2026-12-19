// =====================================================================================
// render.mjs: draws every card twice (light and dark) into profile/cards/,
// then writes README.md and profile/preview.html.
//
// Run it with:  node profile/render.mjs
//
// Where things are:
//   1. Setup ............ loads config.json, the font and your GitHub data
//   2. Helpers .......... small tools used by every card (text, squares, logos, colours)
//   3. The Card class ... wraps a card's drawing into a finished SVG with font + animation CSS
//   4. Cards ............ one add('name', ...) block per card, in the order they appear
//   5. Output ........... writes the SVG files, README.md and the preview page
//
// To change WHAT a card says, edit profile/config.json.
// To change HOW a card looks, find its add('...') block in section 4.
// =====================================================================================

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import * as icons from 'simple-icons'; // brand logos as SVG paths
import subsetFont from 'subset-font'; // cuts the font down to only the letters a card uses

// =====================================================================================
// 1. SETUP
// =====================================================================================

const require = createRequire(import.meta.url);
const here = p => new URL(p, import.meta.url); // a path relative to this profile/ folder
const config = JSON.parse(await readFile(here('./config.json'), 'utf8'));

// JetBrains Mono, regular (400) and bold (700), from the @fontsource package.
const FONTS = {
  400: await readFile(require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2')),
  700: await readFile(require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2')),
};

// Your GitHub numbers come from profile/data/github.json, written by fetch.mjs.
// If that file is missing (for example on your own computer), we use sample data
// and every card that shows numbers gets a small "Sample data" label. Numbers are never made up silently.
let data, sample = false;
try {
  data = JSON.parse(await readFile(here('./data/github.json'), 'utf8'));
} catch {
  sample = true;
  data = sampleData();
}

// A seeded random number generator: the same seed always gives the same "random" picture.
// That keeps the cards identical between runs, so the workflow only commits when something really changed.
function rng(seed) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Sample data in the same shape fetch.mjs saves, used only when there is no real data.
function sampleData() {
  const r = rng(2006), days = [], end = new Date(Date.UTC(2026, 11, 19));
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - 364 - start.getUTCDay()); // start on a Sunday, like GitHub
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const x = r(), count = x < 0.45 ? 0 : Math.floor((x - 0.4) * 14);
    days.push({ date: d.toISOString().slice(0, 10), count, level: count === 0 ? 0 : count < 2 ? 1 : count < 4 ? 2 : count < 6 ? 3 : 4 });
  }
  for (let i = 200; i < 223; i++) if (!days[i].count) Object.assign(days[i], { count: 2, level: 2 }); // one long run so the streak shows
  return {
    commits: 420, prs: 12, issues: 5, stars: 18, repos: 40,
    calendar: { total: days.reduce((n, d) => n + d.count, 0), days },
    languages: [{ name: 'Python', size: 46 }, { name: 'JavaScript', size: 22 }, { name: 'PHP', size: 14 }, { name: 'C++', size: 10 }, { name: 'HTML', size: 5 }, { name: 'CSS', size: 3 }],
  };
}

// =====================================================================================
// 2. HELPERS
// =====================================================================================

// Makes text safe to put inside SVG/HTML (so "&" or "<" in your config can't break a card).
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = iso => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; }; // "2026-12-19" -> "Dec 19, 2026"
const fmtNum = n => n.toLocaleString('en-US'); // 1234 -> "1,234"
const hash7 = s => createHash('sha1').update(s).digest('hex').slice(0, 7); // short "commit hash" made from the text
const CHAR_W = 0.6; // every JetBrains Mono letter is 0.6 x the font size wide; used to measure text

// Splits a sentence into lines of at most maxChars letters, breaking only between words.
function wrap(text, maxChars) {
  const lines = [''];
  for (const w of text.split(' ')) {
    const cur = lines[lines.length - 1];
    if (cur && (cur + ' ' + w).length > maxChars) lines.push(w); else lines[lines.length - 1] = cur ? cur + ' ' + w : w;
  }
  return lines;
}

// Blends two hex colours. t = 0 gives a, t = 1 gives b, 0.5 is halfway.
function mix(a, b, t) {
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

// One rounded square: the building block of every card.
// cls is the animation, e.g. "a pop d12" (see the CSS in the Card class).
const sq = (x, y, s, fill, cls = '', rx = Math.max(2, s / 5)) =>
  `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${rx}" fill="${fill}"${cls ? ` class="${cls}"` : ''}/>`;

// Draws a logo at (x, y), size x size pixels.
// slug is a simple-icons name (python, react, ...). If simple-icons has no such logo,
// it draws one of the line icons below instead (add your own there).
function logo(slug, x, y, size, color) {
  const key = 'si' + slug[0].toUpperCase() + slug.slice(1);
  const t = `transform="translate(${x} ${y}) scale(${size / 24})"`; // all icons are drawn on a 24x24 grid
  if (icons[key]) return `<path ${t} d="${icons[key].path}" fill="${color}"/>`;
  const lines = {
    twilio: `<circle cx="12" cy="12" r="10"/><circle cx="8.5" cy="8.5" r="1.6"/><circle cx="15.5" cy="8.5" r="1.6"/><circle cx="8.5" cy="15.5" r="1.6"/><circle cx="15.5" cy="15.5" r="1.6"/>`,
    linkedin: `<rect x="2" y="2" width="20" height="20" rx="3"/><path d="M7 10v7M7 7v.01M11 17v-7M11 13a3 3 0 0 1 6 0v4"/>`,
    email: `<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M3 6l9 7 9-7"/>`,
  };
  const fallback = '<path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/>'; // a "</>" code icon for anything unknown
  return `<g ${t} fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${lines[slug] ?? fallback}</g>`;
}

// 5x7 pixel font for the big name in the header.
// Each letter is 35 characters: 7 rows of 5, read left to right, top to bottom. "#" = lit square.
const GLYPHS = {
  A: '.###.#...##...#######...##...##...#', B: '####.#...##...#####.#...##...#####.', C: '.###.#...##....#....#....#...#.###.',
  D: '####.#...##...##...##...##...#####.', E: '######....#....####.#....#....#####', F: '######....#....####.#....#....#....',
  G: '.###.#...##....#.####...##...#.####', H: '#...##...##...#######...##...##...#', I: '.###...#....#....#....#....#...###.',
  J: '..###...#....#....#....#.#..#..##..', K: '#...##..#.#.#..##...#.#..#..#.#...#', L: '#....#....#....#....#....#....#####',
  M: '#...###.###.#.##.#.##...##...##...#', N: '#...##...###..##.#.##..###...##...#', O: '.###.#...##...##...##...##...#.###.',
  P: '####.#...##...#####.#....#....#....', Q: '.###.#...##...##...##.#.##..#..##.#', R: '####.#...##...#####.#.#..#..#.#...#',
  S: '.#####....#.....###.....#....#####.', T: '#####..#....#....#....#....#....#..', U: '#...##...##...##...##...##...#.###.',
  V: '#...##...##...##...##...#.#.#...#..', W: '#...##...##...##.#.##.#.##.#.#.#.#.', X: '#...##...#.#.#...#...#.#.#...##...#',
  Y: '#...##...#.#.#...#....#....#....#..', Z: '#####....#...#...#...#...#....#####',
};

// Turns a word into lit squares: returns its width in columns and a Set of "col,row" strings.
// Letters are 5 wide with 1 empty column between them; a space is 3 columns.
function nameCells(word) {
  const cells = new Set(); let col = 0;
  for (const ch of word.toUpperCase()) {
    if (ch === ' ') { col += 3; continue; }
    const g = GLYPHS[ch];
    if (g) for (let i = 0; i < 35; i++) if (g[i] === '#') cells.add(`${col + (i % 5)},${Math.floor(i / 5)}`);
    col += 6;
  }
  return { width: col - 1, cells };
}

// Finds your longest streak ever (in the calendar) and your current streak.
// The current streak still counts if today has no contribution yet (the day isn't over).
function streaks(days) {
  let longest = { len: 0 }, run = null;
  for (const d of days) {
    if (d.count > 0) { run = run ? { ...run, end: d.date, len: run.len + 1 } : { start: d.date, end: d.date, len: 1 }; if (run.len > longest.len) longest = run; }
    else run = null;
  }
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--;
  let current = { len: 0 };
  for (; i >= 0 && days[i].count > 0; i--) current = { start: days[i].date, end: current.end ?? days[i].date, len: current.len + 1 };
  return { longest, current };
}

// =====================================================================================
// 3. THE CARD CLASS
// Every card is drawn with: const card = new Card(width, height, colours, loopSeconds)
// then card.text(...) for words and card.d(seconds) for animation delays,
// and finally card.svg(body, title) turns it into a finished SVG file.
// =====================================================================================

class Card {
  constructor(w, h, c, period = 12) {
    // period = how many seconds one loop takes (build, hold, clear, build again). Keep it 10-14.
    Object.assign(this, { w, h, c, period, chars: { 400: new Set(), 700: new Set() }, delays: new Set(), defs: '' });
  }

  // Writes text. It also remembers every letter used, so the embedded font only contains those letters.
  text(x, y, str, { size = 16, weight = 400, fill = this.c.text, anchor = 'start', cls = '' } = {}) {
    for (const ch of String(str)) this.chars[weight].add(ch);
    return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${cls ? ` class="${cls}"` : ''}>${esc(str)}</text>`;
  }

  // Returns a class name that starts an animation after `sec` seconds (rounded to 0.05s).
  // Example: `class="a pop ${card.d(0.5)}"` pops a square in half a second after the loop starts.
  d(sec) { const k = Math.round(sec * 20); this.delays.add(k); return `d${k}`; }

  // The small dashed "Sample data" label in the top right corner (only when there's no real data).
  sampleTag() {
    if (!sample) return '';
    const label = 'Sample data', w = label.length * 12 * CHAR_W + 16;
    return `<rect x="${this.w - w - 16}" y="14" width="${w}" height="22" rx="4" fill="none" stroke="${this.c.sub}" stroke-dasharray="3 3"/>` +
      this.text(this.w - 16 - w / 2, 29, label, { size: 12, fill: this.c.sub, anchor: 'middle' });
  }

  // Builds the final SVG: background card, embedded font, animation CSS, then your drawing.
  async svg(body, title) {
    // Embed only the letters this card uses, as base64 woff2 (GitHub blocks outside files in SVG images).
    const faces = [];
    for (const wt of [400, 700]) {
      const text = [...this.chars[wt]].join('');
      if (!text.trim()) continue;
      const font = await subsetFont(FONTS[wt], text, { targetFormat: 'woff2' });
      faces.push(`@font-face{font-family:'JBM';font-weight:${wt};src:url(data:font/woff2;base64,${font.toString('base64')}) format('woff2')}`);
    }
    const delays = [...this.delays].sort((a, b) => a - b).map(k => `.d${k}{animation-delay:${(k / 20).toFixed(2)}s}`).join('');

    // ANIMATIONS (CSS only: GitHub shows SVGs as images, so no JavaScript or hover).
    // Every animated element has class "a" plus one animation name:
    //   pop   = square scales up from small      drop  = falls in from above
    //   flip  = turns in like a card              fade  = fades and slides up a little
    //   rnd   = the random graph in the header that fades away
    //   draw  = a line drawing itself             sweep = the soft light across the name
    //   type  = a cover that slides off text, like typing
    // Each keyframe: build at the start, hold until 88%, clear by 93%, stay empty, then loop.
    // Elements WITHOUT animation (and everything under reduced motion) show the finished card.
    const css = `${faces.join('')}
text{font-family:'JBM',ui-monospace,monospace;font-variant-ligatures:none}
.a{animation-duration:${this.period}s;animation-iteration-count:infinite;animation-fill-mode:both;animation-timing-function:cubic-bezier(.2,.8,.2,1);transform-box:fill-box;transform-origin:center}
.pop{animation-name:pop}.drop{animation-name:drop}.flip{animation-name:flip}.fade{animation-name:fade}.rnd{opacity:0;animation-name:rnd;animation-timing-function:ease}
.draw{animation-name:draw;animation-timing-function:linear}.sweep{transform:translateX(-400px);animation-name:sweep;animation-timing-function:ease-in-out}
.type{transform:scaleX(0);transform-origin:right;animation-name:type}
@keyframes pop{0%{opacity:0;transform:scale(.2)}5%{opacity:1;transform:scale(1)}88%{opacity:1;transform:scale(1)}93%,100%{opacity:0;transform:scale(.2)}}
@keyframes drop{0%{opacity:0;transform:translateY(-60px)}6%{opacity:1;transform:none}88%{opacity:1;transform:none}93%,100%{opacity:0;transform:translateY(-60px)}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}6%{opacity:1;transform:scaleX(1)}88%{opacity:1;transform:scaleX(1)}93%,100%{opacity:0;transform:scaleX(0)}}
@keyframes fade{0%{opacity:0;transform:translateY(6px)}6%{opacity:1;transform:none}88%{opacity:1;transform:none}93%,100%{opacity:0;transform:translateY(6px)}}
@keyframes rnd{0%{opacity:1}8%{opacity:0}88%{opacity:0}94%,100%{opacity:1}}
@keyframes draw{0%{stroke-dashoffset:1}25%{stroke-dashoffset:0}88%{stroke-dashoffset:0}93%,100%{stroke-dashoffset:1}}
@keyframes sweep{0%,30%{transform:translateX(-400px)}48%,100%{transform:translateX(${this.w + 200}px)}}
@keyframes type{0%{transform:scaleX(1)}10%{transform:scaleX(0)}88%{transform:scaleX(0)}93%,100%{transform:scaleX(1)}}
${delays}
@media (prefers-reduced-motion:reduce){*{animation:none!important}.sweep{display:none}}`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<style>${css}</style>
${this.defs ? `<defs>${this.defs}</defs>` : ''}
<rect x="0.5" y="0.5" width="${this.w - 1}" height="${this.h - 1}" rx="12" fill="${this.c.bg}" stroke="${this.c.border}"/>
${body}
</svg>`;
  }
}

// =====================================================================================
// 4. CARDS
// add('file-name', c => ...) registers a card. c is the colour set (light or dark) from config.json:
//   c.bg, c.border, c.text, c.sub (grey text), c.squares[0..4] (empty -> full).
// Each card function returns [card, drawing, alt text]. The alt text is used in README.md.
// Card sizes: full width = 1280 wide, half width = 630 wide.
// =====================================================================================

const CARDS = [];
const add = (name, fn) => CARDS.push({ name, fn });

// ---- 1. Header (1280x420): your name in pixel letters on a contribution-graph grid ----
add('header', async c => {
  const card = new Card(1280, 420, c, 12);
  const cell = 16, s = 12; // grid spacing and square size
  const cols = 76, rows = 17; // grid size in squares
  const x0 = 32, y0 = 34; // top-left of the grid
  const lines = config.name.map(nameCells), r = rng(19);

  // Work out which squares belong to the name. Each line is centred; line 2 starts 8 rows below line 1.
  const lit = new Set();
  lines.forEach((l, li) => {
    const off = Math.floor((cols - l.width) / 2), top = 1 + li * 8;
    for (const k of l.cells) { const [cx, cy] = k.split(',').map(Number); lit.add(`${cx + off},${cy + top}`); }
  });

  // base = the finished picture (name full, rest empty). over = random graph on top that fades away left to right.
  let base = '', over = '', clip = '';
  for (let col = 0; col < cols; col++) for (let row = 0; row < rows; row++) {
    const x = x0 + col * cell + 2, y = y0 + row * cell + 2, on = lit.has(`${col},${row}`), lvl = Math.floor(r() * 5);
    const d = card.d(0.6 + col * 0.03); // further right = later, so the name ripples in from the left
    base += sq(x, y, s, on ? c.squares[4] : c.squares[0], on ? `a pop ${d}` : '');
    if (lvl) over += sq(x, y, s, c.squares[lvl], `a rnd ${d}`);
    if (on) clip += `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="2.4"/>`;
  }

  // The soft light: a white gradient band that slides across, clipped to the name's squares.
  card.defs = `<clipPath id="nm">${clip}</clipPath><linearGradient id="gl" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`;

  const body = base + over +
    `<g clip-path="url(#nm)"><rect x="0" y="${y0}" width="220" height="${rows * cell}" fill="url(#gl)" class="a sweep"/></g>` +
    // role and location under the name
    card.text(640, 352, config.role, { size: 28, weight: 700, anchor: 'middle', cls: `a fade ${card.d(3)}` }) +
    `<g class="a fade ${card.d(3.3)}">${sq(640 - (config.location.length * 18 * CHAR_W) / 2 - 22, 375, 12, c.squares[3])}` +
    card.text(640 + 11, 387, config.location, { size: 18, fill: c.sub, anchor: 'middle' }) + '</g>';
  return [card, body, `${config.name.join(' ')}: ${config.role}, ${config.location}`];
});

// ---- 2. About: a "git log --graph" panel, one commit per line in config.about ----
add('about', async c => {
  const step = 58, top = 112; // row spacing, y of the first row
  const card = new Card(1280, top + step * config.about.length + 10, c, 12);

  // Window bar: three squares + the command
  let body = [0, 1, 2].map(i => sq(32 + i * 20, 26, 12, c.squares[[3, 2, 1][i]])).join('') +
    card.text(104, 37, `${config.username.toLowerCase()}@github:~$ git log --graph --oneline`, { size: 16, fill: c.sub }) +
    `<line x1="32" y1="60" x2="1248" y2="60" stroke="${c.border}"/>`;

  // The branch line that draws itself downwards
  const gx = 56, y1 = top - 6, y2 = top - 6 + step * (config.about.length - 1);
  body += `<line x1="${gx}" y1="${y1}" x2="${gx}" y2="${y2}" stroke="${c.squares[3]}" stroke-width="3" pathLength="1" stroke-dasharray="1" class="a draw ${card.d(0.4)}"/>`;

  // One row per commit: square dot, hash, (HEAD -> main) on the newest, message, date on the right
  config.about.forEach((a, i) => {
    const y = top + i * step, d = card.d(0.4 + i * 0.5), h = hash7(a.message + a.date);
    const head = i === 0 ? '(HEAD -> main) ' : '';
    body += `<g class="a fade ${d}">${sq(gx - 8, y - 14, 16, i === 0 ? c.squares[4] : c.squares[3], '', 3)}` +
      card.text(92, y, h, { size: 20, weight: 700, fill: c.squares[3] }) +
      (head ? card.text(92 + 8 * 20 * CHAR_W, y, head.trim(), { size: 20, weight: 700, fill: c.text }) : '') +
      card.text(92 + (8 + head.length) * 20 * CHAR_W, y, a.message, { size: 20 }) +
      card.text(1248, y, a.date, { size: 18, fill: c.sub, anchor: 'end' }) + '</g>';
  });
  return [card, body, `About: ${config.about.map(a => `${a.message} (${a.date})`).join('; ')}`];
});

// ---- 3. Stack: 8 tiles per row, each with a logo and a name, flipping in one by one ----
add('stack', async c => {
  const per = 8, tw = 140, th = 120, gap = 12; // tiles per row, tile width/height, gap
  const x0 = (1280 - (per * tw + (per - 1) * gap)) / 2, y0 = 72;
  const rowsN = Math.ceil(config.stack.length / per);
  const card = new Card(1280, y0 + rowsN * (th + gap) + 24, c, 12); // card grows with the number of rows
  let body = card.text(x0, 46, '~/stack', { size: 18, weight: 700 }) + card.text(x0 + 92, 46, `${config.stack.length} tools`, { size: 16, fill: c.sub });
  config.stack.forEach((t, i) => {
    const x = x0 + (i % per) * (tw + gap), y = y0 + Math.floor(i / per) * (th + gap);
    body += `<g class="a flip ${card.d(0.3 + i * 0.12)}"><rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="10" fill="${c.squares[0]}" stroke="${c.border}"/>` +
      logo(t.icon, x + tw / 2 - 20, y + 22, 40, c.text) + card.text(x + tw / 2, y + 96, t.name, { size: 15, anchor: 'middle' }) + '</g>';
  });
  return [card, body, `Tech stack: ${config.stack.map(t => t.name).join(', ')}`];
});

// ---- 4. Stats (half width): towers of blocks for commits, PRs, issues, stars and repos ----
add('stats', async c => {
  const card = new Card(630, 380, c, 12);
  const items = [['Commits', data.commits], ['PRs', data.prs], ['Issues', data.issues], ['Stars', data.stars], ['Repos', data.repos]];
  const max = Math.max(...items.map(i => i[1]), 1);
  const colW = 110, x0 = 40, base = 318, bh = 16, bgap = 4, maxBlocks = 11; // column width, ground line, block height, gap, tallest tower
  let body = card.text(32, 46, 'Stats', { size: 20, weight: 700 }) + card.sampleTag();
  items.forEach(([label, v], ti) => {
    // Log scale: 5 and 500 both get a visible tower. A zero gets one empty block.
    const n = v > 0 ? 1 + Math.round((maxBlocks - 1) * Math.log10(v + 1) / Math.log10(max + 1)) : 1;
    const x = x0 + ti * colW + 20;
    for (let b = 0; b < n; b++) {
      const fill = v > 0 ? mix(c.squares[1], c.squares[4], n > 1 ? b / (n - 1) : 1) : c.squares[0]; // lighter at the bottom, full at the top
      body += `<rect x="${x}" y="${base - (b + 1) * (bh + bgap)}" width="70" height="${bh}" rx="3" fill="${fill}" class="a drop ${card.d(0.3 + ti * 0.18 + b * 0.09)}"/>`;
    }
    body += card.text(x + 35, base - n * (bh + bgap) - 12, fmtNum(v), { size: 22, weight: 700, anchor: 'middle', cls: `a fade ${card.d(0.5 + ti * 0.18 + n * 0.09)}` }) +
      card.text(x + 35, base + 26, label, { size: 15, fill: c.sub, anchor: 'middle' });
  });
  body += card.text(32, 366, 'Commits: past year. Others: all time. Log scale.', { size: 12, fill: c.sub });
  return [card, body, `GitHub stats${sample ? ' (sample data)' : ''}: ${items.map(([l, v]) => `${fmtNum(v)} ${l.toLowerCase()}`).join(', ')}`];
});

// ---- 5. Languages (half width): a 10x10 grid, 1 square = 1%, top 4 languages + Other ----
add('languages', async c => {
  const card = new Card(630, 380, c, 12), total = data.languages.reduce((n, l) => n + l.size, 0) || 1;
  const top = data.languages.slice(0, 4), rest = total - top.reduce((n, l) => n + l.size, 0);
  const list = [...top.map(l => ({ name: l.name, v: l.size })), ...(rest > 0 ? [{ name: 'Other', v: rest }] : [])];

  // Round to whole percents that add up to exactly 100 (the biggest leftovers get the spare squares).
  const raw = list.map(l => (l.v / total) * 100), pct = raw.map(Math.floor);
  raw.map((v, i) => [v - pct[i], i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - pct.reduce((a, b) => a + b, 0)).forEach(([, i]) => pct[i]++);

  const colors = [c.squares[4], c.squares[3], c.squares[2], c.squares[1], c.sub]; // 1st..4th language, then Other in grey
  const colorOf = i => colors[list[i].name === 'Other' ? 4 : i];
  const owner = []; pct.forEach((p, i) => { for (let k = 0; k < p; k++) owner.push(i); }); // which language each of the 100 squares belongs to

  let body = card.text(32, 46, 'Languages', { size: 20, weight: 700 }) + card.sampleTag();
  owner.forEach((o, k) => body += sq(40 + (k % 10) * 26, 76 + Math.floor(k / 10) * 26, 22, colorOf(o), `a pop ${card.d(0.3 + k * 0.025)}`, 4));
  list.forEach((l, i) => { // legend
    const y = 104 + i * 46;
    body += `<g class="a fade ${card.d(0.4 + i * 0.3)}">${sq(340, y - 15, 18, colorOf(i), '', 4)}` +
      card.text(370, y, l.name, { size: 17 }) + card.text(598, y, `${pct[i]}%`, { size: 17, weight: 700, anchor: 'end' }) + '</g>';
  });
  body += card.text(32, 366, 'By code size in public repos. 1 square = 1%.', { size: 12, fill: c.sub });
  return [card, body, `Top languages${sample ? ' (sample data)' : ''}: ${list.map((l, i) => `${l.name} ${pct[i]}%`).join(', ')}`];
});

// ---- 6. Streak: the year's contribution graph, longest streak lighting up day by day ----
add('streak', async c => {
  const card = new Card(1280, 290, c, 14), days = data.calendar.days;
  const cell = 17, s = 13, x0 = 64, y0 = 96; // grid spacing, square size, top-left of the graph
  const { longest, current } = streaks(days), firstDow = new Date(days[0].date + 'T00:00:00Z').getUTCDay();
  const pos = i => { const k = i + firstDow; return [x0 + Math.floor(k / 7) * cell, y0 + (k % 7) * cell]; }; // day number -> x, y (weeks are columns)

  let body = card.text(32, 46, 'Contributions', { size: 20, weight: 700 }) + card.text(200, 46, 'past year', { size: 16, fill: c.sub }) + card.sampleTag();
  ['Mon', 'Wed', 'Fri'].forEach((d, i) => body += card.text(x0 - 10, y0 + (1 + i * 2) * cell + 11, d, { size: 11, fill: c.sub, anchor: 'end' }));
  let lastM = -1;
  days.forEach((d, i) => {
    const [x, y] = pos(i), m = Number(d.date.slice(5, 7)) - 1;
    if ((i + firstDow) % 7 === 0 && m !== lastM) { body += card.text(x, y0 - 10, MONTHS[m], { size: 12, fill: c.sub }); lastM = m; } // month label on the first Sunday
    body += sq(x, y, s, c.squares[d.level], `a pop ${card.d(0.2 + Math.floor((i + firstDow) / 7) * 0.03)}`, 2.6);
  });

  // Longest streak: outlined accent squares on top, one day after another
  if (longest.len) {
    const si = days.findIndex(d => d.date === longest.start), stepT = Math.min(0.12, 3 / longest.len); // whole streak lights up within ~3s
    for (let k = 0; k < longest.len; k++) {
      const [x, y] = pos(si + k);
      body += `<rect x="${x - 1.5}" y="${y - 1.5}" width="${s + 3}" height="${s + 3}" rx="3.5" fill="${c.squares[3]}" stroke="${c.text}" stroke-width="1.2" class="a pop ${card.d(2 + k * stepT)}"/>`;
    }
  }

  // The three numbers on the right
  const range = st => st.len ? `${fmtDate(st.start)} - ${fmtDate(st.end)}` : 'No streak yet';
  const plural = n => `${n} day${n === 1 ? '' : 's'}`;
  const stats = [['Total contributions', fmtNum(data.calendar.total), `${fmtDate(days[0].date)} - ${fmtDate(days.at(-1).date)}`],
    ['Current streak', plural(current.len), range(current)],
    ['Longest streak', plural(longest.len), range(longest)]];
  stats.forEach(([label, v, sub], i) => {
    const y = 84 + i * 66;
    body += `<g class="a fade ${card.d(1 + i * 0.4)}">` + card.text(1000, y, label, { size: 14, fill: c.sub }) +
      card.text(1000, y + 26, v, { size: 24, weight: 700, fill: i === 2 ? c.squares[3] : c.text }) + card.text(1000, y + 46, sub, { size: 13, fill: c.sub }) + '</g>';
  });
  return [card, body, `${fmtNum(data.calendar.total)} contributions in the past year${sample ? ' (sample data)' : ''}. Current streak ${current.len} days, longest streak ${longest.len} days (${range(longest)}).`];
});

// ---- 7a. Projects heading (small full-width card) ----
add('projects', async c => {
  const card = new Card(1280, 100, c, 12);
  let body = card.text(32, 60, 'Projects', { size: 26, weight: 700 }) + card.text(180, 60, `$ ls ~/projects`, { size: 18, fill: c.sub });
  for (let i = 0; i < 30; i++) body += sq(760 + i * 16, 42, 12, c.squares[1 + (i * 7) % 4], `a pop ${card.d(0.2 + i * 0.05)}`, 2.4); // decorative row
  return [card, body, 'Projects'];
});

// ---- 7b. One half-width card per project in config.projects (project-1.svg, project-2.svg, ...) ----
config.projects.forEach((p, pi) => add(`project-${pi + 1}`, async c => {
  const card = new Card(630, 220, c, 12);
  let body = card.text(32, 58, p.name, { size: 24, weight: 700, cls: `a fade ${card.d(0.3)}` });
  // little 4x3 square pattern in the top right (each project gets a different pattern)
  for (let i = 0; i < 12; i++) body += sq(520 + (i % 4) * 20, 26 + Math.floor(i / 4) * 20, 14, c.squares[1 + ((i * 5 + pi) % 4)], `a pop ${card.d(0.2 + i * 0.07)}`, 3);
  // description: wrapped to fit, at most 3 lines
  wrap(p.description, Math.floor(560 / (16 * CHAR_W))).slice(0, 3).forEach((l, i) =>
    body += card.text(32, 98 + i * 24, l, { size: 16, fill: c.sub, cls: `a fade ${card.d(0.5 + i * 0.12)}` }));
  // language square, then the tags as small boxes
  let x = 32;
  body += `<g class="a fade ${card.d(1)}">${sq(x, 172, 14, c.squares[3], '', 3)}` + card.text(x + 22, 184, p.language, { size: 15 }) + '</g>';
  x += 22 + p.language.length * 15 * CHAR_W + 22;
  p.tags.forEach((t, i) => {
    const w = t.length * 13 * CHAR_W + 18;
    body += `<g class="a pop ${card.d(1.2 + i * 0.15)}"><rect x="${x}" y="166" width="${w}" height="26" rx="5" fill="${c.squares[0]}" stroke="${c.border}"/>` +
      card.text(x + w / 2, 184, t, { size: 13, anchor: 'middle' }) + '</g>';
    x += w + 8;
  });
  return [card, body, `${p.name}: ${p.description} (${p.language})`];
}));

// ---- 8. Link buttons: one small card per item in config.links (link-github.svg, ...) ----
config.links.forEach((l, li) => add(`link-${l.label.toLowerCase()}`, async c => {
  const card = new Card(300, 96, c, 12);
  let body = `<g class="a pop ${card.d(0.2 + li * 0.15)}">${logo(l.icon, 30, 30, 34, c.text)}</g>` +
    card.text(82, 56, l.label, { size: 22, weight: 700, cls: `a fade ${card.d(0.4 + li * 0.15)}` });
  for (let i = 0; i < 4; i++) body += sq(220 + i * 14, 40, 10, c.squares[1 + i], `a pop ${card.d(0.6 + li * 0.15 + i * 0.1)}`, 2);
  return [card, body, l.label];
}));

// ---- 9. Footer: "git push origin main", a progress bar of squares, then "Everything up-to-date" ----
add('footer', async c => {
  const card = new Card(1280, 180, c, 12), cmd = '$ git push origin main', fs = 20, n = 46; // n = squares in the bar
  const w = cmd.length * fs * CHAR_W;
  // The command is "typed" by a background-coloured cover that shrinks one letter at a time (steps).
  let body = card.text(40, 56, cmd, { size: fs, weight: 700 }) +
    `<rect x="38" y="34" width="${w + 6}" height="30" fill="${c.bg}" class="a type" style="animation-timing-function:steps(${cmd.length})"/>` +
    card.text(40, 102, 'Writing objects:', { size: 18, fill: c.sub, cls: `a fade ${card.d(1.3)}` });
  for (let i = 0; i < n; i++) body += sq(240 + i * 20, 87, 16, c.squares[1 + Math.min(3, Math.floor(i / 12))], `a pop ${card.d(1.4 + i * 0.05)}`, 3);
  body += card.text(1240, 102, '100%', { size: 18, weight: 700, anchor: 'end', cls: `a fade ${card.d(3.4)}` }) +
    card.text(40, 148, 'Everything up-to-date', { size: 20, fill: c.squares[3], weight: 700, cls: `a fade ${card.d(3.7)}` });
  return [card, body, 'git push origin main: Everything up-to-date'];
});

// =====================================================================================
// 5. OUTPUT: SVG files, README.md and the local preview page
// =====================================================================================

// Draw every card in both themes: profile/cards/<name>-light.svg and <name>-dark.svg
await mkdir(here('./cards/'), { recursive: true });
const alts = {};
for (const { name, fn } of CARDS) for (const mode of ['light', 'dark']) {
  const [card, body, alt] = await fn(config.colors[mode]);
  alts[name] = alt;
  await writeFile(here(`./cards/${name}-${mode}.svg`), await card.svg(body, alt));
}

// <picture> switches between the light and dark file using the viewer's theme.
const pic = (dir, name, width) => `<picture><source media="(prefers-color-scheme: dark)" srcset="${dir}${name}-dark.svg"><img src="${dir}${name}-light.svg" width="${width}" alt="${esc(alts[name])}"></picture>`;
// SVG images can't contain links, so clickable cards are wrapped in <a>.
const linked = (dir, name, width, url) => `<a href="${esc(url)}">${pic(dir, name, width)}</a>`;
// Groups a list into pairs: [a, b, c] -> [[a, b], [c]]
const pairs = list => list.reduce((out, x, i) => (i % 2 ? out[out.length - 1].push(x) : out.push([x]), out), []);

// The README layout, top to bottom. Full width = 100%, pairs = 49% each, link buttons = 23% each.
const layout = dir => [
  pic(dir, 'header', '100%'),
  pic(dir, 'about', '100%'),
  pic(dir, 'stack', '100%'),
  `${pic(dir, 'stats', '49%')} ${pic(dir, 'languages', '49%')}`,
  pic(dir, 'streak', '100%'),
  pic(dir, 'projects', '100%'),
  ...pairs(config.projects.map((p, i) => linked(dir, `project-${i + 1}`, '49%', p.url))).map(pair => pair.join(' ')),
  config.links.map(l => linked(dir, `link-${l.label.toLowerCase()}`, '23%', l.url)).join(' '),
  pic(dir, 'footer', '100%'),
];

await writeFile(new URL('../README.md', import.meta.url),
  `<!-- Made by profile/render.mjs. Edit profile/config.json, not this file. -->\n<p align="center">\n${layout('profile/cards/').join('\n<br>\n')}\n</p>\n`);

// preview.html: light and dark side by side at GitHub's README width (about 830px). Open it in a browser.
const col = (mode, bg) => `<section style="background:${bg}"><h2 style="color:${mode === 'dark' ? '#e6edf3' : '#1f2328'}">${mode}</h2><p align="center">${layout('cards/').join('<br>').replace(/<source[^>]*>/g, '').replaceAll('-light.svg', `-${mode}.svg`)}</p></section>`;
await writeFile(here('./preview.html'), `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Profile cards preview</title>
<meta name="claude:search" content="Preview of animated SVG cards for a GitHub profile README, shown in light and dark themes side by side at README width.">
<style>body{margin:0;font:15px system-ui,sans-serif;display:flex;flex-wrap:wrap;justify-content:center;background:#888}section{width:830px;max-width:100%;padding:16px 24px 32px;box-sizing:border-box}h2{margin:0 0 12px;font-size:15px;font-weight:600;text-transform:capitalize}img{max-width:100%;vertical-align:top;margin:4px 0}p{margin:0}a{text-decoration:none}</style></head>
<body>${col('light', '#ffffff')}${col('dark', '#0d1117')}</body></html>\n`);

console.log(`Rendered ${CARDS.length} cards x 2 themes${sample ? ' with SAMPLE data (no profile/data/github.json)' : ''}.`);
