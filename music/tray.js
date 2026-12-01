/* Only window.chatTray crosses the native boundary. The player, artwork
 * actions, menu motion, hover and Jam tooltip come from the shared app. */
(function (App, bridge) {
  'use strict';
  let state={}, music=null, received=0, controlsKey='';
  function command(command,value) {
    if (!music) return;
    return bridge.command({action:'music',command,value,trackId:music.trackId});
  }
  App.musicJamId=()=>music?.jamState && music.jamState!=='none' ? 'active' : '';
  App.musicJamIsGuest=()=>!!music?.guest;
  App.musicJamBusy=()=>!!music?.jamDisabled;
  App.musicSessionConnected=()=>!!music && !music.jamDisabled;
  App.musicJamPeople=()=>(music?.jamPeople || []).map(person=>({displayName:person.displayName,photoDataURL:person.avatar}));
  App.musicLibraryOwner=()=>music?.standalone ? 'library' : '';
  App.musicCopyItem=()=>command('copy-audio');
  App.musicIconAction=action=>command(action);
  App.musicControl=(action,value)=>{
    if (action==='toggle-mute') return command('volume',music?.volume ? 0 : music?.restoreVolume || 100);
    return command(action,typeof value==='number' || typeof value==='boolean' ? value : undefined);
  };
  function paintControls(controls,icons) {
    const key=JSON.stringify(controls);
    if (key===controlsKey) return;
    controlsKey=key;
    const focused=document.activeElement?.dataset.action;
    const nav=App.$('controls');
    nav.replaceChildren(...controls.map(item=>{
      const button=document.createElement('button'); button.type='button'; button.dataset.action=item.action;
      button.disabled=item.disabled; button.classList.toggle('danger',item.action==='leave');
      if (item.icon==='return') button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18 18 6M6 6h12v12"/></svg>';
      else if (icons[item.icon]) {
        const image=document.createElement('img'); image.src=icons[item.icon]; image.alt=''; button.append(image);
      }
      button.append(document.createTextNode(item.label)); return button;
    }));
    if (focused) Array.from(nav.children).find(button=>button.dataset.action===focused)?.focus();
  }
  function closeMenu(immediate=false) {
    const menu=App.$('music-context-menu');
    if (menu && !menu.hidden) App.closeContextMenu(menu,{immediate});
  }
  bridge.onState(frame=>{
    const prior=music, next=frame.music;
    state=frame;
    if (prior?.trackId!==next?.trackId) closeMenu(true);
    if (next) {
      music={...next, photoDataURL:next.photoDataURL ?? prior?.photoDataURL ?? '',
        photoTransform:next.photoTransform ?? prior?.photoTransform, jamPeople:next.jamPeople ?? prior?.jamPeople ?? []};
    } else music=null;
    received=performance.now();
    Object.assign(App.musicState,music || {playing:false,loading:false,trackId:'',duration:0,position:0});
    App.musicState.track=music && {...music,photoTransform:{...music.photoTransform,unit:'rel'}};
    App.musicState.playlistId=music ? 'current' : '';
    App.renderMusicPlayer();
    if (prior?.jamPeople!==music?.jamPeople) App.musicRefreshJamTooltip();
    App.$('room').textContent=frame.roomName; App.$('status').textContent=frame.status;
    App.$('status').hidden=!frame.status; paintControls(frame.controls || [],frame.extraIcons || {});
  });
  document.addEventListener('click',e=>{
    const action=e.target.closest('[data-action]')?.dataset.action;
    if (action) void bridge.command({action,roomId:state.roomId,sessionId:state.sessionId});
  });
  document.addEventListener('pointerdown',e=>{if (!e.target.closest('#music-context-menu')) closeMenu();});
  document.addEventListener('keydown',e=>{
    const menu=App.$('music-context-menu');
    if (e.key==='Escape') {
      if (menu && !menu.hidden) { closeMenu(); document.querySelector('.music-art')?.focus(); }
      else void bridge.command({action:'close'});
    } else if (menu && !menu.hidden && ['ArrowUp','ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const buttons=[...menu.querySelectorAll('button')], index=buttons.indexOf(document.activeElement);
      buttons[(index+(e.key==='ArrowDown'?1:buttons.length-1))%buttons.length]?.focus();
    }
  });
  window.addEventListener('blur',()=>closeMenu(true));
  setInterval(()=>{
    if (!music?.playing || document.hidden) return;
    App.musicState.position=Math.min(music.duration,music.position+(performance.now()-received)/1000);
    App.renderMusicProgress();
  },500);
})(window.ChatApp,window.chatTray);
