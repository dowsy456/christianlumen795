'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../js/core/config.js'), 'utf8');
function model(globals = {}) {
  const ChatApp = { register() {} };
  vm.runInNewContext(source, { ChatApp, URL, ...globals });
  return ChatApp;
}
const legacy = { url: 'https://example.test/Chat-App.exe', minimumVersion: '1.7.8' };
const manifestUrl = 'https://example.test/native-update.json';
const plain = value => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(resolve => setImmediate(resolve));

const releaseURL = version => `https://github.com/dowsy456/chat-app-desktop/releases/download/v${version}/Chat-App.exe`;
const migration = { url: releaseURL('2.10.0'), minimumVersion: '2.10.0', manifestUrl };

test('only Windows versions below the fixed migration floor prompt, including old hosts with an updater bridge', async () => {
  for (const [nativeVersion, required] of [
    ['1.6.1', true], ['1.7.7', true], ['1.7.8', true], ['2.0.1', true], ['2.0.9', true],
    ['2.9.99', true], ['2.10.0', false], ['2.10.1', false], ['2.42.0', false], ['3.0.0', false],
    ['0.0.0', false], ['', false]
  ]) {
    const configured = [];
    const app = model({ location: { protocol: 'chatapp:' }, chatDesktopBuild: {
      nativeVersion, nativeUpdates: true, configureNativeUpdate: async url => configured.push(url)
    } });
    for (const policy of [migration, { ...migration, minimumVersion: '2.0.1' },
      { ...migration, url: releaseURL('2.42.0'), minimumVersion: '2.42.0' }]) {
      assert.equal(app.needsNativeUpdate(policy), required, nativeVersion);
    }
    assert.equal(app.needsNativeUpdate({ manifestUrl }), false, 'a manifest alone cannot force a manual download');
    app.nativeUpdatePolicy = migration; app.nativeUpdatePolicyLoaded = true;
    app.configureNativeUpdates(); await settle();
    assert.deepEqual(configured, [required ? '' : manifestUrl]);
  }
  assert.equal(model({ location: { protocol: 'https:' } }).needsNativeUpdate(migration), false);
  assert.equal(model({ location: { protocol: 'https:' }, chatMobileNative: {} }).needsNativeUpdate(migration), false);
  assert.equal(model({ chatDesktopPreferences: { version: 1 } }).needsNativeUpdate(migration), true);
});

test('the old 2.0.1 link cannot send 1.7.8 or 2.0.1 to an obsolete migration target', () => {
  for (const version of ['1.7.7', '1.7.8', '2.0.1']) {
    const app = model({ chatDesktopBuild: { nativeVersion: version, nativeUpdates: true, configureNativeUpdate() {} } });
    const old = { ...migration, url: releaseURL('2.0.1'), minimumVersion: '2.10.0' };
    assert.equal(app.needsNativeUpdate(old), version === '1.7.7');
  }
});

test('admin saves repair stale tagged minima, and later release links keep the baseline', async () => {
  let stored = { ...migration, minimumVersion: '2.0.1' };
  const app = model(); app.isVinny = () => true; app.nativeUpdatePolicyLoaded = true;
  app.db = { ref: () => ({ transaction: async change => { stored = plain(change(stored)); return { committed: true }; } }) };
  await app.setNativeUpdateURL(migration.url);
  assert.deepEqual(stored, migration);
  await app.setNativeUpdateURL(releaseURL('2.42.0'));
  assert.deepEqual(stored, { ...migration, url: releaseURL('2.42.0') });
  await assert.rejects(app.setNativeUpdateURL(releaseURL('2.0.1')), /2\.10\.0/);
  await assert.rejects(app.setNativeUpdateURL(manifestUrl), /EXE download/);
  assert.deepEqual(stored, { ...migration, url: releaseURL('2.42.0') });
});

