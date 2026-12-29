import { expect, test, type Page } from '@playwright/test';

async function showActivity(page: Page, count = 12) {
  await page.route('**/api/transactions*', (route) => route.fulfill({
    json: {
      items: Array.from({ length: count }, (_, id) => ({
        id,
        account: 'ak_activity',
        token: { name: id ? String(id) : 'MUSIC', sale_address: 'ct_activity' },
        tx_type: 'buy',
        volume: '5',
      })),
    },
  }));
  await page.goto('/trends/tokens');
  await page.getByRole('button', { name: 'Recent activity' }).click();
  const track = page.locator('.transactions-carousel-track-smooth');
  await expect(track).toBeVisible();
  return track;
}

test.use({ baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173' });

[1280, 390].forEach((width) => {
  test(`recent activity loops without a gap at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const track = await showActivity(page);
    await expect(track).toHaveCSS('animation-play-state', 'running');
    await expect(track.getByRole('button')).toHaveCount(12);
    const result = await track.evaluate((el) => {
      const motion = el.getAnimations().find((entry) => entry instanceof CSSAnimation)!;
      motion.pause();
      const duration = Number(motion.effect!.getTiming().duration);
      const repeat = el.querySelector('.transactions-carousel-repeat')!;
      const x = (time: number) => {
        motion.currentTime = time;
        return el.getBoundingClientRect().x;
      };
      const start = x(0);
      const speed = start - x(1000);
      const second = start - x(2000);
      x(duration - 1);
      const seam = repeat.getBoundingClientRect().x - start;
      const viewport = el.parentElement!.getBoundingClientRect();
      const covers = repeat.getBoundingClientRect().right >= viewport.right;
      const restart = x(duration);
      motion.play();
      return {
        speed, second, seam, covers, start, restart,
      };
    });
    expect(result.speed).toBeGreaterThan(60);
    expect(result.speed).toBeLessThan(72);
    expect(result.second).toBeCloseTo(result.speed * 2, 1);
    expect(Math.abs(result.seam)).toBeLessThan(0.2);
    expect(result.covers).toBe(true);
    expect(result.restart).toBeCloseTo(result.start, 1);
    await page.locator('.transactions-carousel-container').hover();
    await expect(track).toHaveCSS('animation-play-state', 'paused');
    await page.mouse.move(1, 1);
    await expect(track).toHaveCSS('animation-play-state', 'running');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(track).toHaveCSS('animation-name', 'none');
    await expect(track.locator('.transactions-carousel-repeat')).toBeHidden();
    await expect(page.locator('.transactions-carousel-container')).toHaveCSS('overflow-x', 'auto');
  });
});

test('a single activity card stays in place', async ({ page }) => {
  const track = await showActivity(page, 1);
  await expect(track).toHaveCSS('animation-name', 'none');
  await expect(track.locator('.transaction-card')).toHaveCount(1);
});
