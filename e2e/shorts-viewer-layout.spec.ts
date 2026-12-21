import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.setContent(`
    <style>* { box-sizing: border-box }</style>
    <div class="shorts-app shorts-watching"><div class="sv-viewer">
      <header class="sv-toolbar"></header>
      <div class="sv-stage"><div class="sv-scroll"><article class="sv-slide">
        <div class="sv-composition">
          <div class="sv-frame">
            <video></video>
            <div class="sv-top-controls"><button>Play</button></div>
            <div class="sv-timeline"><input type="range"><span>0:00 / 0:35</span></div>
          </div>
          <div class="sv-actions"></div>
        </div>
      </article></div></div>
    </div></div>
  `);
  const css = new URL('../src/features/shorts/shorts-viewer.css', import.meta.url);
  await page.addStyleTag({ path: fileURLToPath(css) });
});

test('the Shorts frame resizes with the feed before video metadata is available', async ({ page }) => {
  const frame = page.locator('.sv-frame');

  const expectPortraitAt = async (height: number) => {
    await page.setViewportSize({ width: 1440, height });
    await expect(frame).toBeVisible();
    await expect.poll(() => frame.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return Math.abs(box.width - Math.min(520, box.height * (9 / 16)));
    })).toBeLessThan(1);
  };

  await expectPortraitAt(640);
  await expectPortraitAt(900);
  await expectPortraitAt(1080);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(frame).toHaveCSS('width', '390px');
});

test('fading the Shorts bars preserves the video frame and scroll snap height', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const frame = page.locator('.sv-frame');
  const feed = page.locator('.sv-scroll');
  const toolbar = page.locator('.sv-toolbar');
  const timeline = page.locator('.sv-timeline');
  const setHidden = (hidden: boolean) => page.locator('.sv-toolbar, .sv-timeline')
    .evaluateAll((bars, value) => bars.forEach((bar) => { bar.toggleAttribute('inert', value); }), hidden);
  const initialFrame = await frame.boundingBox();
  const initialHeight = await feed.evaluate((el) => el.clientHeight);
  await setHidden(true);
  await frame.hover();
  await expect(toolbar).toBeHidden();
  await expect(timeline).toBeHidden();
  expect(await frame.boundingBox()).toEqual(initialFrame);
  expect(await feed.evaluate((el) => el.clientHeight)).toBe(initialHeight);

  await setHidden(false);
  await expect(toolbar).toHaveCSS('opacity', '1');
  await expect(timeline).toHaveCSS('opacity', '1');
  await expect.poll(() => page.locator('.sv-top-controls').evaluate((el) => (
    el.getBoundingClientRect().top >= document.querySelector('.sv-toolbar')!.getBoundingClientRect().bottom
  ))).toBe(true);
  expect(await frame.boundingBox()).toEqual(initialFrame);
  expect(await feed.evaluate((el) => el.clientHeight)).toBe(initialHeight);
});

test('a click on the video timeline seeks to the point it fills in Arabic', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
  const scrubber = page.getByRole('slider');
  const { width, height } = (await scrubber.boundingBox())!;
  await scrubber.click({ position: { x: width * 0.25, y: height / 2 } });
  const value = Number(await scrubber.inputValue());
  expect(value).toBeGreaterThan(20);
  expect(value).toBeLessThan(30);
});
