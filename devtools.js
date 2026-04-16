// ============================================================
// Network Grabber — DevTools Bootstrap
// Creates a panel and captures response bodies via HAR API.
// ============================================================

// Create the DevTools panel
chrome.devtools.panels.create(
  'Network Grabber',
  'icons/icon32.png',
  'panel.html',
  (panel) => {
    console.log('[Network Grabber] DevTools panel created.');
  }
);

// Capture response bodies and send to background
chrome.devtools.network.onRequestFinished.addListener((request) => {
  const url = request.request?.url;
  if (!url) return;

  request.getContent((body, encoding) => {
    if (body) {
      chrome.runtime.sendMessage({
        type: 'STORE_BODY',
        tabId: chrome.devtools.inspectedWindow.tabId,
        requestUrl: url,
        body: body,
        encoding: encoding,
      }).catch(() => {});
    }
  });
});
