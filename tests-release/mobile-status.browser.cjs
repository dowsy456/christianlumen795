'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium, devices } = require('playwright');
const database = require('../tests/firebase-mock.js');

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true });
  try {
    const context = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: 'chromium' });
    await context.addInitScript(database);
    await context.route(/^https?:\/\//, route => route.fulfill({ json: null, headers:{'access-control-allow-origin':'*'} }));
    const page = await context.newPage();
    await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    await page.waitForFunction(() => document.documentElement.dataset.appReady === 'true');
    await page.evaluate(async () => {
      ChatApp.currentUser = await ChatApp.loginWithCode('TEST-USER');
      ChatApp.startAppPresence();
    });
    await page.waitForFunction(() => ChatApp.presenceDeviceFor(ChatApp.currentUser.code) === 'mobile');
    assert.equal(await page.evaluate(() => ChatApp.devicePresenceLabel(ChatApp.currentUser.code, 'online')), 'Online');
    await page.evaluate(() => ChatApp.setNotificationStatus('dnd'));
    await page.waitForFunction(() => ChatApp.getUserVisiblePresence(ChatApp.currentUser.code) === 'dnd');
    await page.evaluate(async () => {
      const now = Date.now();
      await ChatApp.db.ref('appPresence/' + ChatApp.currentUser.code + '/desktop').set({ v:2, platform:'desktop', idle:false, updatedAt:now, inputAt:now });
    });
    await page.waitForFunction(() => ChatApp.presenceDeviceFor(ChatApp.currentUser.code) === 'desktop');
    const start = Date.now();
    await page.touchscreen.tap(16, 16);
    await page.waitForFunction(() => ChatApp.presenceDeviceFor(ChatApp.currentUser.code) === 'mobile', null, { timeout: 2000 });
    const elapsed = Date.now() - start;
    const info = await page.evaluate(() => {
      const el = document.createElement('div');
      el.innerHTML = ChatApp.buildUserProfileCardHTML(ChatApp.currentUser);
      const status = el.querySelector('.user-profile-presence');
      document.body.append(el);
      const width = getComputedStyle(status, '::before').width;
      const height = getComputedStyle(status, '::before').height;
      el.remove();
      return { label: status.textContent, width, height };
    });
    assert.deepEqual(info, { label:'Do Not Disturb', width:'11px', height:'16px' });
    console.log('Touch restored the phone indicator in ' + elapsed + ' ms in the local database fixture.');
    await context.close();
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
