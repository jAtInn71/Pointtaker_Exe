// ============================================================
// popup.js — PointTaker v7.2 (Colab Backend)
//
// Sends backend URL to background.js which orchestrates
// offscreen tab capture + Colab Whisper transcription.
// ============================================================

'use strict';

const $ = id => document.getElementById(id);

let timerInterval = null;
let startTime     = null;

// ── Restore state on popup open ──────────────────────────────
chrome.storage.local.get(['backendUrl', 'isRecording', 'stats', 'recordingStartTime'], data => {
  if (data.backendUrl) {
    $('backend-url').value = data.backendUrl;
    // Check backend health
    checkBackendHealth(data.backendUrl);
  }
  if (data.isRecording) {
    setRecordingUI(true);
    if (data.recordingStartTime) {
      startTime = data.recordingStartTime;
      startTimer(false);
    } else {
      startTimer();
    }
    setStatus('recording', 'Recording live...');
  }
  if (data.stats) updateStats(data.stats);
});

// ── Status helpers ───────────────────────────────────────────
function setStatus(type, text) {
  const dot = $('status-dot');
  const txt = $('status-text');
  dot.className = 'status-dot';
  if (type === 'ready')     dot.classList.add('ready');
  if (type === 'recording') dot.classList.add('recording');
  if (type === 'connecting') dot.classList.add('connecting');
  txt.textContent = text;
}

function setRecordingUI(on) {
  $('btn-start').style.display = on ? 'none' : 'flex';
  $('btn-stop').style.display  = on ? 'flex' : 'none';
  $('btn-notes').style.display = on ? 'none' : 'flex';
}

function updateStats(stats) {
  if (stats.words    !== undefined) $('stat-words').textContent = stats.words;
  if (stats.segments !== undefined) $('stat-segments').textContent = stats.segments;
  if (stats.hi       !== undefined) $('stat-hi').textContent = stats.hi;
  if (stats.en       !== undefined) $('stat-en').textContent = stats.en;
}

// ── Timer ────────────────────────────────────────────────────
function startTimer(reset) {
  if (reset) startTime = Date.now();
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    const mm = Math.floor(elapsed / 60);
    const ss = elapsed % 60;
    $('stat-time').textContent = `${mm}:${String(ss).padStart(2, '0')}`;
  }, 1000);
}

function stopTimer() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
}

// ── Check backend health ─────────────────────────────────────
async function checkBackendHealth(url) {
  setStatus('connecting', 'Checking backend...');
  try {
    const res = await fetch(url.replace(/\/+$/, '') + '/health', { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const data = await res.json();
      setStatus('ready', `Backend connected - ${data.models?.whisper || 'Whisper ready'}`);
      return true;
    }
    setStatus('error', 'Backend not responding');
    return false;
  } catch (e) {
    setStatus('error', 'Cannot reach backend - check URL');
    return false;
  }
}

// ── Save backend URL ─────────────────────────────────────────
$('backend-url').addEventListener('change', () => {
  const url = $('backend-url').value.trim();
  if (url) {
    chrome.storage.local.set({ backendUrl: url });
    chrome.runtime.sendMessage({ type: 'SET_BACKEND_URL', url });
    checkBackendHealth(url);
  }
});

$('backend-url').addEventListener('blur', () => {
  const url = $('backend-url').value.trim();
  if (url) {
    chrome.storage.local.set({ backendUrl: url });
    chrome.runtime.sendMessage({ type: 'SET_BACKEND_URL', url });
  }
});

// ── Inject content script helper ─────────────────────────────
async function ensureContentScript(tabId) {
  return new Promise(resolve => {
    chrome.tabs.sendMessage(tabId, { type: 'PING' }, response => {
      if (chrome.runtime.lastError || !response?.ok) {
        chrome.scripting.executeScript({
          target: { tabId },
          files: ['content.js']
        }, () => {
          chrome.scripting.insertCSS({
            target: { tabId },
            files: ['sidebar.css']
          }, () => {
            setTimeout(() => resolve(true), 300);
          });
        });
      } else {
        resolve(true);
      }
    });
  });
}

// ── Start Recording ──────────────────────────────────────────
$('btn-start').addEventListener('click', async () => {
  const url = $('backend-url').value.trim();
  if (!url) {
    setStatus('error', 'Paste your Colab backend URL first!');
    return;
  }

  setStatus('connecting', 'Starting...');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    setStatus('error', 'No active tab');
    return;
  }

  await ensureContentScript(tab.id);

  // Send to background.js → content.js will ask for tab audio via getDisplayMedia
  chrome.runtime.sendMessage(
    { type: 'START_RECORDING', tabId: tab.id, backendUrl: url },
    response => {
      const err = chrome.runtime.lastError?.message || '';
      if (err && !err.includes('port closed') && !err.includes('message port')) {
        setStatus('error', 'Error: ' + err);
        return;
      }
      if (response && !response.ok) {
        setStatus('error', response.error || 'Failed to start recording');
        return;
      }
      setRecordingUI(true);
      startTimer(true);
      setStatus('recording', 'Recording live... share tab when prompted');
      chrome.storage.local.set({ isRecording: true, recordingStartTime: Date.now() });
    }
  );
});

// ── Stop Recording ───────────────────────────────────────────
$('btn-stop').addEventListener('click', async () => {
  chrome.runtime.sendMessage({ type: 'STOP_RECORDING' }, () => {
    void chrome.runtime.lastError;
  });

  stopTimer();
  setRecordingUI(false);
  setStatus('ready', 'Recording stopped');
  chrome.storage.local.set({ isRecording: false });
  $('btn-notes').style.display = 'flex';
});

// ── Generate AI Notes ────────────────────────────────────────
$('btn-notes').addEventListener('click', () => {
  const url = $('backend-url').value.trim();
  if (!url) {
    setStatus('error', 'Set your Colab backend URL first');
    return;
  }

  setStatus('connecting', 'Generating AI notes...');
  $('btn-notes').disabled = true;

  chrome.runtime.sendMessage({ type: 'GENERATE_NOTES_MANUAL' }, async (response) => {
    void chrome.runtime.lastError;
    $('btn-notes').disabled = false;

    if (response?.ok && response.notes) {
      setStatus('ready', 'AI Notes generated!');

      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) {
        chrome.tabs.sendMessage(tab.id, { type: 'SHOW_NOTES', notes: response.notes }, () => {
          void chrome.runtime.lastError;
        });
      }
    } else {
      setStatus('error', response?.error || 'Failed - check backend');
    }
  });
});

// ── Sidebar toggle ───────────────────────────────────────────
$('btn-sidebar').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  await ensureContentScript(tab.id);
  chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_SIDEBAR' }, () => {
    void chrome.runtime.lastError;
  });
});

// ── History ──────────────────────────────────────────────────
$('btn-history').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'GET_MEETINGS' }, response => {
    void chrome.runtime.lastError;
    const meetings = response?.meetings || [];
    if (meetings.length === 0) {
      setStatus('ready', 'No meeting history yet');
      return;
    }
    setStatus('ready', `${meetings.length} meeting(s) in history`);
  });
});

// ── Listen for stats updates from background ─────────────────
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'STATS_UPDATE' && msg.stats) {
    updateStats(msg.stats);
  }
});
