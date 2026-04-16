// ============================================================
// Network Grabber — Popup Logic
// Renders captured requests, handles filtering, search,
// download, and real-time updates.
// ============================================================

const CATEGORY_META = {
  image:  { icon: '🖼️', label: 'Images' },
  script: { icon: '📜', label: 'Scripts' },
  style:  { icon: '🎨', label: 'CSS' },
  font:   { icon: '🔤', label: 'Fonts' },
  media:  { icon: '🎬', label: 'Media' },
  xhr:    { icon: '📡', label: 'XHR' },
  doc:    { icon: '📄', label: 'Docs' },
  other:  { icon: '📦', label: 'Other' },
};

let allRequests = [];
let activeCategory = 'all';
let searchQuery = '';
let currentTabId = null;

// ----- DOM refs -----
const requestList = document.getElementById('request-list');
const emptyState = document.getElementById('empty-state');
const searchInput = document.getElementById('search-input');
const toggleCapture = document.getElementById('toggle-capture');
const statsTotal = document.getElementById('stats-total');
const statsSize = document.getElementById('stats-size');

// ----- Init -----
document.addEventListener('DOMContentLoaded', async () => {
  // Get active tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTabId = tab?.id;

  // Load capture status
  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (resp) => {
    if (resp) toggleCapture.checked = resp.captureEnabled;
  });

  // Load requests
  loadRequests();

  // Bind events
  bindEvents();
});

// ----- Load requests from background -----
function loadRequests() {
  chrome.runtime.sendMessage(
    { type: 'GET_REQUESTS', tabId: currentTabId },
    (resp) => {
      if (resp && resp.entries) {
        allRequests = resp.entries.sort((a, b) => b.timestamp - a.timestamp);
        render();
      }
    }
  );
}

// ----- Bind UI events -----
function bindEvents() {
  // Category chips
  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelector('.chip.active')?.classList.remove('active');
      chip.classList.add('active');
      activeCategory = chip.dataset.category;
      render();
    });
  });

  // Search
  searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value.toLowerCase();
    render();
  });

  // Toggle capture
  toggleCapture.addEventListener('change', (e) => {
    chrome.runtime.sendMessage({ type: 'SET_CAPTURE', enabled: e.target.checked });
  });

  // Clear
  document.getElementById('btn-clear').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'CLEAR_REQUESTS', tabId: currentTabId }, () => {
      allRequests = [];
      render();
      showToast('Cleared all requests');
    });
  });

  // Export
  document.getElementById('btn-export').addEventListener('click', exportJSON);

  // Download as ZIP
  document.getElementById('btn-download-zip').addEventListener('click', downloadAsZip);

  // Copy URLs
  document.getElementById('btn-copy-urls').addEventListener('click', copyURLs);

  // Listen for new requests
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'NEW_REQUEST' && msg.data) {
      if (msg.data.tabId === currentTabId) {
        allRequests.unshift(msg.data);
        render();
      }
    }
  });
}

// ----- Filtering -----
function getFiltered() {
  return allRequests.filter((req) => {
    if (activeCategory !== 'all' && req.category !== activeCategory) return false;
    if (searchQuery) {
      const hay = `${req.url} ${req.mimeType} ${req.filename} ${req.category}`.toLowerCase();
      if (!hay.includes(searchQuery)) return false;
    }
    return true;
  });
}

// ----- Rendering -----
function render() {
  updateCounts();
  updateStats();

  const filtered = getFiltered();

  if (filtered.length === 0) {
    emptyState.style.display = 'flex';
    // Remove all request items
    requestList.querySelectorAll('.request-item').forEach((el) => el.remove());
    return;
  }

  emptyState.style.display = 'none';

  // Build HTML
  const fragment = document.createDocumentFragment();

  filtered.forEach((req) => {
    const item = document.createElement('div');
    item.className = 'request-item';
    item.dataset.id = req.id;

    const statusClass = req.status >= 500 ? 's5xx' :
                        req.status >= 400 ? 's4xx' :
                        req.status >= 300 ? 's3xx' : 's2xx';

    const meta = CATEGORY_META[req.category] || CATEGORY_META.other;

    item.innerHTML = `
      <div class="req-icon ${req.category}">${meta.icon}</div>
      <div class="req-info">
        <div class="req-url" title="${escapeHtml(req.url)}">${escapeHtml(req.filename || req.url)}</div>
        <div class="req-meta">
          <span class="req-mime">${req.mimeType || req.type}</span>
          <span>${formatSize(req.size)}</span>
          <span>${formatTime(req.timestamp)}</span>
        </div>
      </div>
      <span class="status-badge ${statusClass}">${req.status}</span>
      <div class="req-actions">
        <button class="req-action-btn" data-action="download" title="Download">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
        </button>
        <button class="req-action-btn" data-action="copy" title="Copy URL">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>
          </svg>
        </button>
        <button class="req-action-btn" data-action="open" title="Open in new tab">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
          </svg>
        </button>
      </div>
    `;

    // Action handlers
    item.querySelector('[data-action="download"]').addEventListener('click', (e) => {
      e.stopPropagation();
      downloadRequest(req);
    });
    item.querySelector('[data-action="copy"]').addEventListener('click', (e) => {
      e.stopPropagation();
      navigator.clipboard.writeText(req.url);
      showToast('URL copied!');
    });
    item.querySelector('[data-action="open"]').addEventListener('click', (e) => {
      e.stopPropagation();
      chrome.tabs.create({ url: req.url });
    });

    fragment.appendChild(item);
  });

  // Replace existing items
  requestList.querySelectorAll('.request-item').forEach((el) => el.remove());
  requestList.appendChild(fragment);
}

