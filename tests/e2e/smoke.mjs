import { launch, testData } from './launch.mjs';
const data = await testData(); const { app, page, shot, setOpen } = await launch();
await page.waitForTimeout(1200); await shot('01-home');
await page.click('[data-testid=mode-trails] .btn.primary'); await page.waitForSelector('.editor'); await page.waitForTimeout(700); await shot('02-editor-empty');
setOpen(data.trails); await page.keyboard.press('Control+i'); await page.waitForFunction(() => document.querySelectorAll('.film-item img.in').length >= 10, null, { timeout: 60000 }); await page.waitForTimeout(1500); await shot('03-imported');
await app.close(); console.log('smoke ok');
