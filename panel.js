// ============================================================
// Network Grabber — DevTools Panel Logic
// Full inspection UI with split-pane, response body preview,
// JSON viewer, and advanced filtering.
// ============================================================

const CATEGORY_ICONS = {
  image: '🖼️', script: '📜', style: '🎨', font: '🔤',
  media: '🎬', xhr: '📡', doc: '📄', other: '📦',
};

let panelRequests = [];
let panelCategory = 'all';
let panelSearch = '';
let selectedReqId = null;

// ----- DOM refs -----
const tableBody = document.getElementById('table-body');
const panelEmpty = document.getElementById('panel-empty');
const panelCount = document.getElementById('panel-count');
const panelSearchInput = document.getElementById('panel-search');
const detailEmpty = document.getElementById('detail-empty');
const detailContent = document.getElementById('detail-content');

// ----- Init -----
loadPanelRequests();
bindPanelEvents();

// Poll for updates every 1.5s
setInterval(loadPanelRequests, 1500);

function loadPanelRequests() {
  const tabId = chrome.devtools.inspectedWindow.tabId;
  chrome.runtime.sendMessage({ type: 'GET_REQUESTS', tabId }, (resp) => {
    if (resp && resp.entries) {
      const oldLen = panelRequests.length;
      panelRequests = resp.entries.sort((a, b) => b.timestamp - a.timestamp);
      if (panelRequests.length !== oldLen) {
        renderTable();
      }
      panelCount.textContent = panelRequests.length;
    }
  });
}

