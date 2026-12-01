/* rooms/list: methods register before ordered initialization. */
(function (App) {
  "use strict";
  App.bindOrderedRows = function (group, { scroller, rowSelector, touchHandle, enabled, move, classPrefix }) {
    // Capture only once a press becomes a drag. Touch users drag the artwork
    // and can still pan the rest of a row, tap Play, or use its menu.
    let suppressClick = false;
    group.addEventListener('click', event => {
      if (!suppressClick || event.detail === 0) return;
      suppressClick = false; event.preventDefault(); event.stopImmediatePropagation();
    }, true);
    group.onpointerdown = down => {
      suppressClick = false;
      const row = down.target.closest(rowSelector);
      if (!row || !enabled(row) || !down.isPrimary || down.button !== 0 || down.target.closest('button') ||
          (down.pointerType === 'touch' && !down.target.closest(touchHandle))) return;
      const listeners = new AbortController(), options = { signal: listeners.signal };
      const pointer = down.pointerId;
      let x = down.clientX, y = down.clientY, dragging = false, frame = 0, lastFrame = 0;
      let target = null, after = false;
      function mark(next, below) {
        if (target === next && below === after) return;
        target?.classList.remove(classPrefix + '-drop-before', classPrefix + '-drop-after');
        target = next;
        after = below;
        target?.classList.add(after ? classPrefix + '-drop-after' : classPrefix + '-drop-before');
      }
      function update(now, scroll = true) {
        frame = 0;
        if (!row.isConnected || !enabled(row)) { finish(); return; }
        const box = scroller.getBoundingClientRect();
        const within = x >= box.left && x < box.right && y >= box.top - 16 && y <= box.bottom + 16;
        if (!within) { mark(null, false); return; }
        const edge = Math.min(70, box.height / 5);
        const speed = Math.min(1, Math.max(0, (y - box.bottom + edge) / edge)) -
          Math.min(1, Math.max(0, (box.top + edge - y) / edge));
        const previous = scroller.scrollTop;
        if (scroll && speed) scroller.scrollTop += speed * Math.min(now - lastFrame || 16, 32) * 0.9;
        lastFrame = now;
        const probeY = Math.max(box.top + 1, Math.min(box.bottom - 1, y));
        let hit = document.elementFromPoint(x, probeY)?.closest(rowSelector);
        if (!hit) {
          const bounds = group.getBoundingClientRect();
          if (probeY < bounds.top) hit = group.firstElementChild;
          else if (probeY >= bounds.bottom) hit = group.lastElementChild;
        }
        if (hit && hit !== row && group.contains(hit)) {
          const rect = hit.getBoundingClientRect(), middle = rect.top + rect.height / 2;
          const below = Math.abs(y - middle) < 2 ? !!(row.compareDocumentPosition(hit) & Node.DOCUMENT_POSITION_FOLLOWING) : y > middle;
          mark(hit, below);
        } else mark(null, false);
        if (scroll && speed && scroller.scrollTop !== previous) frame = requestAnimationFrame(update);
      }
      function finish(commit = false) {
        if (frame) cancelAnimationFrame(frame);
        if (dragging) suppressClick = true;
        listeners.abort();
        if (group.hasPointerCapture(pointer)) group.releasePointerCapture(pointer);
        row.classList.remove(classPrefix + '-dragging');
        if (commit && dragging && target?.isConnected && row.isConnected) {
          move(row, target, after);
        }
        mark(null, false);
      }
      window.addEventListener('pointermove', event => {
        if (event.pointerId !== pointer) return;
        x = event.clientX; y = event.clientY;
        if (!dragging) {
          if (Math.hypot(x - down.clientX, y - down.clientY) < 5) return;
          if (!group.isConnected || !row.isConnected) { finish(); return; }
          dragging = true; App.cancelMobileContextHold?.(); row.classList.add(classPrefix + '-dragging'); group.setPointerCapture(pointer);
        }
        if (!frame) frame = requestAnimationFrame(update);
      }, options);
      window.addEventListener('pointerup', event => {
        if (event.pointerId !== pointer) return;
        if (frame) cancelAnimationFrame(frame);
        if (dragging) { x = event.clientX; y = event.clientY; update(performance.now(), false); }
        finish(true);
      }, options);
      const cancel = event => { if (event.pointerId === pointer) finish(); };
      window.addEventListener('pointercancel', cancel, options);
      group.addEventListener('lostpointercapture', event => { if (event.target === group) cancel(event); }, options);
      window.addEventListener('blur', () => finish(), options);
    };
  };
App.setRoomsCount = function (n) {
  const count = Number(n) || 0;
  const mini = App.$("rooms-mini");
  if (mini) {
    mini.textContent = String(count);
    mini.setAttribute("aria-label", `${count} ${count === 1 ? "room" : "rooms"}`);
  }
  if (App.roomsBlockEl) App.roomsBlockEl.hidden = count <= 0;
};
App.getSidebarRoomVisibilityState = function (allRooms = App.getSortedRoomEntries()) {
  const publicRooms = [];
  const privateRooms = [];
  for (const room of allRooms) {
    const meta = App.roomsMetaCache.get(room.roomId) || null;
    if (App.isPrivateRoomMeta(meta)) privateRooms.push(room);else publicRooms.push(room);
  }
  const hasPublic = publicRooms.length > 0;
  const hasPrivate = privateRooms.length > 0;
  const canToggle = hasPublic && hasPrivate;
  if (hasPublic && !App.sidebarRoomsHadPublic) {
    App.sidebarRoomsMode = "public";
  } else if (!hasPublic && hasPrivate) {
    App.sidebarRoomsMode = "all";
  } else if (!hasPrivate) {
    App.sidebarRoomsMode = "public";
  }
  App.sidebarRoomsHadPublic = hasPublic;
  const showAll = canToggle ? App.sidebarRoomsMode === "all" : !hasPublic && hasPrivate;
  return {
    allRooms,
    visibleRooms: showAll ? allRooms : publicRooms,
    hasPublic,
    hasPrivate,
    canToggle,
    showAll
  };
};
App.adjacentVisibleRoom = function (id, offset) {
  const rows = App.getSidebarRoomVisibilityState().visibleRooms;
  const index = rows.findIndex(row => row.roomId === id);
  return index >= 0 ? rows[index + offset]?.roomId : null;
};
App.syncRoomsListToggleUI = function (state) {
  if (!App.roomsBlockEl) return;
  const title = state.showAll ? "All Rooms" : "Public Rooms";
  if (App.roomsTitleEl) App.roomsTitleEl.textContent = title;
  if (App.roomsSubtitleEl) {
    App.roomsSubtitleEl.textContent = state.showAll ? "Public and Private Rooms" : "Public Rooms";
    App.roomsSubtitleEl.hidden = !state.showAll;
  }
  App.roomsBlockEl.classList.toggle("rooms-toggleable", !!state.canToggle);
  App.roomsBlockEl.classList.toggle("rooms-showing-all", !!state.showAll);
  App.roomsBlockEl.classList.toggle("rooms-has-private", !!state.hasPrivate);
  App.roomsBlockEl.setAttribute("aria-label", title);
  App.roomsBlockEl.removeAttribute("title");
  App.roomsBlockEl.removeAttribute("role");
  App.roomsBlockEl.removeAttribute("tabindex");
  App.roomsBlockEl.removeAttribute("aria-pressed");
  if (App.roomsModeToggleEl) {
    App.roomsModeToggleEl.hidden = !state.canToggle;
    App.roomsModeToggleEl.setAttribute("aria-pressed", state.showAll ? "true" : "false");
    const label = state.showAll ? "Show Public Rooms" : "Show All Rooms";
    App.roomsModeToggleEl.setAttribute("aria-label", label);
    App.roomsModeToggleEl.dataset.tooltip = label;
  }
};
App.toggleSidebarRoomsMode = function () {
  const state = App.getSidebarRoomVisibilityState();
  if (!state.canToggle) return;
  App.sidebarRoomsMode = state.showAll ? "public" : "all";
  App.roomsListLastSig = "";
  App.renderRoomsList();
};
App.isRoomsListChromeTarget = function (target) {
  return !!(target && App.roomsBlockEl?.contains?.(target) && !target.closest?.(".room-row, button, a, input, textarea, select, [contenteditable='true']"));
};
App.stopRoomMetaListeners = function () {
  for (const {
    ref,
    cb
  } of App.roomMetaListeners.values()) {
    try {
      ref.off("value", cb);
    } catch {}
  }
  App.roomMetaListeners.clear();
};
App.ensureRoomMetaListener = function (roomId) {
  if (App.roomMetaListeners.has(roomId)) return;
  const ref = App.fieldGroupRef(`rooms/${roomId}`, ["name", "nameLower", "createdBy", "createdAt", "membersEditIcon", "membersEditName", "private", "password", "passwordHash", "photoDataURL", "photoTransform", "lastMessageAt", "lastMessagePreview", "lastMessageKey", "messageCount", "messagesClearedAt", "retainedMessageCount"]);
  const owner = String(App.currentUser?.code || ""), generation = App.accountSessionGeneration;
  const listener = { ref, cb: null, revision: 0 };
  const sameSession = () => String(App.currentUser?.code || "") === owner && App.accountSessionGeneration === generation;
  const cb = async snap => {
    if (!sameSession() || App.roomMetaListeners.get(roomId) !== listener) return;
    const revision = ++listener.revision;
    const value = snap.val();
    const meta = value?.name || value?.createdBy ? value : null;
    const prevMeta = App.roomsMetaCache.get(roomId) || null;
    const displayName = App.roomDisplayName(roomId, meta || prevMeta);

    // Room deleted: force everyone out and reset UI.
    if (!meta) {
      App.roomsMetaCache.delete(roomId);

      // Prevent “ghost rooms” (don’t wait for the membership listener to eventually catch up).
      App.membershipMap.delete(roomId);
      App.scheduleRoomsListCacheSave();
      App.renderRoomsList();

      // Best-effort: remove membership in DB too (cleans up other devices).
      try {
        if (owner) await App.db.ref(`memberships/${owner}/${roomId}`).remove();
      } catch {}

      // Awaiting cleanup must never remove a replacement session's listener
      // or navigate that account away from its own current room.
      const rec = App.roomMetaListeners.get(roomId);
      if (!sameSession() || listener.revision !== revision || (rec && rec !== listener)) return;
      // Stop listening to meta for a room that no longer exists.
      if (rec) {
        try {
          rec.ref.off("value", rec.cb);
        } catch {}
      }
      App.roomMetaListeners.delete(roomId);
      if (App.currentRoomId === roomId) {
        App.clearReplyState({
          quiet: true
        });
        App.clearPendingFiles({
          quiet: true
        });
        App.$("msg-input").value = "";
        App.showLoggedInHome();
        App.showToast({
          title: "Room Deleted",
          body: `${displayName} was deleted.`,
          duration: 2400
        });
      } else {
        // If we’re on Home overview, refresh it live (but never interrupt Schedules)
        const place = App.getStoredPlace() || "home";
        if (!App.currentRoomId && App.views.chat.dataset.active === "true" && place === "home") {
          App.clearMessagesToHome();
        }
      }
      return;
    }
    App.roomsMetaCache.set(roomId, meta);
    if (prevMeta?.createdBy !== meta.createdBy || prevMeta?.membersEditName !== meta.membersEditName || prevMeta?.membersEditIcon !== meta.membersEditIcon) {
      App.syncRoomMenuEditPermissions?.(roomId, meta);
    }
    if (prevMeta?.photoDataURL !== meta.photoDataURL || JSON.stringify(prevMeta?.photoTransform) !== JSON.stringify(meta.photoTransform)) {
      App.refreshRenderedRoomIcon(roomId);
    }
    const changedOutsideMedia = !prevMeta || [...new Set([...Object.keys(prevMeta), ...Object.keys(meta)])]
      .some(key => key !== "photoDataURL" && key !== "photoTransform" && JSON.stringify(prevMeta[key]) !== JSON.stringify(meta[key]));
    if (!changedOutsideMedia) {
      App.scheduleRoomsListCacheSave();
      App.updateRoomListItem(roomId);
      return;
    }
    if ((Number(meta.messagesClearedAt) || 0) !== (Number(prevMeta?.messagesClearedAt) || 0)) {
      if (prevMeta) App.cancelRoomMessageWork?.(roomId);
      App.invalidateRecentRoomMessages?.(roomId);
      // A clear can retain pins, so the message query need not become empty.
      // Retire cached/in-flight history on the metadata epoch as well.
      App.invalidateMessageHistory?.(roomId);
      App.mergePendingRoomRead?.(roomId, App.membershipMap.get(roomId));
      App.syncUnreadRoomSubscriptions?.();
      App.scheduleRoomEmptyStateSync?.();
      App.syncUnreadTaskbarBadge?.();
    }
    if (prevMeta?.name !== meta.name) {
      App.refreshRoomNameUI?.(roomId);
    }
    App.scheduleRoomsListCacheSave();
    if (!App.roomsListEl || !prevMeta || App.isPrivateRoomMeta(prevMeta) !== App.isPrivateRoomMeta(meta)) App.renderRoomsList();
    else App.updateRoomListItem(roomId);
    if (App.currentRoomId === roomId) App.scheduleLastSeenBump(roomId);
    // If we’re on Home overview, refresh it live (but never interrupt Schedules)
    const place = App.getStoredPlace() || "home";
    if (!App.currentRoomId && App.views.chat.dataset.active === "true" && place === "home") {
      App.clearMessagesToHome();
    }
  };
  listener.cb = cb;
  App.roomMetaListeners.set(roomId, listener);
  ref.on("value", cb);
};
App.applySidebarRoomAvatar = function (row, meta) {
  const avatarEl = row?._avatarEl || row?.querySelector(".room-avatar-image");
  if (!avatarEl) return;
  App.applyRoomIcon(avatarEl, row.dataset.roomRow, meta);
};
App.refreshRoomIconSurfaces = function (roomId) {
  const id = App.sanitizeRoomCode(roomId);
  if (!id) return;
  App.scheduleRoomsListCacheSave();
  App.updateRoomListItem(id);
  App.refreshRenderedRoomIcon(id);
};
App.getSidebarRoomPreview = function (meta) {
  return String(meta?.lastMessagePreview || "No recent messages");
};
App.renderSidebarRoomPreview = function (target, meta) {
  if (!target) return;
  const raw = App.getSidebarRoomPreview(meta).trim() || "No recent messages";
  const separator = raw.indexOf(": ");
  target.replaceChildren();
  delete target.dataset.tooltip;
  if (separator > 0 && separator < 36) {
    const author = document.createElement("span");
    author.className = "room-preview-author";
    author.textContent = raw.slice(0, separator);
    const message = document.createElement("span");
    message.className = "room-preview-text";
    message.innerHTML = App.formatMessagePreview(raw.slice(separator + 2) || "Message");
    target.append(author, document.createTextNode(": "), message);
    return;
  }
  const message = document.createElement("span");
  message.className = "room-preview-text";
  message.innerHTML = App.formatMessagePreview(raw);
  target.appendChild(message);
};
App.syncSidebarRoomActiveStates = function () {
  const activeRoomId = App.sanitizeRoomCode(App.currentRoomId);
  const shouldShowActive = !!activeRoomId && App.views.chat.dataset.active === "true";
  const list = App.roomsListEl;
  if (!list) return;
  const target = shouldShowActive ? App.roomRowCache?.get(activeRoomId) : null;
  for (const row of list.querySelectorAll('.room-row.active, .room-row[aria-current="page"]')) {
    if (row === target) continue;
    row.classList.remove("active");
    row.removeAttribute("aria-current");
  }
  if (target && list.contains(target)) {
    target.classList.add("active");
    if (target.getAttribute("aria-current") !== "page") target.setAttribute("aria-current", "page");
  }
};
App.updateRoomListItem = function (roomId, entry = null) {
  if (!entry) App.syncUnreadTaskbarBadge?.();
  const row = App.roomRowCache.get(roomId) || document.querySelector(`[data-room-row="${CSS.escape(roomId)}"]`);
  if (!row) return;
  const meta = App.getRoomDisplayMeta?.(roomId) || App.roomsMetaCache.get(roomId) || null;
  const titleEl = row._titleEl || row.querySelector(".room-name");
  const previewEl = row._previewEl || row.querySelector(".room-preview");
  const unreadLabelEl = row._unreadLabelEl || row.querySelector(".room-new-messages");
  const markersEl = row._markersEl || row.querySelector(".room-markers");
  const displayName = App.roomDisplayName(roomId, meta);
  if (titleEl && titleEl.textContent !== displayName) titleEl.textContent = displayName;
  row.setAttribute("aria-label", `Open Room ${displayName}`);
  const avatarImg = row._avatarEl || row.querySelector(".room-avatar-image");
  if (avatarImg) avatarImg.alt = `Room ${displayName} icon`;
  const preview = App.getSidebarRoomPreview(meta);
  if (row._preview !== preview) { App.renderSidebarRoomPreview(previewEl, meta); row._preview = preview; }
  if (unreadLabelEl) {
    const missedCount = entry?.missedCount ?? App.getRoomMissedCount(roomId);
    const missedText = App.formatNewMessagesLabel(missedCount);
    unreadLabelEl.hidden = !missedCount;
    unreadLabelEl.textContent = missedText;
    unreadLabelEl.dataset.count = missedCount > 99 ? "99+" : String(missedCount);
    unreadLabelEl.setAttribute("aria-label", missedText);
    row.setAttribute("aria-label", `Open Room ${displayName}${missedCount ? `. ${missedText}` : ""}`);
  }
  const privateRoom = App.isPrivateRoomMeta(meta);
  if (markersEl && row._private !== privateRoom) { markersEl.innerHTML = App.privateRoomMarkHTML(meta); row._private = privateRoom; }
  App.applySidebarRoomAvatar(row, meta);
  const isActive = App.sanitizeRoomCode(App.currentRoomId) === roomId && App.views.chat.dataset.active === "true";
  row.classList.toggle("active", isActive);
  if (isActive) row.setAttribute("aria-current", "page"); else row.removeAttribute("aria-current");
};
App.renderRoomsList = function () {
  App.syncUnreadTaskbarBadge?.();
  if (!App.roomsListEl) return;
  const allRooms = App.getSortedRoomEntries();
  for (const room of allRooms) {
    App.ensureRoomMetaListener(room.roomId);
  }
  const state = App.getSidebarRoomVisibilityState(allRooms);
  const rooms = state.visibleRooms;
  const allIds = allRooms.map(item => item.roomId);
  const ids = rooms.map(item => item.roomId);
  const keep = new Set(allIds);
  for (const rid of Array.from(App.roomMetaListeners.keys())) {
    if (keep.has(rid)) continue;
    const rec = App.roomMetaListeners.get(rid);
    if (rec) {
      try {
        rec.ref.off("value", rec.cb);
      } catch {}
    }
    App.roomMetaListeners.delete(rid);
    App.roomsMetaCache.delete(rid);
  }
  App.setRoomsCount(allIds.length);
  App.syncRoomsListToggleUI(state);
  const sig = [state.showAll ? "all" : "public", state.canToggle ? 1 : 0, ...rooms.map(item => {
    const meta = App.roomsMetaCache.get(item.roomId) || null;
    return `${item.roomId}:${item.displayName}:${App.isPrivateRoomMeta(meta) ? 1 : 0}:${item.missedCount}:${item.lastAt}`;
  })].join("|");
  if (sig === App.roomsListLastSig) {
    for (const room of rooms) {
      App.ensureRoomMetaListener(room.roomId);
      App.updateRoomListItem(room.roomId, room);
    }
    return;
  }
  App.roomsListLastSig = sig;
  const keepRows = new Set(ids);
  for (const rid of Array.from(App.roomRowCache.keys())) {
    if (keepRows.has(rid)) continue;
    const row = App.roomRowCache.get(rid);
    if (row) row.remove();
    App.roomRowCache.delete(rid);
  }
  let cursor = App.roomsListEl.firstElementChild;
  for (const room of rooms) {
    const roomId = room.roomId;
    App.ensureRoomMetaListener(roomId);
    const meta = App.getRoomDisplayMeta?.(roomId) || App.roomsMetaCache.get(roomId) || null;
    let row = App.roomRowCache.get(roomId);
    if (!row) {
      row = document.createElement("div");
      row.className = "room-row";
      row.setAttribute("data-room-row", roomId);
      const prepareRoster = () => App.prefetchRoomRoster?.(roomId);
      row.addEventListener("pointerenter", prepareRoster);
      row.addEventListener("pointerdown", prepareRoster);
      row.addEventListener("focus", prepareRoster);
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      row.setAttribute("aria-label", `Open Room ${App.roomDisplayName(roomId, meta)}`);
      const left = document.createElement("div");
      left.className = "room-left";
      const avatar = document.createElement("div");
      avatar.className = "room-avatar";
      const avatarImg = document.createElement("img");
      avatarImg.className = "room-avatar-image";
      avatarImg.alt = `Room ${App.roomDisplayName(roomId, meta)} icon`;
      avatarImg.draggable = false;
      avatar.appendChild(avatarImg);
      const content = document.createElement("div");
      content.className = "room-content";
      const nameRow = document.createElement("div");
      nameRow.className = "room-name-row";
      const title = document.createElement("div");
      title.className = "room-name";
      title.textContent = App.roomDisplayName(roomId, meta);
      const unreadLabel = document.createElement("span");
      unreadLabel.className = "room-new-messages";
      unreadLabel.hidden = true;
      const markers = document.createElement("div");
      markers.className = "room-markers";
      const metaRow = document.createElement("div");
      metaRow.className = "room-meta";
      const preview = document.createElement("div");
      preview.className = "room-preview";
      row._avatarEl = avatarImg;
      row._titleEl = title;
      row._previewEl = preview;
      row._unreadLabelEl = unreadLabel;
      row._markersEl = markers;
      nameRow.appendChild(title);
      nameRow.appendChild(unreadLabel);
      nameRow.appendChild(markers);
      metaRow.appendChild(preview);
      content.appendChild(nameRow);
      content.appendChild(metaRow);
      left.appendChild(avatar);
      left.appendChild(content);
      const openThisRoom = () => App.openRoom(roomId);
      row.addEventListener("contextmenu", e => {
        e.preventDefault();
        e.stopPropagation();
        App.openRoomButtonContextMenu(e, roomId, row);
      });
      row.addEventListener("click", () => {
        openThisRoom();
      });
      row.addEventListener("keydown", e => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        openThisRoom();
      });
      row.appendChild(left);
      App.roomRowCache.set(roomId, row);
    }
    App.updateRoomListItem(roomId, room);
    if (row !== cursor) {
      App.roomsListEl.insertBefore(row, cursor);
    } else {
      cursor = cursor.nextElementSibling;
    }
  }
};

App.register("rooms/list", function initializeFeature() {
const list = App.roomsListEl || App.$("rooms-list");
if (list) App.bindOrderedRows(list, {
  scroller: list.closest("#side-scroll") || list,
  rowSelector: ".room-row", touchHandle: ".room-avatar", classPrefix: "room",
  enabled: row => !!App.currentUser && App.membershipMap.has(row.dataset.roomRow),
  move: (row, target, after) => void App.moveRoom(row.dataset.roomRow, target.dataset.roomRow, after)
});
App.roomsBlockEl = App.$("rooms-list-card") || document.querySelector(".rooms-block.side-section");
App.roomsTitleEl = App.$("rooms-title");
App.roomsSubtitleEl = App.$("rooms-subtitle");
App.roomsModeToggleEl = App.$("rooms-mode-toggle");
App.sidebarRoomsMode = "public";
App.sidebarRoomsHadPublic = false;
App.roomsModeToggleEl?.addEventListener("click", event => {
  event.preventDefault();
  event.stopPropagation();
  App.toggleSidebarRoomsMode();
});
// Let wheel events use the browser's normal scroll chain. The list and the
// rest of the navigation then share the sidebar's native momentum and easing.
App.roomsListLastSig = "";
});
})(globalThis.ChatApp);
