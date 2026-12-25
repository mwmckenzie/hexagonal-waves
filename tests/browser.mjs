/**
 * Browser test of the built site: the published frames, reading ECMWF directly when they are missing, and the made-up sea
 * when nothing can be reached. Needs "npm run data" and "npm run build" first, and Chrome.
 * Usage: node tests/browser.mjs [folder for pictures]   (SITE=<address> tests a published site instead of dist/)
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const out = process.argv[2] ?? 'test-results';
mkdirSync(out, { recursive: true });
const server = process.env.SITE ? null : await preview({ preview: { port: 4401 }, logLevel: 'error' });
const SITE = process.env.SITE ?? 'http://localhost:4401/hexagonal-waves/';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });
let failed = 0;
const check = (name, ok, more = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${more ? `: ${more}` : ''}`);
};
const text = (p, s) => p.locator(s).innerText();
const state = (p) => p.evaluate(() => { const g = document.querySelector('canvas').hexGlobe; return { step: g.stepNo, crowd: g.stats.crowd, cells: g.stats.cells }; });

async function open(size, routes = async () => {}) {
  const context = await browser.newContext({ viewport: size });
  const page = await context.newPage();
  const errors = [], asked = [];
  page.on('pageerror', (e) => errors.push(e.message));
  context.on('request', (r) => asked.push(r.url()));
  await routes(context);
  await page.goto(SITE);
  await page.waitForSelector('.globe.lit', { timeout: 45000 });
  return { page, errors, asked, close: () => context.close() };
}

async function published() {
  const { page: p, errors, asked, close } = await open({ width: 1440, height: 900 });
  check('published: opens at now', (await text(p, '.when span')) === 'now', await text(p, '.when output'));
  check('published: names the forecast', /^ECMWF forecast of \w+ \d+ \w+, \d\d:00 UTC$/.test(await text(p, '.status')), await text(p, '.status'));
  const start = (await state(p)).step;
  await p.click('.speed button >> nth=2');
  await p.waitForFunction((s) => document.querySelector('canvas').hexGlobe.stepNo >= s + 2, start, { timeout: 15000 });
  check('published: Play moves on through the forecast', true);
  await p.click('.play');
  const held = (await state(p)).step;
  await p.waitForTimeout(2500);
  check('published: Pause holds the moment', (await state(p)).step === held);
  for (const s of [0, 80]) {
    await p.locator('.line input').fill(String(s));
    await p.waitForFunction((v) => document.querySelector('canvas').hexGlobe.stepNo === v, s, { timeout: 15000 });
    check(`published: slider to ${s ? 'the end' : 'the start'}`, true, `${await text(p, '.when output')}, ${await text(p, '.when span')}`);
  }
  await p.click('.keys .gb >> nth=1');
  await p.waitForFunction((v) => document.querySelector('canvas').hexGlobe.stepNo === v, start, { timeout: 15000 });
  check('published: Now goes back to now', (await text(p, '.when span')) === 'now');
  const box = await p.locator('canvas').boundingBox();
  await p.mouse.click(box.x + box.width * 0.735, box.y + box.height * 0.48);
  check('published: a hexagon reads its waves', /^Waves of \d+\.\d m, \d+ seconds apart, coming from the/.test(await text(p, '.say')), await text(p, '.say'));
  const lon = () => p.evaluate(() => document.querySelector('canvas').hexGlobe.view.lon);
  const l0 = await lon();
  await p.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 5 });
  await p.mouse.up();
  check('published: dragging turns the globe', (await lon()) > l0 + 5);
  for (let i = 0; i < 5; i++) await p.click(`.sw1 >> nth=${i}`);
  await p.waitForTimeout(1500);
  check('published: no list of surfaces cut off', (await state(p)).crowd === 0);
  const other = asked.filter((u) => new URL(u).origin !== new URL(SITE).origin);
  check('published: nothing is asked from other servers', !other.length, other.slice(0, 2).join(' '));
  check('published: no errors', !errors.length, errors.join('; '));
  await close();
}

async function phone() {
  const { page: p, errors, close } = await open({ width: 360, height: 780 });
  const wide = await p.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1); }).map((e) => e.className || e.tagName));
  check('phone: nothing sticks out at 360 px', !wide.length, wide.join(', '));
  check('phone: no errors', !errors.length, errors.join('; '));
  await p.waitForTimeout(1000);
  await p.screenshot({ path: `${out}/phone.png`, fullPage: true });
  await close();
}

async function direct() {
  const { page: p, errors, asked, close } = await open({ width: 1280, height: 860 }, (c) => c.route('**/data/**', (r) => (r.request().url().startsWith(SITE) ? r.fulfill({ status: 404 }) : r.continue())));
  check('direct: reads ECMWF itself when the files are missing', (await text(p, '.status')).includes('read straight from ECMWF'), await text(p, '.status'));
  check('direct: asks the cloud copy of ECMWF’s data', asked.some((u) => u.includes('ecmwf')));
  await p.locator('.line input').fill('10');
  await p.waitForFunction(() => document.querySelector('canvas').hexGlobe.stepNo === 10, null, { timeout: 30000 });
  check('direct: goes back in time', true, await text(p, '.when span'));
  check('direct: no errors', !errors.length, errors.join('; '));
  await close();
}

async function nothing() {
  const { page: p, close } = await open({ width: 1280, height: 860 }, (c) => c.route(/\/data\/|ecmwf/, (r) => (r.request().url().includes('/assets/') ? r.continue() : r.abort())));
  check('nothing reachable: says that the storms are made up', (await text(p, '.status')).includes('made up'), await text(p, '.status'));
  check('nothing reachable: shows no date', /^Day \d/.test(await text(p, '.when output')), await text(p, '.when output'));
  await close();
}

async function oneMissing() {
  // One moment fails everywhere: the globe keeps the old one, says so, and works again afterwards.
  let bad = true;
  const { page: p, close } = await open({ width: 1280, height: 860 }, (c) => c.route(/\/data\/\d+\.bin|ecmwf.*(index|grib2)/, (r) => (bad === 'on' ? r.abort() : r.continue())));
  await p.click('.play');
  bad = 'on';
  await p.locator('.line input').fill('70');
  await p.waitForFunction(() => document.querySelector('.say').innerText.includes('did not load'), null, { timeout: 20000 });
  check('one missing: says that it did not load', true);
  bad = false;
  await p.locator('.line input').fill('71');
  await p.waitForFunction(() => document.querySelector('canvas').hexGlobe.stepNo === 71, null, { timeout: 20000 });
  check('one missing: the next one works', true);
  await close();
}

const parts = [published, phone, direct, nothing, oneMissing];
await Promise.all(parts.map((f) => f().catch((e) => check(f.name, false, e.message.split('\n')[0]))));
await browser.close();
await server?.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
