export default defineBackground(() => {
  // Click extension toolbar icon -> open Side Panel
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error('Failed to set sidePanel behavior:', err));

  // Forward keyboard shortcut (Alt+Shift+S) to Side Panel
  chrome.commands.onCommand.addListener((command) => {
    if (command === 'capture-frame') {
      chrome.runtime.sendMessage({ type: 'SHORTCUT_CAPTURE' }).catch(() => {
        // Side panel may be closed
      });
    }
  });
});
