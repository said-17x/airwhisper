import { test, expect, chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import qrcode from 'qrcode-generator';
import { pack, toCode } from '../docs/lock.js';
import { room, wav } from './helpers.js';

const channel = process.env.CI ? undefined : 'chrome', url = 'http://localhost:4182/';

/** Opens the page in a browser whose microphone or camera plays a file. */
async function withDevice(testInfo, flag, name, contents, run) {
  const file = testInfo.outputPath(name);
  await writeFile(file, contents);
  const { defaultBrowserType, ...device } = testInfo.project.use, browser = await chromium.launch({ channel, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `${flag}=${file}`] });
  try {
    const { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor } = device;
    const page = await (await browser.newContext({ viewport, userAgent, isMobile, hasTouch, deviceScaleFactor, permissions: ['microphone', 'camera'] })).newPage();
    await page.goto(url);
    await run(page);
  } finally {
    await browser.close();
  }
}

/** Records what the page really sends to the speaker. */
const recordSpeaker = (page) => page.addInitScript(() => {
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) { window.played = { rate: this.buffer.sampleRate, samples: [...this.buffer.getChannelData(0)] }; return start.apply(this, a); };
});

test('what one phone plays, another phone hears and unlocks', async ({ page }, testInfo) => {
  test.setTimeout(60000);
  await recordSpeaker(page);
  await page.goto(url);
  await page.fill('#password', 'maré cheia lua');
  await page.fill('#text', 'Ponte às 18h');
  await expect(page.locator('#room')).toHaveText(/About \d seconds/);
  await page.click('#play');
  await expect(page.locator('#messages li.mine')).toContainText('Ponte às 18h', { timeout: 15000 });
  const { rate, samples } = await page.evaluate(() => window.played), sound = new Float32Array(samples.length + rate * 2);
  sound.set(samples.map((v) => v * 0.3), rate);
  await withDevice(testInfo, '--use-file-for-fake-audio-capture', 'heard.wav', wav(sound, rate), async (other) => {
    await other.fill('#password', 'maré cheia lua');
    await other.click('#listen');
    await expect(other.locator('#hearing')).toHaveText('Receiving a message.', { timeout: 15000 });
    const got = other.locator('#messages li').first();
    await expect(got).toContainText('Ponte às 18h', { timeout: 20000 });
    await expect(got).toContainText('by sound, locked with your password');
    await other.click('#listen');
    await expect(other.locator('#hearing')).toHaveText('Not listening.');
  });
});

test('a noisy recording is read, and the password can be typed afterwards', async ({}, testInfo) => {
  test.setTimeout(60000);
  const sound = room(await pack('Tudo bem aqui', 'casa'), { snr: 5, gain: 0.2, before: 1 });
  await withDevice(testInfo, '--use-file-for-fake-audio-capture', 'noisy.wav', wav(sound, 48000), async (page) => {
    await page.click('#listen');
    const got = page.locator('#messages li').first();
    await expect(got).toContainText('Type the shared password to read it', { timeout: 25000 });
    await page.click('#listen');
    await page.fill('#password', 'casa');
    await got.getByRole('button', { name: 'Try again' }).click();
    await expect(got).toContainText('Tudo bem aqui');
  });
});

/** A short video of a QR code held in front of the camera. */
function video(text) {
  const code = qrcode(0, 'L'), size = 640;
  code.addData(text, 'Byte');
  code.make();
  const n = code.getModuleCount(), scale = Math.floor(520 / n), from = Math.floor((size - n * scale) / 2), light = Buffer.alloc(size * size, 235);
  for (let y = 0; y < n * scale; y++) for (let x = 0; x < n * scale; x++) if (code.isDark(Math.floor(y / scale), Math.floor(x / scale))) light[(y + from) * size + x + from] = 16;
  const frame = Buffer.concat([Buffer.from('FRAME\n'), light, Buffer.alloc((size * size) / 2, 128)]);
  return Buffer.concat([Buffer.from(`YUV4MPEG2 W${size} H${size} F10:1 Ip A1:1 C420jpeg\n`), ...Array(5).fill(frame)]);
}

test('scans a QR code with the camera', async ({}, testInfo) => {
  const text = 'Mensagem mais longa, com acentos: ção. '.repeat(6).trim();
  await withDevice(testInfo, '--use-file-for-fake-video-capture', 'code.y4m', video(toCode(await pack(text, 'casa'))), async (page) => {
    await page.fill('#password', 'casa');
    await page.click('#scan');
    await expect(page.locator('#messages li')).toContainText(text, { timeout: 15000 });
    await expect(page.locator('#scanBox')).toBeHidden();
  });
});

test('says when a QR code is something else', async ({}, testInfo) => {
  await withDevice(testInfo, '--use-file-for-fake-video-capture', 'other.y4m', video('https://example.com'), async (page) => {
    await page.click('#scan');
    await expect(page.locator('#scanSays')).toHaveText('That QR code was not made by airwhisper.');
  });
});

test('shows a QR code that a scanner can read back', async ({ page }) => {
  await page.goto('/');
  await page.fill('#text', 'x'.repeat(850));
  await expect(page.locator('#play')).toBeDisabled();
  await expect(page.locator('#room')).toContainText('It still fits in a QR code');
  await page.click('#code');
  const read = await page.evaluate(() => { const c = document.getElementById('qr'); return jsQR(c.getContext('2d').getImageData(0, 0, c.width, c.height).data, c.width, c.height)?.data; });
  expect(read).toBe(toCode(await pack('x'.repeat(850), '')));
  await page.locator('#codeBox button').click();
  await expect(page.locator('#messages li.mine')).toContainText('not locked');
});

test('opens without internet and fits the screen', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#safety')).toContainText('Without a password');
  await page.fill('#text', '<img src=x onerror=alert(1)>');
  await page.click('#play');
  await expect(page.locator('#messages li p')).toHaveText('<img src=x onerror=alert(1)>', { timeout: 15000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