test('bad legacy fields cannot discard a valid native manifest, and vice versa', () => {
  const app = model();
  assert.deepEqual(plain(app.normalizeNativeUpdatePolicy({ ...legacy, manifestUrl })), { ...legacy, manifestUrl });
  assert.deepEqual(plain(app.normalizeNativeUpdatePolicy({ url: 'javascript:bad', minimumVersion: 'bad', manifestUrl })), { manifestUrl });
  assert.deepEqual(plain(app.normalizeNativeUpdatePolicy({ ...legacy, manifestUrl: 'http://example.test/update.json' })), legacy);
  assert.equal(app.normalizeNativeUpdatePolicy({ manifestUrl: 'file:///update.json' }), null);
  for (const wrong of [migration.url, 'https://github.com/example/repo/releases/tag/v2.10.0',
    'https://github.com/example/repo/blob/main/native-update.json', 'https://drive.google.com/file/d/example/view']) {
    assert.equal(app.normalizeNativeUpdatePolicy({manifestUrl: wrong}), null);
    assert.throws(() => app.normalizeNativeUpdateManifestURL(wrong), /direct HTTPS/);
  }
  assert.equal(app.normalizeNativeUpdatePolicy({ manifestUrl: manifestUrl + '#fragment' }), null);
});

test('manifest and migration settings save independently without deleting the other field', async () => {
  let stored = { ...legacy }, authorized = true;
  const app = model();
  app.nativeUpdatePolicyLoaded = true; app.isVinny = () => authorized;
  app.db = { ref: key => {
    assert.equal(key, 'admin/desktopUpdate');
    return { transaction: async change => {
      const next = change(stored); if (next !== undefined) stored = plain(next);
      return { committed: next !== undefined };
    } };
  } };
  await app.setNativeUpdateManifestURL(manifestUrl);
  assert.deepEqual(stored, { ...legacy, manifestUrl });
  await app.setNativeUpdateURL('');
  assert.deepEqual(stored, { manifestUrl });
  const repair = { url: migration.url, minimumVersion: '2.10.0' };
  await app.setNativeUpdateURL(repair.url);
  assert.equal(app.NATIVE_MIGRATION_VERSION, '2.10.0');
  assert.deepEqual(stored, { ...repair, manifestUrl });
  await app.setNativeUpdateManifestURL('');
  assert.deepEqual(stored, repair);
  authorized = false;
  await assert.rejects(app.setNativeUpdateManifestURL(manifestUrl), /Only Vinny/);
  assert.deepEqual(stored, repair);
  authorized = true; app.nativeUpdatePolicyLoaded = false;
  await assert.rejects(app.setNativeUpdateManifestURL(manifestUrl), /still loading/);
  assert.deepEqual(stored, repair);
});

test('new desktops receive confirmed manifest changes and clearing, with duplicate snapshots coalesced', async () => {
  const configured = [];
  const app = model({ chatDesktopBuild: { nativeUpdates: true, configureNativeUpdate: async value => configured.push(value) } });
  app.nativeUpdatePolicy = { manifestUrl };
  app.configureNativeUpdates(); await settle();
  assert.deepEqual(configured, [], 'an unconfirmed cached policy cannot clear native configuration');
  app.nativeUpdatePolicyLoaded = true;
  app.configureNativeUpdates(); app.configureNativeUpdates(); await settle();
  assert.deepEqual(configured, [manifestUrl]);
  app.nativeUpdatePolicy = { ...legacy }; app.configureNativeUpdates(); await settle();
  assert.deepEqual(configured, [manifestUrl, ''], 'confirmed removal disables the native candidate');
  app.configureNativeUpdates(); await settle();
  assert.equal(configured.length, 2);
});

test('temporary bridge failure permits a later snapshot to retry configuration', async () => {
  let attempts = 0;
  const app = model({ chatDesktopBuild: { nativeUpdates: true, configureNativeUpdate() { if (++attempts === 1) throw new Error('Unavailable'); } } });
  app.nativeUpdatePolicyLoaded = true; app.nativeUpdatePolicy = { manifestUrl };
  app.configureNativeUpdates(); await settle();
  app.configureNativeUpdates(); await settle();
  assert.equal(attempts, 2);
});
