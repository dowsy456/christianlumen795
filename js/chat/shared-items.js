/* The app clipboard carries references. Each message has one slot for a
 * calendar occurrence and one for Music. No media bytes enter chat records. */
(function (App) {
  "use strict";
  let clipboard, menu, pasteButton, channel, automaticPaste = false;
  const drafts = new Map();
  const cleanName = value => typeof value === "string" && value.trim() ? value.trim().slice(0, 300) : "";
  const musicId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,180}$/.test(value);
  function normalize(item) {
    if (!item || typeof item !== "object") return null;
    if (item.kind === "note" && App.validCalendarShareIdentity?.(item.date, item.id) && typeof item.text === "string" && item.text.trim()) {
      return { kind: "note", date: item.date, id: item.id, text: item.text.slice(0, 10000), attendance: item.attendance === true };
    }
    if (!["audio", "playlist"].includes(item.kind) || !cleanName(item.name)) return null;
    const library = typeof item.playlistId === "string" && item.playlistId.startsWith("audio:") && musicId(item.playlistId.slice(6));
    if (!musicId(item.playlistId) && !(library && item.kind === "audio")) return null;
    const result = { kind: item.kind, playlistId: item.playlistId, name: cleanName(item.name) };
    if (item.kind === "audio") {
      if (!musicId(item.trackId)) return null;
      result.trackId = item.trackId;
      if (typeof item.libraryId === "string" && item.libraryId.startsWith("audio:") && musicId(item.libraryId.slice(6)) && musicId(item.audioId)) {
        result.libraryId = item.libraryId; result.audioId = item.audioId;
      }
    }
    return result;
  }
  const slot = item => item.kind === "note" ? "sharedNote" : "sharedMusic";
  const label = item => item.kind === "note" ? "Calendar Note" : item.kind === "playlist" ? "Playlist" : "Audio";
  const inRoom = () => App.canChat() && App.getStoredPlace() === "room:" + App.currentRoomId;
  App.hasPendingChatShares = () => !!(App.pendingShares?.sharedNote || App.pendingShares?.sharedMusic);
  App.hasSuspendedCalendarDraft = () => drafts.size > 0;
  App.validSharedMessageItem = (value, field) => {
    const item = normalize(value); return item && slot(item) === field ? item : null;
  };
  App.sharedItemPreview = msg => msg?.sharedNote?.text || msg?.sharedMusic?.name || "";
  function updatePasteButton() {
    if (!pasteButton) return;
    pasteButton.hidden = !clipboard || !automaticPaste || !inRoom();
    if (clipboard) {
      const title = "Paste " + label(clipboard);
      pasteButton.dataset.tooltip = title; pasteButton.setAttribute("aria-label", title);
    }
  }
  function copy(item, announce = true) {
    const value = normalize(item);
    if (!value || !App.currentUser) return false;
    clipboard = value; automaticPaste = true; updatePasteButton();
    if (announce) {
      channel?.postMessage({ account: App.currentUser.code, item: value });
      App.showToast?.({ title: label(value) + " Copied", body: "Paste it into a room message.", duration: 1600 });
    }
    return true;
  }
  App.copyChatMusicItem = copy;
  App.clearChatItemClipboard = function (broadcast = true) {
    if (clipboard && broadcast && App.currentUser) channel?.postMessage({ account: App.currentUser.code, item: null });
    clipboard = null; automaticPaste = false; updatePasteButton();
  };
  App.pasteChatItem = function () {
    if (!clipboard || !inRoom() || App.editState?.saving) return false;
    const field = slot(clipboard);
    const original = App.editState && (App.msgDataByKey.get(App.editState.key) || App.editState.originalMessage);
    if (App.pendingShares?.[field] || original?.[field]) {
      App.showToast?.({ title: "Already Attached", body: field === "sharedNote" ? "One calendar note can be attached per message." : "One audio or playlist can be attached per message." });
      return true;
    }
    App.pendingShares = { ...App.pendingShares, [field]: clipboard };
    automaticPaste = false; updatePasteButton();
    App.renderPendingShares(); App.$("msg-input")?.focus();
    return true;
  };
  function showMenu(event, anchor, title, run, paste) {
    event.preventDefault(); event.stopPropagation();
    if (!menu) { menu = document.createElement("div"); menu.className = "msg-menu"; menu.hidden = true; menu.id = "chat-item-menu"; document.body.append(menu); }
    const source = App.ensureMsgTextMenu().querySelector('[data-msg-text-act="copy"]');
    const button = source.cloneNode(true);
    button.removeAttribute("data-msg-text-act"); button.querySelector(".msg-menu-label").textContent = title;
    if (paste) button.querySelector(".msg-menu-icon").innerHTML = pasteIcon;
    button.onclick = () => { App.closeContextMenu(menu, { immediate: true }); run(); };
    menu.replaceChildren(button); App.openContextMenu(menu);
    const bounds = anchor.getBoundingClientRect();
    App.positionContextMenu(menu, { x: event.clientX || bounds.left + 12, y: event.clientY || bounds.top + 12 });
  }
  App.bindCalendarNoteCopy = function (card, date, id) {
    card.tabIndex = 0;
    const open = e => {
      const note = App.calendarState?.notes?.[date]?.[id];
      if (note?.text) showMenu(e, card, "Copy", () => copy({ kind: "note", date, id, text: note.text, attendance: note.attendance }));
    };
    card.addEventListener("contextmenu", open);
    card.addEventListener("keydown", e => { if (e.key === "ContextMenu" || e.shiftKey && e.key === "F10") open(e); });
  };
  function node(tag, className, text) {
    const el = document.createElement(tag); el.className = className;
    if (text != null) el.textContent = text; return el;
  }
  const pasteIcon = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.8"><path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="8" y="3" width="8" height="4" rx="1.5"/></svg>';
  const cardData = new WeakMap();
  function showAvailability(card, record, confirmed) {
    const { item, row, play } = cardData.get(card);
    if (!record && confirmed) {
      if (card.dataset.availability !== "deleted") {
        const deleted = node("button", "sticker-message is-deleted");
        deleted.type = "button"; deleted.disabled = true;
        const name = item.kind === "note" ? "Calendar note" : label(item);
        deleted.append(node("span", "sticker-deleted-copy", name + " deleted"));
        card.replaceChildren(deleted); card.dataset.availability = "deleted";
      }
      return false;
    }
    if (!record && card.dataset.availability === "deleted") return false;
    if (row.parentNode !== card) card.replaceChildren(row);
    card.dataset.availability = record ? "available" : "loading";
    if (row.tagName === "BUTTON") row.disabled = !record;
    if (play) play.disabled = !record || !!App.musicJamIsGuest?.();
    return true;
  }
  function updateNote(card) {
    const { item, mark, title } = cardData.get(card);
    const state = App.calendarState;
    const live = state?.notes?.[item.date]?.[item.id];
    if (!showAvailability(card, live, state?.ready)) return;
    const text = live?.text || item.text;
    if (title.textContent !== text) title.textContent = text;
    const today = item.date === App.calendarDateKey();
    if (mark.dataset.today !== String(today)) {
      mark.dataset.today = String(today); mark.className = today ? "home-row-mark" : "home-reminder-date";
      if (today) mark.innerHTML = App.homeIcon("today");
      else mark.textContent = new Date(item.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }
    if (card.dataset.draft === "1") return;
    const controls = card.querySelector(".calendar-attendance-actions");
    if (live?.attendance) {
      if (controls) App.syncAttendanceControls(controls);
      else card.append(App.makeAttendanceControls(item.date, item.id));
    } else controls?.remove();
  }
  App.refreshSharedCalendarCards = function () {
    for (const card of document.querySelectorAll(".chat-shared-note")) if (cardData.has(card)) updateNote(card);
  };
  function updateMusic(card) {
    const data = cardData.get(card), { item, mark, title, play } = data;
    const source = App.getChatMusicArtwork?.(item);
    let record = source;
    if (item.kind === "audio") {
      const owner = source?.uploaderCode || App.musicData?.playlists.get(item.playlistId)?.ownerCode;
      const libraryId = item.libraryId || (owner && source?.blobId ? App.musicLibraryId(owner) : "");
      const audioId = item.audioId || source?.blobId;
      if (libraryId && audioId) {
        const original = App.musicLookupTrack?.(libraryId, audioId);
        record = original && (source?.blobId === audioId ? source : original);
      }
    }
    if (!showAvailability(card, record, App.musicData?.catalogReady)) return;
    if (play && record) {
      play.dataset.musicPlayProfile = record.playlistId;
      play.dataset.musicTrackId = record.id;
    }
    const name = cleanName(record?.title || record?.name) || item.name;
    if (title.textContent !== name) title.textContent = name;
    if (play) play.setAttribute("aria-label", "Play " + name);
    if (data.record === record && mark.childNodes.length) return;
    data.record = record;
    if (typeof record?.photoDataURL === "string" && /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(record.photoDataURL)) {
      const img = node("img", ""); img.alt = ""; mark.replaceChildren(img);
      App.applyCroppedImage(img, record.photoDataURL, record.photoTransform, 40, 132);
    } else mark.innerHTML = App.musicIconMarkup();
  }
  function makeCard(item, draft) {
    const note = item.kind === "note", audio = item.kind === "audio";
    const card = node("div", note ? "chat-share-card chat-shared-note" : "chat-share-card chat-shared-music");
    card.dataset.draft = draft ? "1" : "0";
    const row = node(draft || audio ? "div" : "button", "home-hub-row chat-share-body");
    if (row.tagName === "BUTTON") {
      row.type = "button";
      row.onclick = () => note ? App.showCalendarDay(item.date) : App.openMusic({ kind: "playlist", id: item.playlistId });
    }
    const mark = node("span", note ? "home-row-mark" : "chat-share-art home-row-mark");
    const copyText = node("span", "home-row-copy"), title = node("strong", "chat-share-title");
    copyText.append(title); row.append(mark, copyText);
    let play;
    if (!draft && audio) {
      play = node("button", "btn tiny chat-share-play"); play.type = "button";
      play.innerHTML = App.musicPlayIconMarkup();
      play.disabled = !!App.musicJamIsGuest?.(); row.append(play);
    } else if (!draft) { const arrow = node("span", "home-row-arrow"); arrow.innerHTML = App.homeIcon("right"); row.append(arrow); }
    cardData.set(card, { item, row, title, mark, play }); card.append(row);
    if (note) updateNote(card); else updateMusic(card);
    return card;
  }
  App.renderSharedMessageItems = function (host, message) {
    for (const field of ["sharedNote", "sharedMusic"]) {
      const item = App.validSharedMessageItem(message[field], field);
      if (item) host.append(makeCard(item, false));
    }
  };
  const closingDrafts = new WeakMap();
  App.renderPendingShares = function () {
    const host = App.$("chat-overlays");
    if (!host) return;
    const previous = host.querySelectorAll(".chat-share-draft");
    updatePasteButton();
    if (!previous.length && !App.hasPendingChatShares()) return;
    const active = new Set();
    for (const bar of previous) {
      const item = App.pendingShares?.[bar.dataset.field];
      if (bar.dataset.room !== App.currentRoomId || (item && cardData.get(bar.querySelector(".chat-share-card"))?.item !== item)) {
        bar.remove();
      } else if (item) {
        if (bar.inert) {
          closingDrafts.delete(bar);
          bar.inert = false;
          bar.classList.replace("closing", "open");
        }
        active.add(bar.dataset.field);
        bar.querySelector(".overlay-close").disabled = !!App.editState?.saving;
      } else if (!bar.inert) {
        bar.inert = true;
        bar.classList.remove("open");
        bar.classList.add("closing");
        const closing = Promise.allSettled(bar.getAnimations().map(animation => animation.finished));
        closingDrafts.set(bar, closing);
        closing.then(() => {
          if (closingDrafts.get(bar) !== closing) return;
          closingDrafts.delete(bar);
          bar.remove(); App.syncChatOverlayMetrics();
        });
      }
    }
    for (const [field, item] of Object.entries(App.pendingShares || {})) {
      if (active.has(field)) continue;
      const bar = node("div", "poll-draft-bar overlay-box chat-share-draft open");
      bar.dataset.field = field; bar.dataset.room = App.currentRoomId;
      const head = node("div", "overlay-box-head"), name = node("span", "overlay-panel-title", label(item));
      const remove = node("button", "overlay-close"); remove.type = "button"; remove.disabled = !!App.editState?.saving;
      remove.setAttribute("aria-label", "Remove " + label(item)); remove.innerHTML = App.pollActionIcon("close");
      remove.onclick = () => { delete App.pendingShares[field]; App.renderPendingShares(); };
      head.append(name, remove); bar.append(head, makeCard(item, true)); host.append(bar);
    }
    App.syncChatOverlayMetrics();
  };
  App.clearPendingShares = function () { App.pendingShares = {}; App.renderPendingShares(); };
  App.suspendCalendarChatDraft = function () {
    if (!inRoom()) return;
    const saved = App.editState?.draft || { text: App.$("msg-input").value, shares: App.pendingShares, sticker: App.pendingSticker,
      files: App.pendingFiles, reply: App.replyState, poll: App.pendingPoll, voice: App.voicePreviewBlob, voiceFile: App.voicePreviewFile };
    if (saved.text || Object.keys(saved.shares || {}).length || saved.sticker || saved.files?.length || saved.reply || saved.poll || saved.voice) {
      drafts.set(App.currentRoomId, saved);
    }
  };
  App.restoreCalendarChatDraft = function (room) {
    const draft = drafts.get(room);
    if (draft) {
      drafts.delete(room); const input = App.$("msg-input"); input.value = draft.text || ""; App.lastMsgInputVal = input.value;
      App.pendingFiles = draft.files || []; App.pendingSticker = draft.sticker; App.pendingPoll = draft.poll; App.pendingShares = draft.shares || {};
      if (draft.reply) App.setReplyState(draft.reply);
      if (draft.voice) { App.setVoicePreview?.(draft.voice); if (draft.voiceFile) App.voicePreviewFile = draft.voiceFile; }
      App.renderFilesBar(); App.renderPendingPoll(); App.syncComposerPreviewHeight();
    }
    App.renderPendingShares();
  };
  App.discardUnjoinedCalendarDrafts = function (memberships) {
    for (const [room, draft] of drafts) {
      if (memberships?.has(room)) continue;
      for (const file of draft.files || []) {
        if (String(file?.previewURL || "").startsWith("blob:")) URL.revokeObjectURL(file.previewURL);
      }
      drafts.delete(room);
    }
  };
  App.resetChatShares = function () {
    App.discardUnjoinedCalendarDrafts(); App.clearChatItemClipboard(); App.clearPendingShares(); if (menu) App.closeContextMenu(menu, { immediate: true });
  };
  App.register("chat/shared-items", function () {
    // Sharing between open app tabs needs neither the OS clipboard nor a
    // persistent copy of note text in browser storage.
    try {
      channel = new BroadcastChannel("chat-app-shared-items");
      channel.onmessage = event => {
        if (!App.currentUser || event.data?.account !== App.currentUser.code) return;
        if (event.data.item) copy(event.data.item, false); else App.clearChatItemClipboard(false);
      };
    } catch {}
    pasteButton = node("button", "icon-btn composer-tool-btn"); pasteButton.id = "btn-paste-share";
    pasteButton.type = "button"; pasteButton.hidden = true; pasteButton.innerHTML = pasteIcon; pasteButton.onclick = App.pasteChatItem;
    App.$("btn-upload")?.after(pasteButton);
    const canPasteHere = event => automaticPaste && !event.defaultPrevented && !App.musicScreenOpen && App.canAcceptChatFiles() &&
      (event.target === App.$("msg-input") || !event.target.closest?.("input,textarea,[contenteditable='true'],[role='dialog']"));
    document.addEventListener("keydown", event => {
      if (event.repeat || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "v") return;
      if (canPasteHere(event) && App.pasteChatItem()) event.preventDefault();
    });
    document.addEventListener("paste", event => {
      if (!event.clipboardData?.files?.length && canPasteHere(event) && App.pasteChatItem()) event.preventDefault();
    }, true);
    for (const type of ["cut", "copy"]) document.addEventListener(type, App.clearChatItemClipboard);
    App.$("msg-input")?.addEventListener("contextmenu", e => {
      if (clipboard && inRoom()) showMenu(e, e.currentTarget, "Paste " + label(clipboard), App.pasteChatItem, true);
    });
    document.addEventListener("pointerdown", e => { if (menu && !menu.hidden && !menu.contains(e.target)) App.closeContextMenu(menu, { immediate: true }); }, true);
    document.addEventListener("keydown", e => { if (menu && !menu.hidden && e.key === "Escape") App.closeContextMenu(menu, { immediate: true }); });
    document.addEventListener("music-catalog-changed", () => { for (const card of document.querySelectorAll(".chat-shared-music")) if (cardData.has(card)) updateMusic(card); });
  });
})(globalThis.ChatApp);
