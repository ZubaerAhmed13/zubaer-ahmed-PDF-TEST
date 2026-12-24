/**
 * Records the real tools with invented documents, for the pages about the tools.
 * 1. python3 scripts/tool-pages/samples.py /tmp/samples   2. npm run build && npm run preview -- --port 4173
 * 3. node scripts/record-guides.mjs /tmp/samples [page …]   (needs ffmpeg; writes public/guides)
 */
import { spawn } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { pages } from './tool-pages/content.mjs';

const [samples, ...only] = process.argv.slice(2), out = fileURLToPath(new URL('../public/guides/', import.meta.url)), origin = process.env.DOCFLOW_URL || 'http://127.0.0.1:4173/zubaer-ahmed-PDF-TEST/';
const work = join(tmpdir(), 'docflow-guides-' + process.pid); await mkdir(out, { recursive: true }); await mkdir(work, { recursive: true });
const ffmpeg = args => new Promise((resolve, reject) => { const child = spawn('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' }); child.on('close', code => code ? reject(Error('ffmpeg ' + code)) : resolve());});
const size = { width: 1100, height: 688 }, scale = 1280 / 1100;
const pointer = () => {
  const make = () => { const node = document.createElement('div'); node.id = 'guide-pointer'; node.setAttribute('popover', 'manual'); node.setAttribute('aria-hidden', 'true');
    Object.assign(node.style, { position: 'fixed', inset: 'auto', left: '0', top: '0', width: '26px', height: '30px', margin: '0', padding: '0', border: '0', background: 'none', pointerEvents: 'none', overflow: 'visible', transform: `translate(${sessionStorage.guideX || 640}px,${sessionStorage.guideY || 520}px)` });
    node.innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30"><path d="M3 2v21l5.6-5.2 3.9 8.8 4-1.8-3.9-8.6H20z" fill="#111827" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>'; document.documentElement.append(node); node.showPopover(); };
  const start = () => { make(); addEventListener('mousemove', event => { const node = document.getElementById('guide-pointer'); sessionStorage.guideX = event.clientX; sessionStorage.guideY = event.clientY; if (node) node.style.transform = `translate(${event.clientX - 3}px,${event.clientY - 2}px)`; }, true); };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start); else start();
};
const browser = await chromium.launch(process.env.DOCFLOW_TEST_CHROMIUM ? { executablePath: process.env.DOCFLOW_TEST_CHROMIUM } : {});

