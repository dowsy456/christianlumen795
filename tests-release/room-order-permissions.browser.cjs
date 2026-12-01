"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const mock = require("../tests/firebase-mock.js");

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(mock);
    await context.route(/^https?:\/\//, route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ "TEST-USER": true, DORMANT: true }) }));
    const page = await context.newPage(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(pathToFileURL(path.resolve(__dirname, "../index.html")).href);
    await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
    await page.evaluate(async () => {
      const db = __testDatabase;
      await db.ref().update({
        "users/TEST-USER/prefs/pinnedRooms": { test: true },
        "users/DORMANT/prefs/pinnedRooms": { a: true },
        "rooms/a": { name: "A", createdBy: "TEST-USER", messageCount: 0 },
        "rooms/b": { name: "B", createdBy: "OTHER", messageCount: 0 },
        "memberships/TEST-USER/a": { joinedAt: 2 }, "memberships/TEST-USER/b": { joinedAt: 3 }
      });
      ChatApp.currentUser = await ChatApp.loginWithCode("TEST-USER");
      ChatApp.setStoredAccountCode("TEST-USER");
      ChatApp.applyResolvedSettings(ChatApp.currentUser.settings);
      ChatApp.setMeHeader(); ChatApp.showView("chat"); ChatApp.attachMemberships(); ChatApp.showLoggedInHome();
      ChatApp.closeToast();
    });
    const byId = id => page.locator('[data-room-row="' + id + '"]');
    const ids = () => page.locator("#rooms-list [data-room-row]").evaluateAll(rows => rows.map(row => row.dataset.roomRow));
    const menu = async id => { await page.evaluate(() => ChatApp.closeMsgMenu(true)); await byId(id).click({ button: "right" }); };
    await page.waitForFunction(() => document.querySelectorAll("#rooms-list [data-room-row]").length === 3);
    assert.deepEqual(await ids(), ["test", "a", "b"]);
    await page.evaluate(() => __testDatabase.ref("rooms/b/lastMessageAt").set(Date.now()));
    assert.deepEqual(await ids(), ["test", "a", "b"]);
    await menu("b");
    assert.equal(await page.locator('[data-menu-group="room"]').isVisible(), false);
    await page.locator('[data-act="moveRoomUp"]').click();
    assert.deepEqual(await ids(), ["test", "b", "a"]);
    await menu("a");
    await page.locator('[data-menu-group="room"]').click();
    await page.locator('[data-act="editRoomName"]').click();
    assert.deepEqual(await page.locator("label.room-edit-permission").allTextContents(), ["Allow Others to Edit"]);
    assert.equal(await page.locator("#room-membersEditIcon").count(), 0);
    await page.locator("label.room-edit-permission:has(#room-membersEditName)").click();
    await page.click("#room-name-save");
    await page.waitForFunction(() => __testDatabase.values.rooms.a.membersEditName === true);
    assert.equal(await page.evaluate(() => !!__testDatabase.values.rooms.a.membersEditIcon), false);
    await menu("a"); await page.locator('[data-menu-group="room"]').click();
    await page.locator('[data-act="editRoomIcon"]').click();
    assert.equal(await page.locator("label.room-edit-permission").innerText(), "Allow Others to Edit");
    assert.equal(await page.locator("#room-membersEditName").count(), 0);
    await page.locator("label.room-edit-permission:has(#room-membersEditIcon)").click();
    await page.click("#btn-room-icon-save");
    await page.waitForFunction(() => __testDatabase.values.rooms.a.membersEditName === true && __testDatabase.values.rooms.a.membersEditIcon === true);
    await page.evaluate(() => __testDatabase.ref("rooms/a/createdBy").set("OTHER"));
    await menu("a"); await page.locator('[data-menu-group="room"]').click();
    assert(await page.locator('[data-act="editRoomName"]').isVisible());
    assert(await page.locator('[data-act="editRoomIcon"]').isVisible());
    assert.equal(await page.locator('[data-act="toggleRoomAccess"]').isVisible(), false);
    await page.locator('[data-act="editRoomName"]').click();
    assert.equal(await page.locator("#room-membersEditName").count(), 0);
    await page.fill("#room-name-edit", "Member Title"); await page.click("#room-name-save");
    await page.waitForFunction(() => __testDatabase.values.rooms.a.name === "Member Title");
    await page.evaluate(() => { ChatApp.closeModal(true); ChatApp.closeMsgMenu(true); });
    await byId("a").scrollIntoViewIfNeeded();
    const source = await byId("a").boundingBox(), target = await byId("test").boundingBox();
    await page.mouse.move(source.x + 22, source.y + source.height / 2); await page.mouse.down();
    await page.mouse.move(target.x + 22, target.y + 4, { steps: 12 }); await page.mouse.up();
    await page.waitForFunction(() => document.querySelector("#rooms-list [data-room-row]")?.dataset.roomRow === "a");
    assert.deepEqual(await ids(), ["a", "test", "b"]);
    assert.equal(await page.evaluate(() => ChatApp.currentRoomId), null);
    await page.evaluate(() => {
      ChatApp.currentUser.username = "Vinny";
      ChatApp.attachMemberships();
    });
    await page.waitForFunction(() => __testDatabase.values.migrations?.roomOrderV1 === true);
    assert.equal(await page.evaluate(() => __testDatabase.values.users.DORMANT.prefs?.pinnedRooms ?? null), null);
    assert.deepEqual(await ids(), ["a", "test", "b"]);
    await menu("b"); await page.locator('[data-menu-group="room"]').click();
    await page.locator('[data-act="editRoomName"]').click();
    assert(await page.locator("label.room-edit-permission:has(#room-membersEditName)").isVisible());
    // Revocation while an editor is open must be enforced at commit as well as at entry.
    await page.evaluate(() => ChatApp.closeModal(true));
    await page.evaluate(async () => {
      ChatApp.currentUser.username = "Tester";
      await __testDatabase.ref("rooms/a/membersEditIcon").set(true);
      ChatApp.openRoomIconEditor("a");
      await __testDatabase.ref("rooms/a/membersEditIcon").set(false);
    });
    const iconBefore = await page.evaluate(() => __testDatabase.get("rooms/a/photoDataURL"));
    await page.click("#btn-room-icon-save");
    await page.waitForFunction(() => !document.querySelector("#btn-room-icon-save")?.disabled);
    assert.equal(await page.evaluate(() => __testDatabase.get("rooms/a/photoDataURL")), iconBefore);
    await page.evaluate(() => { ChatApp.closeModal(true); ChatApp.closeToast(); });
    await page.evaluate(async () => {
      ChatApp.openRoomNameEditor("a");
      await __testDatabase.ref("rooms/a/membersEditName").set(false);
    });
    await page.fill("#room-name-edit", "Disallowed"); await page.click("#room-name-save");
    await page.waitForFunction(() => document.querySelector("#room-name-error")?.textContent.includes("permission"));
    assert.equal(await page.evaluate(() => __testDatabase.get("rooms/a/name")), "Member Title");
    await page.evaluate(() => { ChatApp.closeModal(true); ChatApp.closeToast(); });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.body.dataset.mobileUi === "1");
    await page.evaluate(() => ChatApp.setMobileDrawer("navigation"));
    await byId("b").scrollIntoViewIfNeeded();
    const start = await byId("b").locator(".room-avatar").boundingBox(), end = await byId("a").boundingBox();
    const finger = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: y == null ? [] : [{ x: start.x + start.width / 2, y }] });
    await finger("touchStart", start.y + start.height / 2);
    await finger("touchMove", start.y + start.height / 2 - 8);
    await finger("touchMove", end.y + 5);
    await finger("touchEnd");
    await page.waitForFunction(() => document.querySelector("#rooms-list [data-room-row]")?.dataset.roomRow === "b");
    assert.deepEqual(await ids(), ["b", "a", "test"]);
    await cdp.detach();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForFunction(() => document.body.dataset.mobileUi !== "1");
    await page.evaluate(async () => {
      ChatApp.closeMobileDrawers(); ChatApp.closeToast();
      await ChatApp.ensureActivityModules?.();
      const id = "sample";
      await __testDatabase.ref(ChatApp.htmlHubMetaPath() + "/" + id).set({ id, title: "Original", ownerCode: "TEST-USER", createdAt: Date.now(), schemaVersion: 3 });
      await ChatApp.renameHtmlHubById(id);
    });
    await page.fill("#html-title-edit", "Discard");
    await page.click("#btn-modal-close");
    assert.equal(await page.evaluate(() => __testDatabase.get(ChatApp.htmlHubMetaPath() + "/sample/title")), "Original");
    await page.evaluate(() => ChatApp.renameHtmlHubById("sample"));
    await page.fill("#html-title-edit", "Renamed HTML"); await page.click("#html-title-save");
    await page.waitForFunction(() => __testDatabase.get(ChatApp.htmlHubMetaPath() + "/sample/title") === "Renamed HTML");
    await page.evaluate(async () => {
      await __testDatabase.ref(ChatApp.ADMIN_SCHEDULETYPE_PATH).set("noschool");
      ChatApp.showSchedulesPage("Vinny");
    });
    await page.waitForFunction(() => ChatApp.scheduleType === "noschool");
    for (const key of await page.locator('[data-sched-preview-day]').evaluateAll(nodes => nodes.map(node => node.dataset.schedPreviewDay).filter(Boolean))) {
      await page.locator('[data-sched-preview-day="' + key + '"]').click();
      assert.equal(await page.locator(".sched-person-title").textContent(), "Vinny");
      assert(await page.locator(".sched-grid-row[data-sched-block]").count() > 0);
      assert.equal(await page.locator(".sched-grid-row.is-active").count(), 0);
    }
    await page.click("[data-sched-back]");
    assert.equal(await page.locator(".sched-empty-state").textContent(), "No school");
    await page.evaluate(async () => {
      // Private room reads should survive a delayed presence acknowledgement.
      ChatApp.hasLiveReceiptConnection = () => false;
      const now = Date.now();
      await __testDatabase.ref("messages/test").set({
        a1: { text: "First visible message", userCode: "OTHER", username: "Peer", createdAt: now },
        a2: { text: "Second visible message", userCode: "OTHER", username: "Peer", createdAt: now + 1 }
      });
      await __testDatabase.ref("rooms/test/messageCount").set(2);
    });
    await page.waitForFunction(() => ChatApp.getRoomMissedCount("test") === 2);
    await page.evaluate(() => ChatApp.openRoom("test", { quiet: true }));
    await page.waitForFunction(() => document.querySelector('[data-room-row="test"]').matches(".active") &&
      ChatApp.getRoomMissedCount("test") === 0 && __testDatabase.get("memberships/TEST-USER/test/lastSeenMessageKey") === "a2");
    assert.equal(await byId("test").locator(".room-new-messages").isVisible(), false);
    // A stale membership snapshot must not resurrect the pictured "2".
    await page.evaluate(() => __testDatabase.ref("memberships/TEST-USER/test").set({ joinedAt: 0, lastSeenCount: 0 }));
    assert.equal(await page.evaluate(() => ChatApp.getRoomMissedCount("test")), 0);
    await page.evaluate(async () => {
      const cover = document.createElement("div");
      cover.id = "fixture-cover"; cover.style.cssText = "position:fixed;inset:0;z-index:2147483646;background:#222";
      document.body.append(cover);
      await __testDatabase.ref("messages/test/a3").set({ text: "Covered message", userCode: "OTHER", username: "Peer", createdAt: Date.now() });
    });
    await page.waitForFunction(() => ChatApp.getRoomMissedCount("test") === 1);
    await page.evaluate(() => { document.getElementById("fixture-cover").remove(); ChatApp.queueReceiptVisibilityCheck(); });
    await page.waitForFunction(() => ChatApp.getRoomMissedCount("test") === 0);
    assert.deepEqual(errors, []);
    console.log("PASS room ordering, drag and persistence, permission-aware menus, toggle-only updates, member renaming, admin controls, retired-preference cleanup, touch ordering, revoked grants, No School previews, HTML title cancel/save and visible read watermarks");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