// ----- Update category counts -----
function updateCounts() {
  const counts = { all: allRequests.length };
  for (const cat of Object.keys(CATEGORY_META)) {
    counts[cat] = allRequests.filter((r) => r.category === cat).length;
  }
  for (const [cat, count] of Object.entries(counts)) {
    const el = document.getElementById(`count-${cat}`);
    if (el) el.textContent = count;
  }
}

// ----- Update stats bar -----
function updateStats() {
  const filtered = getFiltered();
  statsTotal.textContent = `${filtered.length} request${filtered.length !== 1 ? 's' : ''}`;
  const totalSize = filtered.reduce((sum, r) => sum + (r.size || 0), 0);
  statsSize.textContent = formatSize(totalSize);
}

// ----- Download a single request -----
function downloadRequest(req) {
  chrome.runtime.sendMessage({
    type: 'DOWNLOAD_RESOURCE',
    url: req.url,
    filename: req.filename || undefined,
  }, (resp) => {
    if (resp?.error) {
      showToast(`Download failed: ${resp.error}`);
    } else {
      showToast('Download started');
    }
  });
}

// ----- Download all filtered as ZIP -----
async function downloadAsZip() {
  const filtered = getFiltered();
  if (filtered.length === 0) {
    showToast('No requests to download');
    return;
  }

  const zipBtn = document.getElementById('btn-download-zip');
  const originalText = zipBtn.textContent;
  zipBtn.disabled = true;
  zipBtn.textContent = '⏳ Fetching…';

  try {
    const zip = new JSZip();
    const usedNames = new Set();
    let fetched = 0;
    let failed = 0;

    // Group files into category folders
    const promises = filtered.map(async (req) => {
      try {
        const response = await fetch(req.url);
        if (!response.ok) { failed++; return; }
        const blob = await response.blob();

        // Build unique filename inside category folder
        let name = req.filename || 'file';
        const folder = req.category || 'other';
        let fullPath = `${folder}/${name}`;

        // Deduplicate names
        let counter = 1;
        while (usedNames.has(fullPath)) {
          const dot = name.lastIndexOf('.');
          const base = dot > 0 ? name.substring(0, dot) : name;
          const ext = dot > 0 ? name.substring(dot) : '';
          fullPath = `${folder}/${base}_${counter}${ext}`;
          counter++;
        }
        usedNames.add(fullPath);

        zip.file(fullPath, blob);
        fetched++;
        zipBtn.textContent = `⏳ ${fetched}/${filtered.length}…`;
      } catch {
        failed++;
      }
    });

    await Promise.all(promises);

    if (fetched === 0) {
      showToast('Could not fetch any files');
      return;
    }

    zipBtn.textContent = '📦 Zipping…';

    const content = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(content);
    const timestamp = new Date().toISOString().slice(0, 10);

    chrome.downloads.download({
      url,
      filename: `network-grabber-${timestamp}.zip`,
      saveAs: true,
    });

    showToast(`ZIP created: ${fetched} files${failed ? `, ${failed} failed` : ''}`);
  } catch (err) {
    showToast(`ZIP failed: ${err.message}`);
  } finally {
    zipBtn.disabled = false;
    zipBtn.innerHTML = `
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
        <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
      </svg>
      Download as ZIP
    `;
  }
}

// ----- Copy all filtered URLs -----
function copyURLs() {
  const filtered = getFiltered();
  if (filtered.length === 0) {
    showToast('No URLs to copy');
    return;
  }
  const urls = filtered.map((r) => r.url).join('\n');
  navigator.clipboard.writeText(urls);
  showToast(`${filtered.length} URL${filtered.length > 1 ? 's' : ''} copied!`);
}

// ----- Export as JSON -----
function exportJSON() {
  const filtered = getFiltered();
  const data = JSON.stringify(filtered, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  chrome.downloads.download({
    url,
    filename: `network-grabber-export-${Date.now()}.json`,
    saveAs: true,
  });
  showToast('Exporting…');
}

// ----- Toast notification -----
function showToast(message) {
  let toast = document.querySelector('.toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2200);
}

// ----- Helpers -----
function formatSize(bytes) {
  if (!bytes || bytes === 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
