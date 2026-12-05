#!/usr/bin/env node
/**
 * Focus robot: walks each screen of the app with the remote on an Android TV emulator and reports
 * dead ends.
 *
 *   node scripts/focus-robot.cjs [route ...] [--report path]
 *
 * After every key press it reads which element has the focus (`uiautomator dump`) and reports:
 * - focus lost: no element has the focus any more;
 * - dead end: the focus did not move although a focusable element lies entirely on that side.
 * Where the focus goes is not judged by position: rows scroll as the focus moves.
 * The app must be installed and running; routes open through the nexusplayer:// scheme.
 * About 3 s per key press (the dump waits for the screen to be idle): a screen takes about two minutes.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ADB = process.env.ADB ?? path.join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk/platform-tools/adb.exe');
const PACKAGE = 'com.nexusplayer.app';
const KEYS = { up: 19, down: 20, left: 21, right: 22, center: 23, back: 4 };
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
/** Screens and what to do on landing (typed text, keys). */
const SCREENS = {
  accueil: { url: 'nexusplayer://' },
  direct: { url: 'nexusplayer://live' },
  guide: { url: 'nexusplayer://guide' },
  films: { url: 'nexusplayer://movies' },
  series: { url: 'nexusplayer://series' },
  recherche: { url: 'nexusplayer://search', type: 'tf1' },
  'ma-liste': { url: 'nexusplayer://my-list' },
  sources: { url: 'nexusplayer://library' },
  reglages: { url: 'nexusplayer://settings' },
  'mon-espace': { url: 'nexusplayer://more' },
};

const args = process.argv.slice(2);
const reportAt = args.indexOf('--report');
const reportPath = reportAt >= 0 ? args[reportAt + 1] : null;
const chosen = args.filter((arg, index) => !arg.startsWith('--') && index !== reportAt + 1);
const routes = chosen.length ? chosen : Object.keys(SCREENS);

const adb = (...command) => execFileSync(ADB, command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function dump() {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const xml = adb('exec-out', 'uiautomator', 'dump', '/dev/tty');
      return [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => {
        const attr = (name) => node.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? '';
        const [left, top, right, bottom] = (attr('bounds').match(/-?\d+/g) ?? []).map(Number);
        const label = (attr('content-desc') || attr('text')).replace(/&#10;|\s+/g, ' ').trim();
        return { label, kind: attr('class').split('.').pop(), focusable: attr('focusable') === 'true', focused: attr('focused') === 'true', left, top, right, bottom };
      }).filter((node) => node.focusable && !/ScrollView$/.test(node.kind) && node.right > node.left && node.bottom > node.top);
    } catch { /* The screen was busy (animation): try again. */ }
  }
  return [];
}

// The focused card grows a little: the same element keeps its label and its top left corner.
const same = (a, b) => a && b && a.label === b.label && a.kind === b.kind && Math.abs(a.left - b.left) <= 24 && Math.abs(a.top - b.top) <= 24;
const name = (node) => node ? `« ${node.label || node.kind} » (${node.left},${node.top})` : 'aucun';
const center = (node) => ({ x: (node.left + node.right) / 2, y: (node.top + node.bottom) / 2 });

/** Focusable elements entirely on one side of the focused one and in line with it (the side menu is not below a button). */
function beyond(from, nodes, direction) {
  const vertical = direction === 'up' || direction === 'down';
  const inLine = (node) => vertical ? node.left < from.right && node.right > from.left : node.top < from.bottom && node.bottom > from.top;
  return nodes.filter((node) => !same(node, from) && inLine(node) && (
    direction === 'down' ? node.top >= from.bottom - 2
      : direction === 'up' ? node.bottom <= from.top + 2
        : direction === 'right' ? node.left >= from.right - 2
          : node.right <= from.left + 2));
}

async function press(screen, direction, state, findings) {
  const from = state.focused;
  adb('shell', 'input', 'keyevent', String(KEYS[direction]));
  await sleep(150);
  const nodes = dump();
  const to = nodes.find((node) => node.focused) ?? null;
  state.presses++;
  const before = findings.length;
  if (!to) findings.push({ screen, kind: 'focus perdu', detail: `${direction} depuis ${name(from)} : plus aucun élément n’a le focus` });
  else if (from && same(from, to)) {
    const waiting = beyond(from, state.nodes, direction);
    if (waiting.length) {
      const nearest = waiting.sort((a, b) => Math.hypot(center(a).x - center(from).x, center(a).y - center(from).y) - Math.hypot(center(b).x - center(from).x, center(b).y - center(from).y))[0];
      findings.push({ screen, kind: 'impasse', detail: `${direction} depuis ${name(from)} ne bouge pas alors que ${name(nearest)} est de ce côté` });
    }
  }
  for (const finding of findings.slice(before)) console.log(`  - [${finding.kind}] ${finding.detail}`);
  if (to) state.visited.add(`${to.label}|${to.kind}`);
  state.focused = to;
  state.nodes = nodes;
  return to && from && !same(from, to);
}

async function walk(screen) {
  const target = SCREENS[screen];
  const findings = [];
  adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', target.url, PACKAGE);
  await sleep(3000);
  if (target.type) { adb('shell', 'input', 'text', target.type); await sleep(1500); }
  const nodes = dump();
  const state = { nodes, focused: nodes.find((node) => node.focused) ?? null, visited: new Set(), presses: 0 };
  if (!state.focused) findings.push({ screen, kind: 'focus perdu', detail: 'aucun élément n’a le focus à l’arrivée' });
  // Down the screen; on each new element, one step along its row and back.
  for (let row = 0; row < 6; row++) {
    for (const side of ['right', 'left']) if (await press(screen, side, state, findings)) await press(screen, OPPOSITE[side], state, findings);
    if (!await press(screen, 'down', state, findings)) break;
  }
  // Back up to the top, then out to the menu and back in.
  for (let step = 0; step < 8; step++) if (!await press(screen, 'up', state, findings)) break;
  for (let step = 0; step < 3; step++) if (!await press(screen, 'left', state, findings)) break;
  await press(screen, 'right', state, findings);
  return { screen, findings, presses: state.presses, visited: state.visited.size };
}

(async () => {
  try { adb('get-state'); } catch { console.error('Aucun émulateur ou appareil connecté.'); process.exit(2); }
  const results = [];
  for (const screen of routes) {
    if (!SCREENS[screen]) { console.error(`Écran inconnu : ${screen}`); continue; }
    console.log(`${screen} :`);
    const result = await walk(screen);
    results.push(result);
    console.log(`  ${result.presses} appuis, ${result.visited} éléments atteints, ${result.findings.length} problème(s)`);
  }
  if (reportPath) {
    const lines = ['# Robot de focus', '', `Le ${new Date().toISOString()}`, '', '| Écran | Appuis | Éléments atteints | Problèmes |', '|---|---|---|---|',
      ...results.map((result) => `| ${result.screen} | ${result.presses} | ${result.visited} | ${result.findings.length} |`), ''];
    for (const result of results) if (result.findings.length) lines.push(`## ${result.screen}`, '', ...result.findings.map((finding) => `- **${finding.kind}** : ${finding.detail}`), '');
    fs.writeFileSync(reportPath, lines.join('\n'));
  }
  process.exit(results.some((result) => result.findings.length) ? 1 : 0);
})();