function bindPanelEvents() {
  // Filter buttons
  document.querySelectorAll('.filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelector('.filter-btn.active')?.classList.remove('active');
      btn.classList.add('active');
      panelCategory = btn.dataset.cat;
      renderTable();
    });
  });

  // Search
  panelSearchInput.addEventListener('input', (e) => {
    panelSearch = e.target.value.toLowerCase();
    renderTable();
  });

  // Clear
  document.getElementById('panel-clear').addEventListener('click', () => {
    const tabId = chrome.devtools.inspectedWindow.tabId;
    chrome.runtime.sendMessage({ type: 'CLEAR_REQUESTS', tabId }, () => {
      panelRequests = [];
      selectedReqId = null;
      renderTable();
      hideDetail();
      showPanelToast('Cleared');
    });
  });

  // Export
  document.getElementById('panel-export').addEventListener('click', () => {
    const filtered = getFilteredPanel();
    const data = JSON.stringify(filtered, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `network-grabber-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showPanelToast('Exported');
  });

  // Download as ZIP
  document.getElementById('panel-zip').addEventListener('click', downloadPanelAsZip);

  // Resize handle
  const handle = document.getElementById('resize-handle');
  const detailPane = document.getElementById('detail-pane');
  let dragging = false;

  handle.addEventListener('mousedown', (e) => {
    dragging = true;
    handle.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const containerRight = document.getElementById('main-content').getBoundingClientRect().right;
    const newWidth = Math.max(250, Math.min(600, containerRight - e.clientX));
    detailPane.style.width = newWidth + 'px';
  });

  document.addEventListener('mouseup', () => {
    if (dragging) {
      dragging = false;
      handle.classList.remove('dragging');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    }
  });

  // Detail actions
  document.getElementById('detail-download').addEventListener('click', () => {
    const req = panelRequests.find((r) => r.id === selectedReqId);
    if (req) downloadReq(req);
  });
  document.getElementById('detail-copy-url').addEventListener('click', () => {
    const req = panelRequests.find((r) => r.id === selectedReqId);
    if (req) {
      navigator.clipboard.writeText(req.url);
      showPanelToast('URL copied');
    }
  });
  document.getElementById('detail-open').addEventListener('click', () => {
    const req = panelRequests.find((r) => r.id === selectedReqId);
    if (req) chrome.tabs.create({ url: req.url });
  });

  // Listen for new requests from background
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'NEW_REQUEST' && msg.data) {
      const tabId = chrome.devtools.inspectedWindow.tabId;
      if (msg.data.tabId === tabId) {
        panelRequests.unshift(msg.data);
        panelCount.textContent = panelRequests.length;
        renderTable();
      }
    }
  });
}

function getFilteredPanel() {
  return panelRequests.filter((req) => {
    if (panelCategory !== 'all' && req.category !== panelCategory) return false;
    if (panelSearch) {
      const hay = `${req.url} ${req.mimeType} ${req.filename} ${req.category}`.toLowerCase();
      if (!hay.includes(panelSearch)) return false;
    }
    return true;
  });
}

function renderTable() {
  const filtered = getFilteredPanel();

  // Remove old rows
  tableBody.querySelectorAll('.table-row').forEach((el) => el.remove());

  if (filtered.length === 0) {
    panelEmpty.style.display = 'flex';
    return;
  }
  panelEmpty.style.display = 'none';

  const fragment = document.createDocumentFragment();

  filtered.forEach((req) => {
    const row = document.createElement('div');
    row.className = 'table-row' + (req.id === selectedReqId ? ' selected' : '');
    row.dataset.id = req.id;

    const statusClass = req.status >= 500 ? 's5xx' :
                        req.status >= 400 ? 's4xx' :
                        req.status >= 300 ? 's3xx' : 's2xx';

    let domain = '';
    try { domain = new URL(req.url).hostname; } catch {}

    row.innerHTML = `
      <span class="col col-status"><span class="row-status ${statusClass}">${req.status}</span></span>
      <span class="col col-type"><span class="row-type-icon">${CATEGORY_ICONS[req.category] || '📦'}</span></span>
      <span class="col col-name row-name" title="${esc(req.url)}">${esc(req.filename)}</span>
      <span class="col col-domain row-domain" title="${esc(domain)}">${esc(domain)}</span>
      <span class="col col-mime row-mime">${esc(req.mimeType || req.type)}</span>
      <span class="col col-size row-size">${formatSize(req.size)}</span>
      <span class="col col-time row-time">${formatTime(req.timestamp)}</span>
    `;

    row.addEventListener('click', () => selectRequest(req));
    fragment.appendChild(row);
  });

  tableBody.appendChild(fragment);
}

function selectRequest(req) {
  selectedReqId = req.id;

  // Update row styles
  tableBody.querySelectorAll('.table-row').forEach((el) => {
    el.classList.toggle('selected', el.dataset.id === req.id);
  });

  // Show detail
  detailEmpty.style.display = 'none';
  detailContent.style.display = 'block';

  document.getElementById('detail-url').textContent = req.url;
  document.getElementById('detail-status').textContent = req.status;
  document.getElementById('detail-method').textContent = req.method;
  document.getElementById('detail-mime').textContent = req.mimeType || req.type;
  document.getElementById('detail-size').textContent = formatSize(req.size);
  document.getElementById('detail-category').textContent = `${CATEGORY_ICONS[req.category] || ''} ${req.category}`;
  document.getElementById('detail-initiator').textContent = req.initiator || '—';

  // Render preview
  renderPreview(req);
}

function renderPreview(req) {
  const preview = document.getElementById('detail-preview');

  // If we have a response body
  if (req.responseBody) {
    if (req.category === 'image') {
      const mimeType = req.mimeType || 'image/png';
      const src = req.encoding === 'base64'
        ? `data:${mimeType};base64,${req.responseBody}`
        : `data:${mimeType};charset=utf-8,${encodeURIComponent(req.responseBody)}`;
      preview.innerHTML = `<img src="${src}" alt="Preview">`;
    } else if (req.category === 'xhr' || req.mimeType === 'application/json') {
      try {
        const obj = JSON.parse(req.responseBody);
        preview.innerHTML = `<pre>${syntaxHighlightJSON(JSON.stringify(obj, null, 2))}</pre>`;
      } catch {
        preview.innerHTML = `<pre>${esc(req.responseBody.substring(0, 5000))}</pre>`;
      }
    } else {
      preview.innerHTML = `<pre>${esc(req.responseBody.substring(0, 5000))}</pre>`;
    }
    return;
  }

  // No body — try to preview by URL for images
  if (req.category === 'image') {
    preview.innerHTML = `<img src="${esc(req.url)}" alt="Preview" onerror="this.outerHTML='<div class=no-preview>Cannot load image</div>'">`;
  } else {
    preview.innerHTML = `<div class="no-preview">Response body not captured.<br>Open DevTools before loading the page to capture bodies.</div>`;
  }
}

function hideDetail() {
  detailEmpty.style.display = 'flex';
  detailContent.style.display = 'none';
}

// ----- JSON Syntax Highlighting -----
function syntaxHighlightJSON(json) {
  return json.replace(/("(\\u[\da-fA-F]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?)/g,
    (match) => {
      let cls = 'json-number';
      if (/^"/.test(match)) {
        cls = /:$/.test(match) ? 'json-key' : 'json-string';
      } else if (/true|false/.test(match)) {
        cls = 'json-bool';
      } else if (/null/.test(match)) {
        cls = 'json-null';
      }
      return `<span class="${cls}">${esc(match)}</span>`;
    }
  );
}

// ----- Download -----
function downloadReq(req) {
  chrome.runtime.sendMessage({
    type: 'DOWNLOAD_RESOURCE',
    url: req.url,
    filename: req.filename,
  }, (resp) => {
    if (resp?.error) {
      showPanelToast('Download failed: ' + resp.error);
    } else {
      showPanelToast('Download started');
    }
  });
}

// ----- Download all filtered as ZIP -----
async function downloadPanelAsZip() {
  const filtered = getFilteredPanel();
  if (filtered.length === 0) {
    showPanelToast('No requests to download');
    return;
  }

  showPanelToast('Fetching files…');

  try {
    const zip = new JSZip();
    const usedNames = new Set();
    let fetched = 0;
    let failed = 0;

    const promises = filtered.map(async (req) => {
      try {
        const response = await fetch(req.url);
        if (!response.ok) { failed++; return; }
        const blob = await response.blob();

        let name = req.filename || 'file';
        const folder = req.category || 'other';
        let fullPath = `${folder}/${name}`;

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
      } catch { failed++; }
    });

    await Promise.all(promises);

    if (fetched === 0) {
      showPanelToast('Could not fetch any files');
      return;
    }

    showPanelToast('Creating ZIP…');
    const content = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(content);
    const a = document.createElement('a');
    a.href = url;
    a.download = `network-grabber-${new Date().toISOString().slice(0, 10)}.zip`;
    a.click();
    URL.revokeObjectURL(url);

    showPanelToast(`ZIP: ${fetched} files${failed ? `, ${failed} failed` : ''}`);
  } catch (err) {
    showPanelToast('ZIP failed: ' + err.message);
  }
}

// ----- Toast -----
function showPanelToast(message) {
  let toast = document.querySelector('.panel-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'panel-toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2000);
}

// ----- Helpers -----
function formatSize(bytes) {
  if (!bytes || bytes === 0) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function esc(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
