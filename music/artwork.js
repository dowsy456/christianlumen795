/* Music artwork uses the original uploaded file for both icon actions. */
(function (App) {
  'use strict';
  const imageData = src => typeof src === 'string' && src.length <= 8 * 1024 * 1024 &&
    /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,/i.test(src);
  const menuIcons = {
    copy:'M8 8h10v12H8V8ZM6 16H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
    downloadImage:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
    copyImageAddress:'M10 13a4 4 0 0 0 5.7.2l2.1-2.1a4 4 0 0 0-5.7-5.7l-1.5 1.5M14 11a4 4 0 0 0-5.7-.2l-2.1 2.1a4 4 0 0 0 5.7 5.7l1.5-1.5'
  };
  App.musicIconAction = function (action, source, title) {
    if (!imageData(source)) return;
    if (action === 'copy-icon-address') return App.copyImageAddress(source);
    return App.downloadFileViaObjectURL(source, App.safeFileBaseName(title || 'Audio') + '-icon.' + App.inferImageExt(source));
  };
  function metadata(playlistId, trackId) {
    return App.musicLookupTrack?.(playlistId,trackId);
  }
  App.getChatMusicArtwork = item => item?.kind === 'playlist'
    ? App.musicData?.playlists?.get(item.playlistId)
    : metadata(item?.playlistId, item?.trackId);
  App.musicCopyItem = function (playlistId, trackId, knownRecord) {
    const item = { kind: trackId ? 'audio' : 'playlist', playlistId, ...(trackId ? {trackId} : {}) };
    const record = knownRecord || App.getChatMusicArtwork(item);
    if (record) {
      const owner=record.uploaderCode || App.musicData?.playlists?.get(playlistId)?.ownerCode || App.musicLibraryOwner?.(playlistId);
      if (trackId && owner && record.blobId) Object.assign(item,{libraryId:App.musicLibraryId(owner),audioId:record.blobId});
      App.copyChatMusicItem({...item, name:record.title || record.name, photoDataURL:record.photoDataURL || '', photoTransform:record.photoTransform || null});
    }
  };
  function identify(frame) {
    const row = frame.closest('.music-track-row');
    if (row?.musicTrack) return { playlistId:row.musicTrack.playlistId, trackId:row.musicTrack.id, record:row.musicTrack };
    const card = frame.closest('.music-playlist-card');
    if (card || frame.closest('.music-playlist-heading')) return {playlistId:card?.dataset.musicKey || App.musicView.id};
    if (frame.closest('.music-player')) return {playlistId:App.musicState.playlistId, trackId:App.musicState.trackId, record:App.musicState.track};
    const profile = frame.closest('.user-profile-music-track')?.querySelector('[data-music-play-profile]');
    if (profile) return {playlistId:profile.dataset.musicPlayProfile,trackId:profile.dataset.musicTrackId,record:metadata(profile.dataset.musicPlayProfile,profile.dataset.musicTrackId) || {title:frame.parentElement.querySelector('strong')?.textContent}};
    return null;
  }
  App.musicProfileArtwork = function (record) {
    const track = metadata(record.playlistId, record.trackId);
    const source = track ? track.photoDataURL : record.photoDataURL;
    if (!imageData(source)) return '';
    const frame = document.createElement('span'), img = document.createElement('img');
    frame.className = 'user-profile-music-art'; img.alt = ''; frame.append(img);
    App.applyCroppedImage(img, source, track?.photoTransform || record.photoTransform, 40, 132);
    return frame.outerHTML;
  };
  // A profile may open before the music catalog arrives. Large covers are
  // resolved by track identity instead of duplicating them in presence writes.
  App.refreshMusicProfileArtwork = function (element) {
    const button = element.querySelector('[data-music-play-profile]');
    if (!button) return;
    const track = metadata(button.dataset.musicPlayProfile, button.dataset.musicTrackId);
    if (!track || element.musicArtworkTrack === track) return;
    element.musicArtworkTrack = track;
    let frame = element.querySelector('.user-profile-music-art');
    if (!imageData(track.photoDataURL)) { frame?.remove(); return; }
    if (!frame) {
      frame = document.createElement('span'); frame.className = 'user-profile-music-art';
      const image = document.createElement('img'); image.alt = ''; frame.append(image);
      element.querySelector('.user-profile-music-track').prepend(frame);
    }
    App.applyCroppedImage(frame.firstElementChild, track.photoDataURL, track.photoTransform, 40, 132);
  };
  App.register('music/artwork', function () {
    document.addEventListener('contextmenu', event => {
      const frame = event.target.closest?.('.music-cover, .music-art, .user-profile-music-art, #music-icon-clip');
      if (!frame) return;
      const source = frame.querySelector('img')?.getAttribute('src');
      const item = identify(frame);
      if (!imageData(source) && !item) return;
      event.preventDefault(); event.stopPropagation();
      const title = frame.closest('.music-track-row')?.querySelector('.music-track-title')?.textContent ||
        frame.closest('.user-profile-music-track')?.querySelector('strong')?.textContent ||
        frame.closest('.music-playlist-card')?.querySelector('.music-card-name')?.textContent ||
        frame.closest('.music-playlist-heading')?.querySelector('h1')?.textContent ||
        App.$('music-playlist-name')?.value || App.$('music-track-title')?.value || App.musicState.track?.title;
      App.closeMsgMenu?.(true);
      let menu = App.$('music-context-menu');
      if (!menu) { menu = document.createElement('div'); menu.id = 'music-context-menu'; menu.className = 'msg-menu'; menu.hidden = true; document.body.append(menu); }
      menu.replaceChildren();
      const actions = [];
      if (item) actions.push(['copy','copy-item',item.trackId ? 'Copy Audio' : 'Copy Playlist']);
      if (imageData(source)) actions.push(['downloadImage','download-icon','Download'], ['copyImageAddress','copy-icon-address','Copy Address']);
      for (const [act, action, label] of actions) {
        const button = document.createElement('button');
        button.type='button'; button.className='msg-menu-btn'; button.dataset.act=act;
        button.innerHTML='<span class="msg-menu-icon"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d="'+menuIcons[act]+'" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span class="msg-menu-label"></span>';
        button.querySelector('.msg-menu-label').textContent = label;
        button.setAttribute('aria-label',label);
        button.onclick = () => {
          App.closeContextMenu(menu);
          if (action === 'copy-item') App.musicCopyItem(item.playlistId, item.trackId, item.record);
          else void App.musicIconAction(action, source, title);
        };
        menu.append(button);
      }
      App.openContextMenu(menu, { x:event.clientX, y:event.clientY, anchor:frame });
      menu.firstElementChild.focus({ preventScroll:true });
    }, true);
  });
})(globalThis.ChatApp);
