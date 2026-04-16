// ============================================================
// Network Grabber — Background Service Worker
// Tracks all network requests, categorizes by MIME/resource type,
// and exposes a message API for popup & devtools panels.
// ============================================================

/** @type {Map<number, Map<string, Object>>} tabId → (requestId → requestData) */
const tabRequests = new Map();

/** Running counter for unique IDs */
let idCounter = 0;

/** Whether capturing is enabled */
let captureEnabled = true;

// ----- Category helpers -----

const CATEGORY_MAP = {
  image:  { label: 'Images',      icon: '🖼️', color: '#a78bfa' },
  script: { label: 'Scripts',     icon: '📜', color: '#fbbf24' },
  style:  { label: 'Stylesheets', icon: '🎨', color: '#34d399' },
  font:   { label: 'Fonts',       icon: '🔤', color: '#f472b6' },
  media:  { label: 'Media',       icon: '🎬', color: '#60a5fa' },
  xhr:    { label: 'XHR / API',   icon: '📡', color: '#fb923c' },
  doc:    { label: 'Documents',   icon: '📄', color: '#94a3b8' },
  other:  { label: 'Other',       icon: '📦', color: '#6b7280' },
};

/**
 * Map a Chrome resourceType + MIME to our categories.
 */
function categorize(resourceType, mimeType) {
  const mime = (mimeType || '').toLowerCase();
  const rType = (resourceType || '').toLowerCase();

  // By resource type first (most reliable)
  if (rType === 'image' || mime.startsWith('image/')) return 'image';
  if (rType === 'script' || mime.includes('javascript')) return 'script';
  if (rType === 'stylesheet' || mime === 'text/css') return 'style';
  if (rType === 'font' || mime.startsWith('font/') || mime.includes('font')) return 'font';
  if (rType === 'media' || mime.startsWith('video/') || mime.startsWith('audio/')) return 'media';
  if (rType === 'xmlhttprequest' || rType === 'fetch' || mime === 'application/json' ||
      mime === 'application/xml' || mime === 'text/xml') return 'xhr';
  if (rType === 'main_frame' || rType === 'sub_frame' || mime === 'text/html' ||
      mime === 'application/xhtml+xml') return 'doc';
  return 'other';
}

/**
 * Get the MIME type from response headers.
 */
function getMimeFromHeaders(headers) {
  if (!headers) return '';
  for (const h of headers) {
    if (h.name.toLowerCase() === 'content-type') {
      return h.value.split(';')[0].trim();
    }
  }
  return '';
}

/**
 * Get Content-Length from response headers.
 */
function getSizeFromHeaders(headers) {
  if (!headers) return 0;
  for (const h of headers) {
    if (h.name.toLowerCase() === 'content-length') {
      return parseInt(h.value, 10) || 0;
    }
  }
  return 0;
}

/**
 * Extract filename from URL.
 */
function getFilename(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/');
    return parts[parts.length - 1] || u.hostname;
  } catch {
    return url.substring(0, 60);
  }
}

// ----- webRequest listener -----

chrome.webRequest.onCompleted.addListener(
  (details) => {
    if (!captureEnabled) return;
    if (details.tabId < 0) return; // Skip non-tab requests (service worker, etc.)

    const mimeType = getMimeFromHeaders(details.responseHeaders);
    const category = categorize(details.type, mimeType);
    const size = getSizeFromHeaders(details.responseHeaders);

    const entry = {
      id: `req_${++idCounter}`,
      tabId: details.tabId,
      requestId: details.requestId,
      url: details.url,
      method: details.method || 'GET',
      type: details.type,
      category,
      mimeType,
      status: details.statusCode,
      size,
      timestamp: details.timeStamp || Date.now(),
      initiator: details.initiator || '',
      filename: getFilename(details.url),
      responseBody: null,
      encoding: null,
    };

    if (!tabRequests.has(details.tabId)) {
      tabRequests.set(details.tabId, new Map());
    }
    tabRequests.get(details.tabId).set(entry.id, entry);

    // Notify any open popup / panel
    chrome.runtime.sendMessage({
      type: 'NEW_REQUEST',
      data: entry,
    }).catch(() => { /* no listener — that's fine */ });
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);

// Cleanup on tab close
chrome.tabs.onRemoved.addListener((tabId) => {
  tabRequests.delete(tabId);
});

// ----- Message API -----

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {
    case 'GET_REQUESTS': {
      const tabId = msg.tabId;
      const map = tabRequests.get(tabId);
      const entries = map ? Array.from(map.values()) : [];
      sendResponse({ entries, categories: CATEGORY_MAP });
      break;
    }

    case 'GET_ALL_REQUESTS': {
      const all = [];
      for (const map of tabRequests.values()) {
        for (const entry of map.values()) {
          all.push(entry);
        }
      }
      sendResponse({ entries: all, categories: CATEGORY_MAP });
      break;
    }

    case 'CLEAR_REQUESTS': {
      if (msg.tabId) {
        tabRequests.delete(msg.tabId);
      } else {
        tabRequests.clear();
      }
      sendResponse({ ok: true });
      break;
    }

    case 'SET_CAPTURE': {
      captureEnabled = !!msg.enabled;
      sendResponse({ captureEnabled });
      break;
    }

    case 'GET_STATUS': {
      sendResponse({ captureEnabled });
      break;
    }

    case 'STORE_BODY': {
      // DevTools panel sends response bodies here
      const { tabId, requestUrl, body, encoding } = msg;
      const map = tabRequests.get(tabId);
      if (map) {
        for (const entry of map.values()) {
          if (entry.url === requestUrl && !entry.responseBody) {
            entry.responseBody = body;
            entry.encoding = encoding;
            break;
          }
        }
      }
      sendResponse({ ok: true });
      break;
    }

    case 'DOWNLOAD_RESOURCE': {
      chrome.downloads.download({
        url: msg.url,
        filename: msg.filename || undefined,
        saveAs: msg.saveAs || false,
      }, (downloadId) => {
        sendResponse({ downloadId, error: chrome.runtime.lastError?.message });
      });
      return true; // async
    }

    default:
      sendResponse({ error: 'Unknown message type' });
  }
  return true; // keep channel open for async
});

console.log('[Network Grabber] Service worker started.');
