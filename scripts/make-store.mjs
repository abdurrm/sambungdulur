// Generates the pictures for the Google Play page into android/store/:
//   ikon-512.png      full-bleed icon (Play rounds the corners itself)
//   fitur-1024x500.png  feature graphic
//   ponsel-*.png      phone screenshots, 1080x1920
// Drives the production build (vite preview on :4173) with the locally installed Edge, using only the
// fictional family of docs/demo.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'android/store');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173/';
const logo = JSON.parse(fs.readFileSync(path.join(root, 'src/brand/logo.json'), 'utf8'));
const [NILA, SOGAN, PAPER] = ['#4338ca', '#b45309', '#fafaf9'];
fs.mkdirSync(out, { recursive: true });

const mark = (k) => {
  const h = logo.size / 2;
  return `<g transform="translate(${h} ${h}) scale(${k}) translate(${-logo.center[0]} ${-logo.center[1]})"><g fill="none" stroke="${NILA}" stroke-width="${logo.stroke}" stroke-linecap="round" stroke-linejoin="round">`
    + logo.branches.map((d) => `<path d="${d}"/>`).join('') + '</g>'
    + logo.nodes.map((n) => `<circle cx="${n.cx}" cy="${n.cy}" r="${n.r}" fill="${n.tone === 'accent' ? SOGAN : NILA}"/>`).join('') + '</g>';
};
const svg = (k, size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${logo.size} ${logo.size}">${mark(k)}</svg>`;

const browser = await chromium.launch({ channel: 'msedge' });

async function picture(name, width, height, body) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<html><body style="margin:0;background:${PAPER};font-family:'Segoe UI',system-ui,sans-serif">${body}</body></html>`);
  await page.screenshot({ path: path.join(out, name) });
  await page.close();
  console.log('wrote', name);
}

/** The app on a phone with the fictional family open. */
async function phone(shots) {
  const ctx = await browser.newContext({ viewport: { width: 432, height: 768 }, deviceScaleFactor: 2.5, hasTouch: true, isMobile: true, locale: 'id-ID' });
  await ctx.addInitScript(() => {
    localStorage.setItem('sambungdulur.lang', 'id');
    localStorage.setItem('sambungdulur.onboarded', '1');
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto(BASE);
  const tid = (id) => page.getByTestId(id);
  await tid('btn-more').tap();
  await tid('btn-open').tap();
  await tid('open-file-input').setInputFiles({ name: 'Keluarga Santoso.ged', mimeType: 'text/plain', buffer: fs.readFileSync(path.join(root, 'docs/demo/keluarga-contoh.ged')) });
  await tid('open-report').waitFor();
  await tid('open-close').tap();
  await tid('btn-more').tap();
  await tid('btn-settings').tap();
  await tid('set-date-format').selectOption('DD/MM/YYYY');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(900);
  const card = (name) => page.locator('g.person', { hasText: name }).first().locator('.card-bg');
  const shot = async (name) => {
    await page.waitForTimeout(500); // a closing menu gives the focus back
    await page.evaluate(() => document.activeElement?.closest('[role=dialog]') || document.activeElement?.blur());
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, name) });
    console.log('wrote', name);
  };
  await shots({ page, tid, card, shot });
  await ctx.close();
}

/** Dimas in the middle with one generation on either side, so that the cards can be read. */
async function closeUp({ page, tid, card }) {
  await card('Dimas').tap({ force: true });
  await tid('focus-person').tap();
  await tid('sheet-grip').tap();
  await page.waitForTimeout(500);
  await tid('gen-chip').tap();
  const gens = tid('gen-popover');
  await gens.waitFor();
  for (const way of ['up', 'down']) {
    while (await gens.getByTestId(`gen-${way}-minus`).isEnabled()) await gens.getByTestId(`gen-${way}-minus`).tap();
    await gens.getByTestId(`gen-${way}-plus`).tap();
  }
  await page.keyboard.press('Escape');
}

await Promise.all([
  picture('ikon-512.png', 512, 512, svg(0.8, 512)),
  picture('fitur-1024x500.png', 1024, 500, `<div style="display:flex;align-items:center;gap:40px;height:500px;padding:0 80px;box-sizing:border-box">
    ${svg(1, 300)}<div><div style="font-size:76px;font-weight:700;color:${NILA};letter-spacing:-2px">SambungDulur</div>
    <div style="font-size:33px;line-height:1.35;color:#1c1917;margin-top:14px">Silsilah keluarga,<br>tersimpan di perangkat Anda.</div></div></div>`),
  phone(async (p) => {
    await closeUp(p);
    await p.shot('ponsel-1-pohon.png');
    await p.card('Dimas').tap({ force: true });
    await p.shot('ponsel-2-data.png');
    await p.tid('sheet-grip').tap();
    await p.page.waitForTimeout(500);
    await p.tid('btn-more').tap();
    await p.tid('more-theme').tap();
    await p.page.keyboard.press('Escape');
    await p.shot('ponsel-6-gelap.png');
  }),
  phone(async (p) => {
    await p.tid('btn-more').tap();
    await p.tid('btn-export').tap();
    await p.shot('ponsel-5-ekspor.png');
  }),
  phone(async (p) => {
    await closeUp(p);
    await p.tid('btn-more').tap();
    await p.tid('btn-settings').tap();
    await p.tid('bg-kind-tiles').tap();
    await p.tid('bg-motif-kawung').tap();
    await p.page.keyboard.press('Escape');
    await p.shot('ponsel-3-latar.png');
  }),
  phone(async (p) => {
    await p.tid('btn-save').tap();
    await p.tid('save-protect').check();
    await p.shot('ponsel-4-cadangan.png');
  }),
]);
await browser.close();
