// ============================================================
// background.js — PointTaker v7.2 (Colab Backend)
//
// Orchestrates:
//   1. Offscreen document for tab audio capture (all participants)
//   2. Sends audio chunks to Colab backend (faster-whisper on GPU)
//   3. Sends notes request to Colab backend (/generate_notes)
//   4. Relays transcripts to content.js for UI display
//
// NO API keys stored in browser — everything via Colab backend.
// ============================================================

// ── State ────────────────────────────────────────────────────
let activeTabId       = null;
let recordingStartMs  = 0;
let tabSegmentCounter = 0;
let offscreenReady    = false;
let backendUrl        = '';  // Colab ngrok URL

// Initialise state on install
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({
    backendUrl:     '',
    isRecording:    false,
    fullTranscript: [],
    stats:          { words: 0, segments: 0, hi: 0, en: 0 },
    recordingStartTime: null,
  });
});

// Load backend URL from storage on startup
chrome.storage.local.get(['backendUrl'], data => {
  if (data.backendUrl) backendUrl = data.backendUrl;
});

// ── Helper: push stats to popup ──────────────────────────────
function tryUpdatePopup(stats) {
  chrome.runtime.sendMessage({ type: 'STATS_UPDATE', stats })
    .catch(() => {});
}

// ── Helper: transcript storage ───────────────────────────────
async function getTranscript() {
  return new Promise(resolve => {
    chrome.storage.local.get('fullTranscript', d => {
      resolve(d.fullTranscript || []);
    });
  });
}

async function appendTranscript(segment) {
  const existing = await getTranscript();
  const updated  = [...existing, segment];
  await new Promise(resolve => {
    chrome.storage.local.set({ fullTranscript: updated }, resolve);
  });
  return updated;
}

// ── IndexedDB — Meeting History ──────────────────────────────
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('PointTakerDB', 1);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('meetings')) {
        const store = db.createObjectStore('meetings', { keyPath: 'id' });
        store.createIndex('date', 'date', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

async function saveMeeting(meeting) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meetings', 'readwrite');
    tx.objectStore('meetings').put(meeting);
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  });
}

async function getMeetings() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx   = db.transaction('meetings', 'readonly');
    const req  = tx.objectStore('meetings').index('date').getAll();
    req.onsuccess = () => resolve(req.result.reverse());
    req.onerror   = () => reject(req.error);
  });
}

async function deleteMeeting(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meetings', 'readwrite');
    tx.objectStore('meetings').delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  });
}

// ============================================================
//  OFFSCREEN DOCUMENT LIFECYCLE
// ============================================================

async function createOffscreen() {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
  });
  if (existingContexts.length > 0) {
    offscreenReady = true;
    return;
  }

  await chrome.offscreen.createDocument({
    url:           'offscreen.html',
    reasons:       ['USER_MEDIA'],
    justification: 'Tab audio capture for meeting transcription',
  });

  // Wait for offscreen to be ready (script needs time to load)
  await waitForOffscreenReady();
  offscreenReady = true;
  console.log('PointTaker: Offscreen document created and ready');
}

async function waitForOffscreenReady() {
  for (let i = 0; i < 15; i++) {
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'PING' });
      if (resp && resp.ok) return true;
    } catch (_) {}
    await new Promise(r => setTimeout(r, 200));
  }
  console.warn('PointTaker: Offscreen did not respond to PING after 3s');
  return false;
}

async function closeOffscreen() {
  try {
    await chrome.offscreen.closeDocument();
  } catch (_) {}
  offscreenReady = false;
}

// ============================================================
//  COLAB BACKEND — Transcribe Audio Chunk
// ============================================================

async function transcribeViaBackend(audioArray, mimeType) {
  if (!backendUrl) throw new Error('No backend URL set');

  const uint8 = new Uint8Array(audioArray);
  const blob  = new Blob([uint8], { type: mimeType || 'audio/webm' });

  const formData = new FormData();
  formData.append('audio', blob, 'chunk.webm');

  const url = backendUrl.replace(/\/+$/, '') + '/transcribe_chunk';
  const res = await fetch(url, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Backend ${res.status}: ${errText}`);
  }

  const result = await res.json();
  // Colab backend returns { segments: [...], status: 'ok' }
  return result;
}

// ============================================================
//  COLAB BACKEND — Generate Notes
// ============================================================

async function generateNotesViaBackend(transcript) {
  if (!backendUrl) throw new Error('No backend URL set');

  const fullText = transcript.map(s => {
    const speaker = s.speaker || 'Unknown';
    return `${speaker}: ${s.text}`;
  }).join('\n');

  if (!fullText.trim()) return null;

  const url = backendUrl.replace(/\/+$/, '') + '/generate_notes';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      full_transcript: fullText,
      transcript_segments: transcript,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Notes API ${res.status}: ${errText}`);
  }

  const notes = await res.json();
  return notes;
}

