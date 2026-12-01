/* A date and note ID identify one occurrence, including for weekly series. */
(function (App) {
  "use strict";
  let owner = null, tooltip = null, tooltipWatch = null, seenFrame = 0, seenTimer = 0;
  const validId = id => typeof id === "string" && !!id && id.length <= 180 && !/[.#$\[\]/\u0000-\u001f\u007f]/.test(id);
  const validDate = key => typeof key === "string" && /^\d{4}-\d{2}-\d{2}$/.test(key) &&
    App.calendarDateKey(new Date(key + "T12:00:00")) === key;
  const path = (date, id) => date + "/" + id;
  const dayRecord = (date, id) => App.calendarState?.notes?.[date]?.[id];
  const ownResponse = (date, id) => owner?.inbox?.[date]?.[id];
  const choice = (date, id) => owner?.pending.get(path(date, id))?.answer || ownResponse(date, id)?.choice;
  const isCurrent = state => state && owner === state && state.code === App.currentUser?.code;
  const needsDecision = (date, id) => !!dayRecord(date, id)?.attendance && date >= App.calendarDateKey() && !choice(date, id);
  App.calendarNeedsDecision = needsDecision;
  App.validCalendarShareIdentity = (date, id) => validDate(date) && validId(id);

  function syncBadge() {
    let count = 0;
    const state = App.calendarState;
    if (owner?.ready && state?.ready) {
      for (const [date, entries] of Object.entries(state.notes || {})) {
        if (date < state.today) continue;
        for (const [id, note] of Object.entries(entries)) {
          const mine = ownResponse(date, id);
          if (note.attendance && !mine?.seen && !choice(date, id)) count++;
        }
      }
    }
    if (App.calendarUnreadCount === count) return;
    App.calendarUnreadCount = count;
    const button = App.$("btn-side-calendar");
    if (button) {
      let badge = button.querySelector(".calendar-unread-badge");
      if (count && !badge) {
        badge = document.createElement("span");
        badge.className = "calendar-unread-badge";
        badge.setAttribute("aria-hidden", "true");
        button.append(badge);
      }
      if (count) badge.textContent = count > 99 ? "99+" : String(count);
      else badge?.remove();
      button.setAttribute("aria-label", count ? "Calendar, " + count + " unread attendance notes" : "Calendar");
    }
    App.syncUnreadTaskbarBadge?.();
  }
  function closeTooltip() {
    if (tooltipWatch) {
      tooltipWatch.ref.off("value", tooltipWatch.update);
      tooltipWatch.button.removeAttribute("aria-describedby");
      tooltipWatch = null;
    }
    if (tooltip) App.setTooltipVisible(tooltip, false);
  }
  function positionTooltip() {
    if (!tooltipWatch) return;
    if (!tooltipWatch.button.isConnected) return closeTooltip();
    const rect = tooltipWatch.button.getBoundingClientRect(), box = tooltip.getBoundingClientRect();
    tooltip.style.left = Math.max(8, Math.min(rect.left, innerWidth - box.width - 8)) + "px";
    tooltip.style.top = Math.max(8, rect.bottom + 7 + box.height <= innerHeight - 8 ? rect.bottom + 7 : rect.top - box.height - 7) + "px";
  }
  function showTooltip(button) {
    if (tooltipWatch?.button === button) return;
    closeTooltip();
    const { date, noteId } = button.parentNode.dataset;
    if (!App.validCalendarShareIdentity(date, noteId) || !owner) return;
    if (!tooltip) {
      tooltip = document.createElement("div"); tooltip.hidden = true;
      tooltip.className = "call-viewers-floating calendar-voters-floating";
      document.body.append(tooltip);
      tooltip.addEventListener("pointerleave", () => { if (!tooltipWatch?.button.matches(":hover,:focus-visible")) closeTooltip(); });
    }
    const ref = App.db.ref("calendarAttendance/" + path(date, noteId));
    let revision = 0;
    const paint = records => {
      if (tooltipWatch?.ref !== ref) return;
      const current = ++revision;
      const selected = Object.entries(records || {}).filter(([, voter]) => voter?.choice === button.dataset.choice);
      if (!selected.length) {
        button.removeAttribute("aria-describedby");
        App.setTooltipVisible(tooltip, false);
        return;
      }
      async function resolveVoter([key, voter]) {
        const code = /^uid_[\w-]+$/.test(key) ? key : "";
        return (code && App.getCachedPublicProfile?.(code)) ||
          await App.resolveCalendarPerson?.({ authorCode: code, authorUsername: voter.username }) || { ...voter, code };
      }
      void Promise.all(selected.map(resolveVoter)).then(people => {
        if (tooltipWatch?.ref !== ref || current !== revision || !button.isConnected) return;
        people.sort((a, b) => String(a.displayName || a.username).localeCompare(String(b.displayName || b.username)));
        const content = App.buildNamedPeopleTooltip(people, button.dataset.choice === "accepted" ? "Accepted" : "Declined");
        tooltip.replaceChildren(content);
        button.setAttribute("aria-describedby", content.id);
        App.setTooltipVisible(tooltip, true);
        positionTooltip();
      });
    };
    const update = snap => paint(snap.val());
    tooltipWatch = { ref, update, button };
    ref.on("value", update, () => { if (tooltipWatch?.button === button) closeTooltip(); });
  }
  function canVote(date, id) {
    return isCurrent(owner) && App.validCalendarShareIdentity(date, id) && App.calendarState?.connected &&
      date >= App.calendarDateKey() && dayRecord(date, id)?.attendance === true;
  }
  async function publicVoterKey(state) {
    if (/^uid_[\w-]+$/.test(state.code)) return state.code;
    // A legacy sign-in code is private. Allocate its public voter ID once
    // across tabs and devices, independently of changes to the profile name.
    if (!state.voterKey) {
      const generated = App.db.ref("calendarAttendance").push().key;
      state.voterKey = state.ref.child("_voter").transaction(key => validId(key) ? key : generated)
        .then(result => result.snapshot.val()).catch(error => { state.voterKey = null; throw error; });
    }
    return state.voterKey;
  }
  App.respondToCalendarNote = async function (date, id, answer) {
    const state = owner;
    if (!["accepted", "declined"].includes(answer) || !canVote(date, id) || choice(date, id) === answer) return;
    const notePath = path(date, id), inbox = state.inboxPath + "/" + notePath;
    const pending = { answer };
    state.pending.set(notePath, pending); App.renderCalendar();
    try {
      const voter = await publicVoterKey(state);
      if (!isCurrent(state) || !canVote(date, id) || state.pending.get(notePath) !== pending) return;
      await App.db.ref().update({
        ["calendarAttendance/" + notePath + "/" + voter]: { choice: answer, username: String(App.currentUser.username || "User"), displayName: String(App.currentUser.displayName || App.currentUser.username || "User") },
        [inbox + "/choice"]: answer, [inbox + "/seen"]: true
      });
    } finally {
      if (isCurrent(state) && state.pending.get(notePath) === pending) {
        state.pending.delete(notePath); App.renderCalendar();
      }
    }
  };
  App.makeAttendanceControls = function (date, id) {
    const box = document.createElement("div");
    box.className = "calendar-attendance-actions"; box.dataset.date = date; box.dataset.noteId = id;
    for (const [value, label] of [["accepted", "Accept"], ["declined", "Decline"]]) {
      const button = document.createElement("button");
      button.type = "button"; button.className = "calendar-button"; button.textContent = label;
      button.dataset.choice = value; button.dataset.uiTooltip = "off";
      button.addEventListener("click", () => {
        if (canVote(date, id)) void App.respondToCalendarNote(date, id, value).catch(error => App.showToast({ title: "Attendance", body: error.message }));
        else showTooltip(button);
      });
      button.addEventListener("pointerenter", () => showTooltip(button));
      button.addEventListener("focus", () => showTooltip(button));
      button.addEventListener("pointerleave", e => { if (!tooltip?.contains(e.relatedTarget)) closeTooltip(); });
      button.addEventListener("blur", closeTooltip);
      box.append(button);
    }
    App.syncAttendanceControls(box);
    return box;
  };
  App.syncAttendanceControls = function (box) {
    const { date, noteId } = box.dataset;
    for (const button of box.children) {
      button.setAttribute("aria-pressed", String(choice(date, noteId) === button.dataset.choice));
      // Past responses remain focusable so keyboard and touch can inspect voters.
      button.setAttribute("aria-disabled", String(!canVote(date, noteId)));
    }
  };
  function flushVisible() {
    const state = owner, place = App.getStoredPlace();
    if (!isCurrent(state) || !state.ready || !App.calendarState?.connected ||
        !place?.startsWith("calendar:") || document.hidden || !document.hasFocus() ||
        App.desktopPresenceFocused === false || App.isAppIdleNow?.() ||
        App.$("__shift_z_blackout__")?.classList.contains("on") ||
        document.querySelector('#modal:not([hidden]),#media-modal:not([hidden])') ||
        (document.body.dataset.mobileUi === "1" && (document.body.dataset.mobileNav === "1" || App.membersListVisible))) {
      state?.visible.clear(); return;
    }
    const date = place.slice(9);
    if (state.visibleDate !== date) { state.visible.clear(); state.visibleDate = date; }
    if (date < App.calendarDateKey()) return;
    const now = performance.now(), visible = new Set(), writes = {};
    for (const card of document.querySelectorAll(".calendar-day-page .calendar-note-item")) {
      const id = card.dataset.id;
      if (!needsDecision(date, id) || ownResponse(date, id)?.seen || state.writing.has(id)) continue;
      const element = card.querySelector(".calendar-note-bubble");
      if (!element || !App.getVisibleReceiptRect?.(element) || !App.isReadableContentVisible?.(card, [element])) continue;
      visible.add(id);
      const since = state.visible.get(id) ?? now;
      state.visible.set(id, since);
      if (now - since >= 450) { writes[path(date, id) + "/seen"] = true; state.writing.add(id); }
    }
    for (const id of state.visible.keys()) if (!visible.has(id)) state.visible.delete(id);
    if (Object.keys(writes).length) {
      void state.ref.update(writes).catch(() => {}).finally(() => {
        for (const key of Object.keys(writes)) state.writing.delete(key.split("/")[1]);
      });
    }
    if ([...visible].some(id => !state.writing.has(id))) seenTimer = setTimeout(App.queueAttendanceVisibility, 470);
  }
  App.queueAttendanceVisibility = function () {
    if (!owner || !App.calendarUnreadCount || !App.getStoredPlace()?.startsWith("calendar:")) return;
    if (seenFrame) return;
    seenFrame = requestAnimationFrame(() => { seenFrame = 0; clearTimeout(seenTimer); flushVisible(); });
  };
  App.refreshCalendarAttendance = function () {
    syncBadge();
    App.refreshSharedCalendarCards?.();
    if (tooltipWatch) {
      const group = tooltipWatch.button.parentElement;
      if (!group?.isConnected || !dayRecord(group.dataset.date, group.dataset.noteId)?.attendance) closeTooltip();
    }
    App.queueAttendanceVisibility();
  };
  App.stopCalendarAttendance = function () {
    if (owner) owner.ref.off("value", owner.update);
    owner = null; closeTooltip(); cancelAnimationFrame(seenFrame); clearTimeout(seenTimer); seenFrame = 0;
    syncBadge();
  };
  App.startCalendarAttendance = function (code) {
    App.stopCalendarAttendance();
    const inboxPath = "calendarAttendanceInbox/" + code;
    const state = owner = { code, inboxPath, ref: App.db.ref(inboxPath), ready: false, inbox: {}, visible: new Map(), writing: new Set(), pending: new Map() };
    state.update = snap => {
      if (!isCurrent(state)) return;
      state.inbox = snap.val() || {}; state.ready = true; App.renderCalendar();
    };
    state.ref.on("value", state.update, () => { if (isCurrent(state)) { state.ready = false; syncBadge(); } });
  };
  App.register("calendar/attendance", function () {
    window.addEventListener("focus", App.queueAttendanceVisibility);
    document.addEventListener("visibilitychange", App.queueAttendanceVisibility);
    window.addEventListener("scroll", () => { positionTooltip(); App.queueAttendanceVisibility(); }, { capture: true, passive: true });
    window.addEventListener("resize", () => { positionTooltip(); App.queueAttendanceVisibility(); }, { passive: true });
    document.addEventListener("keydown", e => { if (e.key === "Escape") closeTooltip(); });
  });
})(globalThis.ChatApp);
