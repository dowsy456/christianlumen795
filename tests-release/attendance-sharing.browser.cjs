/* Shared Firebase fixture. The two accounts exercise the shipping composer,
 * receipt visibility checks, date rollover, and one dated attendance ledger. */
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const { createSharedFirebaseBackend } = require("../tests/shared-firebase-backend.cjs");
(async () => {
  const db = createSharedFirebaseBackend(2), date = "2026-11-30", errors = [];
  const notes = { early: { text: "Practice at noon", attendance: true, order: 0 } };
  for (let n = 1; n < 18; n++) notes["f" + n] = { text: "Day note " + n, order: n };
  notes.late = { text: "Evening practice", attendance: true, order: 99 };
  db.values.music = { playlists: { collection: { ownerCode: "P1", name: "Practice mix",
    tracks: { song: { title: "Song", blobId: "upload", uploaderCode: "P1" } } },
    spare: { ownerCode: "P2", name: "Second mix", tracks: { alias: { title: "Song", blobId: "upload", uploaderCode: "P1", playlistReference: true } } } } };
  db.values.calendar = { activeYear: 2026, years: { 2026: { [date]: notes } } };
  db.values.stickers = { meta: { smile: { name: "Smile", kind: "image", mimeType: "image/png",
    state: "ready", creatorCode: "P1", creatorUsername: "P1", width: 128, height: 128, byteSize: 20 } } };
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome", headless: true });
  try {
    async function login(code, initial = true) {
      const mobile = process.env.CHAT_TEST_MOBILE === "1";
      const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 760 },
        hasTouch: mobile, isMobile: mobile, timezoneId: "America/New_York" });
      await db.bind(context);
      await context.route(/^https?:\/\//, route => route.fulfill({ body: "null", contentType: "application/json" }));
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(pathToFileURL(path.resolve(__dirname, "../index.html")).href);
      await page.waitForFunction(() => document.documentElement.dataset.appReady === "true");
      await page.evaluate(() => { window.attendanceTime = new Date("2026-11-30T18:00:00Z"); ChatApp.getAccurateNow = () => attendanceTime; });
      await page.fill("#login-email", "vincenzo.brogna@students.pittstonarea.com");
      await page.click("#btn-go-login"); await page.fill("#login-code", code); await page.click("#btn-login");
      await page.waitForFunction(initial => ChatApp.calendarState?.connected && ChatApp.calendarState.ready &&
        (!initial || ChatApp.calendarUnreadCount === 2), initial);
      await page.evaluate(() => ChatApp.closeToast());
      return page;
    }
    const first = await login("P1"), second = await login("P2");
    const sameAccount = await login("P1");
    await first.bringToFront();
    await first.evaluate(async date => { await ChatApp.openRoom("test", { quiet: true }); ChatApp.$("msg-input").value = "Bring the ball"; ChatApp.showCalendarDay(date); }, date);
    await first.waitForFunction(() => ChatApp.calendarUnreadCount === 1);
    assert.equal(db.get("calendarAttendanceInbox/P1/" + date + "/early/seen"), true);
    assert.equal(db.get("calendarAttendanceInbox/P1/" + date + "/late"), null);
    assert.equal(await first.evaluate(() => ChatApp.calendarNeedsDecision("2026-11-30", "early")), true);
    const early = first.locator('.calendar-note-item[data-id="early"]');
    await early.click({ button: "right" }); await first.getByRole("menuitem", { name: "Copy", exact: true }).click();
    await first.evaluate(() => ChatApp.openRoom("test", { quiet: true }));
    assert.equal(await first.inputValue("#msg-input"), "Bring the ball");
    await first.keyboard.press("Control+v");
    const noteDraft = first.locator('.chat-share-draft[data-field="sharedNote"]');
    assert.equal(await noteDraft.evaluate(el => getComputedStyle(el).animationName), "replyBarIn");
    await noteDraft.getByRole("button", {name:"Remove Calendar Note"}).click();
    await noteDraft.evaluate(el => {
      if (!el.inert || getComputedStyle(el).animationName !== "replyBarOut") throw new Error("Missing close animation");
    });
    await noteDraft.waitFor({state:"detached"});
    await first.evaluate(() => ChatApp.pasteChatItem());
    await first.evaluate(() => {
      ChatApp.musicCopyItem("collection", "song");
      ChatApp.pasteChatItem(); ChatApp.pasteChatItem();
      ChatApp.pendingPoll = { question: "Rain?", answers: ["Yes", "No"], durationSeconds: 86400 };
      ChatApp.renderPendingPoll();
      return ChatApp.sendStickerMessage({ id: "smile" });
    });
    assert.equal(await first.locator(".chat-share-draft").count(), 2);
    assert.equal(await first.evaluate(() => ChatApp.pendingSticker?.id), "smile");
    assert.deepEqual(db.get("messages/test"), null);
    await first.click("#btn-send");
    await first.waitForFunction(() => !!document.querySelector(".msg-row .chat-shared-note") && !ChatApp.pendingSendCount);
    const message = Object.values(db.get("messages/test"))[0];
    assert.equal(message.sharedMusic.name, "Song"); assert.equal(message.sharedNote.text, "Practice at noon");
    assert.equal(message.sticker.id, "smile"); assert.equal(message.poll.question, "Rain?"); assert.equal(message.text, "Bring the ball");
    await first.waitForFunction(() => !document.querySelector(".chat-share-draft"));
    await first.evaluate(() => { ChatApp.musicPlay = (playlist, song) => { window.selectedSharedAudio = { playlist, song }; }; });
    await first.getByRole("button", { name: "Play Song", exact: true }).click();
    assert.deepEqual(await first.evaluate(() => window.selectedSharedAudio), { playlist: "collection", song: "song" });
    const room = first.locator(".msg-row .chat-shared-note");
    await Promise.all([[first, "accepted"], [sameAccount, "declined"]].map(([page, answer]) =>
      page.evaluate(({ date, answer }) => ChatApp.respondToCalendarNote(date, "late", answer), { date, answer })));
    const sameVoter = Object.values(db.get("calendarAttendance/" + date + "/late"));
    assert.equal(sameVoter.length, 1);
    assert.equal(sameVoter[0].choice, db.get("calendarAttendanceInbox/P1/" + date + "/late/choice"));
    const accepted = room.locator('[data-choice="accepted"]'), declined = room.locator('[data-choice="declined"]');
    await declined.hover();
    await first.evaluate(() => new Promise(resolve => setTimeout(resolve, 180)));
    assert.equal(await first.locator(".calendar-voters-floating.is-visible").count(), 0);
    await accepted.click();
    assert.equal(await accepted.getAttribute("aria-pressed"), "true");
    await first.mouse.move(0, 0);
    await first.waitForTimeout(190); // The shared button's color transition takes 140 ms.
    assert.notEqual(await accepted.evaluate(el => getComputedStyle(el).backgroundColor),
      await declined.evaluate(el => getComputedStyle(el).backgroundColor));
    await second.evaluate(date => ChatApp.showCalendarDay(date), date);
    const peer = second.locator('.calendar-note-item[data-id="early"]');
    await second.evaluate(() => {
      window.rosterFrames = [];
      new MutationObserver(() => {
        const surface = document.querySelector(".calendar-voters-floating.is-visible");
        if (surface) rosterFrames.push(surface.querySelectorAll(".people-tooltip-person").length);
      }).observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:["class"]});
    });
    await peer.getByRole("button", { name: "Accept", exact: true }).click();
    await peer.getByRole("button", { name: "Accept", exact: true }).hover();
    await second.waitForFunction(() => document.querySelector(".calendar-voters-floating .call-viewers-tooltip")?.dataset.viewerCount === "2");
    assert.ok(await second.evaluate(() => rosterFrames.length && rosterFrames.every(count => count > 0)));
    await peer.getByRole("button", { name: "Decline", exact: true }).click();
    assert.equal(await peer.locator('[data-choice="declined"]').getAttribute("aria-pressed"), "true");
    await Promise.all([first, sameAccount].map(page => page.evaluate(date => ChatApp.respondToCalendarNote(date, "early", "accepted"), date)));
    const roster = Object.values(db.get("calendarAttendance/" + date + "/early"));
    assert.equal(roster.filter(user => user.username === "P1").length, 1);
    assert.equal(roster.filter(user => user.username === "P2").length, 1);
    await first.bringToFront();
    await room.getByRole("button", { name: "Decline", exact: true }).hover();
    await first.waitForFunction(() => document.querySelector(".calendar-voters-floating .people-tooltip-person")?.textContent === "P2");
    await first.evaluate(() => { attendanceTime = new Date("2026-12-01T17:00:00Z"); ChatApp.refreshCalendarDate(); });
    assert.equal(await room.locator('[data-choice="declined"]').getAttribute("aria-disabled"), "true");
    await first.evaluate(date => ChatApp.respondToCalendarNote(date, "early", "declined"), date);
    assert.equal(db.get("calendarAttendanceInbox/P1/" + date + "/early/choice"), "accepted");
    await room.locator(".chat-share-body").click();
    assert.equal(await first.evaluate(() => ChatApp.getStoredPlace()), "calendar:" + date);
    const expired = first.locator('.calendar-note-item[data-id="early"] [data-choice="accepted"]');
    assert.equal(await expired.getAttribute("aria-disabled"), "true");
    await expired.hover();
    await first.waitForFunction(() => document.querySelector(".calendar-voters-floating .people-tooltip-person")?.textContent === "P1");
    await first.evaluate(() => ChatApp.showCalendarPage("2026-12-02"));
    const form = first.locator(".calendar-editor-new");
    assert.equal(await form.getByRole("checkbox", { name: "Attendance", exact: true }).isChecked(), false);
    await form.getByRole("checkbox", { name: "Attendance", exact: true }).check();
    await form.getByRole("checkbox", { name: "Repeat", exact: true }).check();
    await form.locator("textarea").fill("Next Wednesday");
    await form.getByRole("button", { name: "Add Note" }).click();
    await first.waitForFunction(() => Object.values(ChatApp.calendarState.notes?.["2026-12-09"] || {}).some(note => note.attendance));
    assert.equal(await form.getByRole("checkbox", { name: "Attendance", exact: true }).isChecked(), false);
    await first.evaluate(async () => {
      await ChatApp.musicSubscribe();
      await ChatApp.openRoom("test", { quiet: true });
      ChatApp.copyChatMusicItem({ kind: "playlist", playlistId: "collection", name: "Practice mix" });
    });
    await first.click("#btn-paste-share");
    await first.click("#btn-send");
    const mix = first.locator(".msg-row .chat-shared-music").filter({ hasText: "Practice mix" });
    await mix.locator(".chat-share-body").click();
    assert.equal(await first.evaluate(() => ChatApp.musicView.id), "collection");
    await first.evaluate(async date => {
      ChatApp.closeMusic(); attendanceTime = new Date("2026-11-30T18:00:00Z"); ChatApp.refreshCalendarDate();
      await ChatApp.saveCalendarNote(date, "early", "", "Practice at noon");
    }, date);
    await first.waitForFunction(() => !ChatApp.calendarState.notes["2026-11-30"]?.early);
    await room.getByText("Calendar note deleted").waitFor();
    assert.equal(await room.locator("button:enabled, .calendar-attendance-actions, .chat-share-body").count(), 0);
    assert.equal(await first.locator(".calendar-voters-floating.is-visible").count(), 0);
    const observer = await loginObserver();
    const unreadBeforeDelete = await observer.evaluate(() => ChatApp.calendarUnreadCount);
    await first.evaluate(async () => {
      ChatApp.musicCopyItem("spare", "alias");
      ChatApp.pasteChatItem(); await ChatApp.sendTextMessage();
    });
    await sameAccount.evaluate(async () => {
      await ChatApp.musicRemoveFromPlaylist("collection", "song");
    });
    await first.waitForFunction(() => !!document.querySelector('.msg-row [data-music-play-profile="audio:P1"][data-music-track-id="upload"]'));
    await sameAccount.evaluate(async () => {
      await ChatApp.db.ref("calendar/years/2026/2026-11-30/late").remove();
      await ChatApp.musicSubscribe();
      const audio = ChatApp.musicLookupTrack("audio:P1", "upload");
      await ChatApp.musicDeleteUpload(audio);
      await ChatApp.musicDeletePlaylist("collection");
    });
    await first.waitForFunction(() => [...document.querySelectorAll(".msg-row .sticker-deleted-copy")].filter(el => el.textContent === "Audio deleted").length === 2);
    await first.locator(".msg-row .chat-shared-music").getByText("Playlist deleted").waitFor();
    await observer.waitForFunction(before => ChatApp.calendarUnreadCount === before - 1 &&
      !ChatApp.calendarNeedsDecision("2026-11-30", "late"), unreadBeforeDelete);
    assert.equal(await first.locator(".msg-row .chat-shared-music button:enabled").count(), 0);
    await second.evaluate(() => ChatApp.musicDeletePlaylist("spare"));
    const reopened = await login("P2", false);
    await reopened.evaluate(() => ChatApp.openRoom("test", {quiet:true}));
    await reopened.waitForFunction(() => ChatApp.musicData.catalogReady &&
      !ChatApp.musicData.playlists.size && document.querySelectorAll(".msg-row .chat-share-card .is-deleted").length === 4);
    assert.equal(await reopened.locator(".msg-row .chat-share-card button:enabled").count(), 0);
    await reopened.context().close();
    async function loginObserver() {
      // P2 has never seen the late note on this day and its attendance inbox is independent of P1.
      await second.evaluate(async () => {
        await ChatApp.openRoom("test", {quiet:true});
        await ChatApp.db.ref("calendarAttendanceInbox/P2/2026-11-30/late").remove();
      });
      await second.waitForFunction(() => ChatApp.calendarNeedsDecision("2026-11-30", "late") && ChatApp.calendarUnreadCount > 0);
      return second;
    }
    await first.evaluate(() => { attendanceTime = new Date("2027-01-01T18:00:00Z"); ChatApp.refreshCalendarDate(); });
    assert.equal(await room.getByText("Calendar note deleted").count(), 1);
    await first.evaluate(async () => {
      await ChatApp.openRoom("test", { quiet: true });
      ChatApp.copyChatMusicItem({ kind: "audio", playlistId: "collection", trackId: "song", name: "Retry song" });
      ChatApp.pasteChatItem(); ChatApp.$("msg-input").value = "Retry text";
      await ChatApp.sendStickerMessage({ id: "smile" });
      const sent = [...ChatApp.msgDataByKey.values()].find(message => message.sharedNote);
      ChatApp.beginEditMessage(sent); ChatApp.cancelEditMessage();
    });
    assert.equal(await first.inputValue("#msg-input"), "Retry text");
    assert.equal(await first.evaluate(() => ChatApp.pendingSticker?.id), "smile");
    assert.equal(await first.locator(".chat-share-draft").count(), 1);
    await first.evaluate(async () => {
      ChatApp.assertExternalStorageConfigured = () => {};
      ChatApp.writeMessageAttachmentsToRef = async () => { throw new Error("Fixture transport failure"); };
      ChatApp.cleanupUnpublishedMessageFiles = async () => {};
      ChatApp.pendingFiles = [{ kind: "file", file: new File(["one"], "retry.txt"), fileName: "retry.txt", size: 3 }];
      await ChatApp.sendTextMessage();
    });
    await first.waitForFunction(() => ChatApp.pendingFiles?.[0]?.fileName === "retry.txt" && ChatApp.pendingShares?.sharedMusic?.name === "Retry song");
    assert.equal(await first.inputValue("#msg-input"), "Retry text");
    assert.equal(await first.evaluate(() => ChatApp.pendingSticker?.id), "smile");
    await first.evaluate(async () => {
      await ChatApp.db.ref("rooms/second").set({ name: "Second room", createdBy: "P1" });
      await ChatApp.db.ref("memberships/P1/second").set(true);
      await ChatApp.openRoom("second", { quiet: true });
    });
    assert.equal(await first.inputValue("#msg-input"), "");
    assert.equal(await first.evaluate(() => ChatApp.hasPendingChatShares() || !!ChatApp.pendingSticker || !!ChatApp.pendingFiles?.length), false);
    await first.evaluate(async () => { ChatApp.$("msg-input").value = "Private draft"; ChatApp.showCalendarPage(); await ChatApp.logoutToLanding(); });
    assert.equal(await first.evaluate(() => ChatApp.hasPendingChatShares() || ChatApp.hasSuspendedCalendarDraft() || ChatApp.pasteChatItem() ||
      !!ChatApp.pendingPoll || !!ChatApp.pendingSticker || !!ChatApp.pendingFiles.length || !!ChatApp.$("msg-input").value), false);
    assert.deepEqual(errors, []);
    console.log("Passed attendance, unread visibility, repeat and expiry, two-account and concurrent same-account responses, live and deleted note, audio and playlist cards, Music cards, combined sends, edit cancellation, upload retry, room isolation and logout.");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