// ── Message router ────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {

  // ── Set backend URL ─────────────────────────────────────────
  if (msg.type === 'SET_BACKEND_URL') {
    backendUrl = msg.url || '';
    chrome.storage.local.set({ backendUrl });
    console.log('PointTaker: Backend URL set to', backendUrl);
    sendResponse({ ok: true });
    return true;
  }

  // ── Start recording (from popup.js) ─────────────────────────
  if (msg.type === 'START_RECORDING') {
    (async () => {
      try {
        activeTabId       = msg.tabId;
        recordingStartMs  = Date.now();
        tabSegmentCounter = 0;

        // Save backend URL if provided
        if (msg.backendUrl) {
          backendUrl = msg.backendUrl;
          chrome.storage.local.set({ backendUrl });
        }

        chrome.storage.local.set({
          isRecording:    true,
          fullTranscript: [],
          stats:          { words: 0, segments: 0, hi: 0, en: 0 },
          recordingStartTime: recordingStartMs,
        });

        // Tell content.js to start (tab audio + mic capture + sidebar UI)
        // Content.js handles tab audio via getDisplayMedia (no offscreen needed)
        if (activeTabId) {
          chrome.tabs.sendMessage(activeTabId, {
            type: 'START_CAPTURE',
            backendUrl: backendUrl,
          }, () => { void chrome.runtime.lastError; });
        }

        console.log('PointTaker: Recording started (tab=' + !!msg.streamId + ')');
        sendResponse({ ok: true });
      } catch (e) {
        console.error('PointTaker: Start recording failed:', e);
        sendResponse({ ok: false, error: e.message });
      }
    })();
    return true;
  }

  // ── Audio chunk from offscreen.js (tab audio) ──────────────
  if (msg.type === 'AUDIO_CHUNK') {
    (async () => {
      try {
        const result = await transcribeViaBackend(msg.audio, msg.mimeType);

        if (result.segments && result.segments.length > 0) {
          for (const seg of result.segments) {
            const segment = {
              segment_id: tabSegmentCounter++,
              start:      seg.start || 0,
              end:        seg.end || 0,
              text:       (seg.text || '').trim(),
              language:   seg.language || 'en',
              speaker:    'Meeting Audio',
              source:     'tab',
              confidence: 0.9,
            };

            if (!segment.text || segment.text.length < 2) continue;

            const allSegs = await appendTranscript(segment);
            const stats = {
              words:    allSegs.reduce((n, s) => n + s.text.split(' ').length, 0),
              segments: allSegs.length,
              hi:       allSegs.filter(s => s.language === 'hi').length,
              en:       allSegs.filter(s => s.language === 'en').length,
            };
            chrome.storage.local.set({ stats });
            tryUpdatePopup(stats);

            if (activeTabId) {
              chrome.tabs.sendMessage(activeTabId, {
                type: 'OFFSCREEN_TRANSCRIPT',
                segment,
              }, () => { void chrome.runtime.lastError; });
            }
          }
        }

        // Instant notes from backend (comes with every chunk if >20 words)
        if (result.notes && activeTabId) {
          const notes = {
            model: 'Groq Llama-3.3-70B (instant)',
            ...result.notes,
          };
          chrome.storage.local.set({ latestNotes: notes });
          chrome.tabs.sendMessage(activeTabId, {
            type: 'SHOW_NOTES',
            notes,
          }, () => { void chrome.runtime.lastError; });
        }
      } catch (e) {
        console.error('PointTaker: Tab audio transcription failed:', e.message);
      }
    })();
    return false;
  }

  // ── New transcript segment from content.js (mic audio) ──────
  if (msg.type === 'TRANSCRIPT_SEGMENT') {
    appendTranscript(msg.segment).then(allSegs => {
      const stats = {
        words:    allSegs.reduce((n, s) => n + s.text.split(' ').length, 0),
        segments: allSegs.length,
        hi:       allSegs.filter(s => s.language === 'hi').length,
        en:       allSegs.filter(s => s.language === 'en').length,
      };
      chrome.storage.local.set({ stats });
      tryUpdatePopup(stats);
    });
    sendResponse({ ok: true });
    return true;
  }

  // ── Whisper transcription relay for content.js mic audio ────
  if (msg.type === 'WHISPER_TRANSCRIBE') {
    (async () => {
      try {
        const result = await transcribeViaBackend(msg.audio, msg.mimeType);
        const text = (result.segments || []).map(s => s.text).join(' ').trim();

        // Send instant notes to sidebar if available
        if (result.notes && activeTabId) {
          const notes = { model: 'Groq Llama-3.3-70B (instant)', ...result.notes };
          chrome.storage.local.set({ latestNotes: notes });
          chrome.tabs.sendMessage(activeTabId, { type: 'SHOW_NOTES', notes }, () => {
            void chrome.runtime.lastError;
          });
        }

        sendResponse({ ok: true, text, segments: result.segments, notes: result.notes });
      } catch (e) {
        sendResponse({ ok: false, error: e.message });
      }
    })();
    return true;
  }

  // ── Get transcript ─────────────────────────────────────────
  if (msg.type === 'GET_TRANSCRIPT') {
    getTranscript().then(t => {
      sendResponse({ transcript: t });
    });
    return true;
  }

  // ── Generate live notes via Colab backend ──────────────────
  if (msg.type === 'GENERATE_LIVE_NOTES') {
    (async () => {
      if (!backendUrl) {
        sendResponse({ ok: false, error: 'No backend URL' });
        return;
      }
      const transcript = await getTranscript();
      if (!transcript || transcript.length < 2) {
        sendResponse({ ok: false });
        return;
      }
      try {
        const notes = await generateNotesViaBackend(transcript);
        if (notes) {
          chrome.storage.local.set({ latestNotes: notes });
          if (_sender && _sender.tab) {
            chrome.tabs.sendMessage(_sender.tab.id, { type: 'SHOW_NOTES', notes }, () => {
              void chrome.runtime.lastError;
            });
          }
          sendResponse({ ok: true, notes });
        } else {
          sendResponse({ ok: false });
        }
      } catch (e) {
        console.error('PointTaker: Notes generation failed:', e.message);
        sendResponse({ ok: false, error: e.message });
      }
    })();
    return true;
  }

  // ── Manual generate notes ──────────────────────────────────
  if (msg.type === 'GENERATE_NOTES_MANUAL') {
    (async () => {
      if (!backendUrl) {
        sendResponse({ ok: false, error: 'Set your Colab backend URL first' });
        return;
      }
      try {
        const transcript = await getTranscript();
        const notes = await generateNotesViaBackend(transcript);
        if (notes) {
          chrome.storage.local.set({ latestNotes: notes });
          sendResponse({ ok: true, notes });
        } else {
          sendResponse({ ok: false, error: 'Backend returned empty notes' });
        }
      } catch (e) {
        sendResponse({ ok: false, error: e.message });
      }
    })();
    return true;
  }

  // ── Stop recording ──────────────────────────────────────────
  if (msg.type === 'STOP_RECORDING') {
    (async () => {
      // 1. Tell content.js to stop (handles tab audio + mic)
      if (activeTabId) {
        chrome.tabs.sendMessage(activeTabId, { type: 'STOP_CAPTURE' }, () => {
          void chrome.runtime.lastError;
        });
      }

      // 3. Save meeting to history
      chrome.storage.local.get(
        ['fullTranscript', 'stats', 'recordingStartTime'],
        async (data) => {
          chrome.storage.local.set({ isRecording: false });

          const segments = data.fullTranscript || [];
          if (segments.length > 0) {
            const duration = data.recordingStartTime
              ? Math.round((Date.now() - data.recordingStartTime) / 1000)
              : 0;
            try {
              await saveMeeting({
                id:        Date.now().toString(),
                title:     'Meeting ' + new Date().toLocaleString(),
                date:      new Date().toISOString(),
                duration,
                segments,
                stats:     data.stats || {},
                notes:     null,
              });
            } catch (e) {
              console.error('PointTaker: Failed to save meeting:', e);
            }
          }
          sendResponse({ ok: true });
        }
      );

      activeTabId = null;
    })();
    return true;
  }

  // ── Meeting history CRUD ────────────────────────────────────
  if (msg.type === 'GET_MEETINGS') {
    getMeetings()
      .then(meetings => sendResponse({ meetings }))
      .catch(e => sendResponse({ meetings: [], error: e.message }));
    return true;
  }

  if (msg.type === 'DELETE_MEETING') {
    deleteMeeting(msg.id)
      .then(() => sendResponse({ ok: true }))
      .catch(e => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg.type === 'SAVE_MEETING_NOTES') {
    (async () => {
      try {
        const db = await openDB();
        const tx = db.transaction('meetings', 'readwrite');
        const store = tx.objectStore('meetings');
        const req = store.get(msg.id);
        req.onsuccess = () => {
          const meeting = req.result;
          if (meeting) {
            meeting.notes = msg.notes;
            store.put(meeting);
          }
        };
        tx.oncomplete = () => sendResponse({ ok: true });
        tx.onerror    = () => sendResponse({ ok: false });
      } catch (e) {
        sendResponse({ ok: false, error: e.message });
      }
    })();
    return true;
  }
});