class Scene {
  constructor(page, cdp, film) { Object.assign(this, { page, cdp, film, frames: [], cuts: [], at: [640, 520], on: film, still: null }); }
  now() { return performance.now(); }
  async shoot() { const shot = await Promise.race([this.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 }), new Promise((_, reject) => setTimeout(() => reject(Error('No picture.')), 700))]); return Buffer.from(shot.data, 'base64'); }
  async roll() { while (this.on) { const t = this.now(); try { this.frames.push([t, await this.shoot()]); } catch { await new Promise(done => setTimeout(done, 60)); } const left = 70 - (this.now() - t); await new Promise(done => setTimeout(done, Math.max(4, left))); } }
  pause(ms = 500) { return this.page.waitForTimeout(this.film ? ms : 60); }
  /** Waiting times are shortened in the film. */
  async wait(work, keep = 900) { const start = this.now(); await work; const end = this.now(); if (end - start > keep) this.cuts.push([start, end, keep]); }
  find(target) { return typeof target === 'string' ? this.page.locator(target).first() : target; }
  async to(target, [px, py] = [.5, .5]) { let point = target; if (!Array.isArray(target)) { const node = this.find(target); await node.scrollIntoViewIfNeeded(); await this.pause(120); const box = await node.boundingBox(); point = [box.x + box.width * px, box.y + box.height * py]; }
    const [x, y] = this.at, steps = this.film ? Math.max(6, Math.round(Math.hypot(point[0] - x, point[1] - y) / 34)) : 1;
    for (let i = 1; i <= steps; i++) { const k = i / steps, e = k * k * (3 - 2 * k); await this.page.mouse.move(x + (point[0] - x) * e, y + (point[1] - y) * e); if (this.film) await this.page.waitForTimeout(16); } this.at = point; }
  async click(target, at) { await this.to(target, at); await this.pause(260); await this.page.mouse.down(); await this.pause(70); await this.page.mouse.up(); await this.pause(420); }
  async drag(from, to) { await this.to(from); await this.page.mouse.down(); await this.pause(160); await this.to(to); await this.pause(160); await this.page.mouse.up(); await this.pause(450); }
  async type(target, text, clear = true) { const node = this.find(target); await this.click(node); if (clear) await node.fill(''); if (this.film) await node.pressSequentially(text, { delay: 55 }); else await node.fill(text); await node.dispatchEvent('change'); await this.pause(350); }
  async choose(target, value) { await this.to(target); await this.pause(250); await this.find(target).selectOption(value); await this.pause(600); }
  async run(ready = '.df2-result') { await this.click('[data-run]:visible'); await this.wait(this.page.locator(ready).first().waitFor({ timeout: 240_000 })); await this.pause(1500); }
  /** A place on the A4 page, in points from the top left. */
  async on4(x, y) { const box = await this.find('[data-page-canvas]').boundingBox(); return [box.x + x / 595.28 * box.width, box.y + y / 841.89 * box.height]; }
  /** Opens the finished document in the viewer, so that the result can be seen. */
  async open(next = 1) { await this.click(this.page.getByRole('button', { name: /^Open / }).first()); await this.wait(this.page.locator('.df2-work[data-tool=preview] .df2-page-thumbs canvas').first().waitFor()); await this.pause(1500); for (let i = 1; i < next; i++) await this.click(this.page.getByRole('button', { name: 'Next page' }).first()); if (!this.film) await this.page.waitForTimeout(1500); await this.pause(900); }
  async show(target) { await this.find(target).evaluate((node, smooth) => node.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' }), this.film); await this.page.waitForTimeout(700); }
  async picture() { if (!this.film) { this.still = await this.shoot(); return; } await this.page.waitForTimeout(400); this.still = this.frames.at(-1)[1]; }
}
const { scenes, files } = await import('./tool-pages/scenes.mjs');

for (const entry of pages) {
  if (only.length && !only.includes(entry.slug)) continue;
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: scale, acceptDownloads: true }); await context.addInitScript(entry.film ? pointer : () => undefined);
  const page = await context.newPage(), scene = new Scene(page, await context.newCDPSession(page), !!entry.film), list = files(entry.slug).map(name => join(samples, name)), problems = [];
  page.on('pageerror', error => problems.push(error.message)); page.on('dialog', dialog => void dialog.accept());
  try {
    await page.goto(`${origin}tools/${entry.slug}/`); await page.waitForTimeout(500);
    const rolling = scene.roll(); await scene.pause(500); if (entry.film) { await scene.to('[data-drop] .button'); await scene.pause(450); }
    await page.locator('[data-files]').setInputFiles(list); await scene.wait(page.locator('.df2-work').waitFor({ timeout: 60_000 }), 700); await page.waitForTimeout(entry.film ? 1300 : 2600);
    await scenes[entry.slug]?.(scene); await scene.pause(1700); scene.on = false; await rolling; scene.still ??= await scene.shoot();
    await writeFile(`${work}/still.jpg`, scene.still); await ffmpeg(['-i', `${work}/still.jpg`, '-vf', 'scale=1280:800', '-c:v', 'libwebp', '-quality', '82', join(out, entry.slug + '.webp')]);
    if (entry.film) {
      const clock = t => t - scene.cuts.reduce((sum, [start, end, keep]) => sum + Math.max(0, Math.min(1, (t - start) / (end - start))) * (end - start - keep), 0), first = clock(scene.frames[0][0]), folder = work + '/frames'; await mkdir(folder, { recursive: true });
      const lines = []; for (const [index, [t, data]] of scene.frames.entries()) { await writeFile(`${folder}/${index}.jpg`, data); const next = scene.frames[index + 1]; lines.push(`file '${folder}/${index}.jpg'`, `duration ${Math.max(.002, ((next ? clock(next[0]) : clock(t) + 1200) - clock(t)) / 1000).toFixed(4)}`); }
      await writeFile(`${work}/list.txt`, lines.join('\n')); await ffmpeg(['-f', 'concat', '-safe', '0', '-i', `${work}/list.txt`, '-vf', 'fps=20,scale=1280:800,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-tune', 'animation', '-crf', '27', '-movflags', '+faststart', join(out, entry.slug + '.mp4')]);
      console.log(entry.slug, ((clock(scene.frames.at(-1)[0]) - first) / 1000).toFixed(1) + ' s', scene.frames.length + ' pictures', Math.round((await readFile(join(out, entry.slug + '.mp4'))).length / 1024) + ' KB', problems.join(' | '));
    } else console.log(entry.slug, 'picture', problems.join(' | '));
  } catch (error) { scene.on = false; await page.screenshot({ path: `/tmp/failed-${entry.slug}.png` }).catch(() => undefined); console.log(entry.slug, 'FAILED', String(error).split('\n').slice(0, 3).join(' '), problems.join(' | ')); process.exitCode = 1; }
  await context.close();
}
await browser.close();
