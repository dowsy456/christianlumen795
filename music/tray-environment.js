/* Shared display modules can register without booting chat or opening Firebase. */
window.ChatApp = {
  $:id=>document.getElementById(id),
  namedPeopleTooltipSeq:0,
  register(id,initialize) {
    if (['ui/tooltips','music/artwork','music/jams'].includes(id)) initialize();
  }
};
