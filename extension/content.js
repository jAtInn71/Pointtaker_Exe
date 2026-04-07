// ============================================================
// content.js — PointTaker v7.3
//
// LIVE TRANSCRIPT via Web Speech API (instant, no delay)
// + Colab backend for accurate final transcript (all participants)
// + Manual points/tasks feature
// ============================================================

let isRecording    = false;
let allSegments    = [];
let myPoints       = [];
let sidebarOpen    = false;
let sidebarEl      = null;
let notesInterval  = null;
let segmentCounter = 0;
let recordingStart = 0;

// Speaker detection
let knownSpeakers   = new Set();
let currentSpeaker  = 'You';
let speakerObserver = null;

// ── Audio capture state ──────────────────────────────────────
let tabAudioStream  = null;
let micAudioStream  = null;
let mixedStream     = null;
let audioContext     = null;
let mediaRecorder   = null;
let chunkTimer      = null;
let audioChunks     = [];
let backendUrl      = '';
let captureMode     = 'none';

// ── Web Speech API (INSTANT live transcript) ─────────────────
let recognition     = null;
let speechRestarting = false;

// ── Whisper transcription queue ──────────────────────────────
let whisperQueue     = [];
let isTranscribing   = false;
let lastTranscribeOk = 0;
let transcribeErrors = 0;

// ── Health & UI timers ───────────────────────────────────────
let healthTimer     = null;
let durationTimer   = null;

// ── Language mode ────────────────────────────────────────────
let languageMode = 'auto';

const CHUNK_DURATION_MS  = 10000; // 10s chunks for Colab backend
const HEALTH_INTERVAL_MS = 5000;

// Load saved preferences
chrome.storage.local.get(['ptLanguageMode', 'backendUrl'], data => {
  if (data.ptLanguageMode) languageMode = data.ptLanguageMode;
  if (data.backendUrl) backendUrl = data.backendUrl;
});

// ============================================================
//  SPEAKER DETECTION (Google Meet DOM)
// ============================================================
function detectMeetParticipants() {
  const selectors = [
    '[data-self-name]',
    '.zWGUib', '.KV1GEc', '.ZjFb7c',
    '.dwSJ2e', '.XEazBc .YTbUzc',
  ];
  selectors.forEach(sel => {
    document.querySelectorAll(sel).forEach(el => {
      const name = (el.textContent || el.getAttribute('data-self-name') || '').trim();
      if (name && name.length > 1 && name.length < 40 && !name.includes('\n')) {
        knownSpeakers.add(name);
      }
    });
  });
}

function detectActiveSpeaker() {
  const indicators = [
    '.IisKdb.efHsmd', '[data-is-speaking="true"]',
    '.Gv1mTb-aTv5jf', '.r6xAKc',
  ];
  for (const sel of indicators) {
    const el = document.querySelector(sel);
    if (el) {
      const container = el.closest('[data-participant-id]') || el.parentElement;
      if (container) {
        const nameEl = container.querySelector('.XEazBc, .ZjFb7c, .zWGUib, [data-self-name]');
        if (nameEl) {
          const name = (nameEl.textContent || '').trim();
          if (name && name.length > 1) {
            currentSpeaker = name;
            knownSpeakers.add(name);
            return;
          }
        }
      }
    }
  }
}

function startSpeakerObserver() {
  detectMeetParticipants();
  speakerObserver = setInterval(() => {
    detectMeetParticipants();
    detectActiveSpeaker();
  }, 2000);
}

function stopSpeakerObserver() {
  if (speakerObserver) { clearInterval(speakerObserver); speakerObserver = null; }
}

// ============================================================
//  AUDIO CAPTURE — Tab Audio (all participants) + Mic
// ============================================================
//
// Uses getDisplayMedia() in content script to capture tab audio.
// This captures ALL sounds in the tab = all meeting participants.
// Chrome will show a "Share tab" prompt — user clicks Share once.

async function setupAudioCapture(streamId) {
  audioContext = new AudioContext({ sampleRate: 16000 });
  const destination = audioContext.createMediaStreamDestination();

  // ── Tab audio (ALL meeting participants) ───────────────────
  try {
    tabAudioStream = await navigator.mediaDevices.getDisplayMedia({
      audio: true,
      video: true,  // Chrome requires video for getDisplayMedia
    });

    // Connect tab audio to recording destination
    const tabAudioTracks = tabAudioStream.getAudioTracks();
    if (tabAudioTracks.length > 0) {
      const tabSource = audioContext.createMediaStreamSource(
        new MediaStream(tabAudioTracks)
      );
      tabSource.connect(destination);
      captureMode = 'tab+mic';
      console.log('PointTaker: Tab audio captured (all participants)');
    }

    // Stop video track — we only need audio
    tabAudioStream.getVideoTracks().forEach(t => t.stop());

  } catch (e) {
    console.warn('PointTaker: Tab audio failed:', e.message, '— mic only mode');
    captureMode = 'mic-only';
  }

  // ── Mic audio (user's own voice) ──────────────────────────
  try {
    micAudioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const micSource = audioContext.createMediaStreamSource(micAudioStream);
    micSource.connect(destination);
    console.log('PointTaker: Mic audio captured');
  } catch (e) {
    console.warn('PointTaker: Mic access failed:', e.message);
    if (captureMode !== 'tab+mic') {
      throw new Error('No audio source — allow mic access');
    }
  }

  mixedStream = destination.stream;
  return mixedStream;
}

// ============================================================
//  MEDIA RECORDER — Chunked Recording
// ============================================================

function startMediaRecorder(stream) {
  audioChunks = [];

  mediaRecorder = new MediaRecorder(stream, {
    mimeType: 'audio/webm;codecs=opus',
  });

  mediaRecorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      audioChunks.push(event.data);
    }
  };

  mediaRecorder.onstop = () => {
    if (audioChunks.length > 0) {
      const blob = new Blob(audioChunks, { type: 'audio/webm' });
      audioChunks = [];
      // Only process if blob has meaningful audio (>1KB)
      if (blob.size > 1000) {
        whisperQueue.push(blob);
        drainWhisperQueue();
      }
    }
  };

  mediaRecorder.start();
  console.log('PointTaker: MediaRecorder started');

  // Every CHUNK_DURATION_MS, stop → process chunk → restart
  chunkTimer = setInterval(() => {
    if (mediaRecorder && mediaRecorder.state === 'recording' && isRecording) {
      mediaRecorder.stop();
      // Restart after a brief delay for the blob to finalize
      setTimeout(() => {
        if (isRecording && mixedStream && mixedStream.active) {
          audioChunks = [];
          mediaRecorder = new MediaRecorder(mixedStream, {
            mimeType: 'audio/webm;codecs=opus',
          });
          mediaRecorder.ondataavailable = (event) => {
            if (event.data && event.data.size > 0) audioChunks.push(event.data);
          };
          mediaRecorder.onstop = () => {
            if (audioChunks.length > 0) {
              const blob = new Blob(audioChunks, { type: 'audio/webm' });
              audioChunks = [];
              if (blob.size > 1000) {
                whisperQueue.push(blob);
                drainWhisperQueue();
              }
            }
          };
          mediaRecorder.start();
        }
      }, 150);
    }
  }, CHUNK_DURATION_MS);
}

function stopMediaRecorder() {
  if (chunkTimer) { clearInterval(chunkTimer); chunkTimer = null; }
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch (_) {}
  }
  mediaRecorder = null;
}

// ============================================================
//  GROQ WHISPER TRANSCRIPTION
// ============================================================

async function drainWhisperQueue() {
  if (isTranscribing || whisperQueue.length === 0) return;
  isTranscribing = true;

  while (whisperQueue.length > 0) {
    const blob = whisperQueue.shift();
    try {
      const text = await transcribeWithWhisper(blob);
      if (text && text.trim() && text.trim().length > 1) {
        const elapsed = (Date.now() - recordingStart) / 1000;
        const hindiRegex = /[\u0900-\u097F]/;
        const lang = hindiRegex.test(text) ? 'hi' : 'en';

        const segment = {
          segment_id: segmentCounter++,
          start:      Math.round((elapsed - CHUNK_DURATION_MS / 1000) * 100) / 100,
          end:        Math.round(elapsed * 100) / 100,
          text:       text.trim(),
          language:   lang,
          speaker:    currentSpeaker,
          source:     'mic',
          confidence: 0.9,
        };

        allSegments.push(segment);
        addSegmentToUI(segment);
        lastTranscribeOk = Date.now();
        transcribeErrors = 0;

        // Store in background
        chrome.runtime.sendMessage(
          { type: 'TRANSCRIPT_SEGMENT', segment },
          () => { void chrome.runtime.lastError; }
        );

        // Flash new text in interim area
        updateInterimDisplay(text.trim().substring(0, 80) + '...');
        setTimeout(() => updateInterimDisplay(''), 3000);
      }
    } catch (err) {
      console.error('PointTaker Whisper error:', err);
      transcribeErrors++;

      // If direct fetch fails (CSP issue), try relay through background.js
      if (err.message && err.message.includes('Failed to fetch')) {
        try {
          const text = await transcribeViaBackground(blob);
          if (text && text.trim()) {
            const elapsed = (Date.now() - recordingStart) / 1000;
            const hindiRegex = /[\u0900-\u097F]/;
            const segment = {
              segment_id: segmentCounter++,
              start:      Math.round((elapsed - CHUNK_DURATION_MS / 1000) * 100) / 100,
              end:        Math.round(elapsed * 100) / 100,
              text:       text.trim(),
              language:   hindiRegex.test(text) ? 'hi' : 'en',
              speaker:    currentSpeaker,
              source:     'mic',
              confidence: 0.85,
            };
            allSegments.push(segment);
            addSegmentToUI(segment);
            lastTranscribeOk = Date.now();
            transcribeErrors = 0;
            chrome.runtime.sendMessage(
              { type: 'TRANSCRIPT_SEGMENT', segment },
              () => { void chrome.runtime.lastError; }
            );
          }
        } catch (relayErr) {
          console.error('PointTaker Whisper relay also failed:', relayErr);
        }
      }

      // Back off if too many errors
      if (transcribeErrors >= 3) {
        console.warn('PointTaker: Too many Whisper errors, pausing 30s');
        await new Promise(r => setTimeout(r, 30000));
        transcribeErrors = 0;
      }
    }
  }

  isTranscribing = false;
}

// Send audio to Colab backend for transcription
async function transcribeWithWhisper(audioBlob) {
  // Try direct call to Colab backend first
  if (!backendUrl) {
    const data = await new Promise(r => chrome.storage.local.get(['backendUrl'], r));
    backendUrl = data.backendUrl || '';
  }
  if (!backendUrl) throw new Error('No Colab backend URL set');

  const formData = new FormData();
  formData.append('audio', audioBlob, 'chunk.webm');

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
  // Colab returns { segments: [{text, start, end, language, ...}], status }
  const text = (result.segments || []).map(s => s.text).join(' ').trim();
  return text;
}

// Relay through background.js (CORS/CSP fallback)
async function transcribeViaBackground(audioBlob) {
  const buffer = await audioBlob.arrayBuffer();
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({
      type: 'WHISPER_TRANSCRIBE',
      audio: Array.from(new Uint8Array(buffer)),
      mimeType: 'audio/webm',
      language: languageMode,
    }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (response?.ok) resolve(response.text || '');
      else reject(new Error(response?.error || 'Relay failed'));
    });
  });
}

// ============================================================
//  WEB SPEECH API — INSTANT LIVE TRANSCRIPT
// ============================================================

// ============================================================
//  WEB SPEECH API — INSTANT LIVE TRANSCRIPT (no delay)
// ============================================================

function startSpeechRecognition() {
  if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
    console.warn('PointTaker: Web Speech API not supported');
    return;
  }

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  // Language based on mode
  if (languageMode === 'hi') recognition.lang = 'hi-IN';
  else if (languageMode === 'en') recognition.lang = 'en-US';
  else recognition.lang = 'en-IN'; // Good for Hindi+English mix

  recognition.onresult = (event) => {
    let interim = '';
    let finalText = '';

    for (let i = event.resultIndex; i < event.results.length; i++) {
      const text = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalText += text;
      } else {
        interim += text;
      }
    }

    // Show interim text instantly (no delay!)
    if (interim) {
      updateInterimDisplay(interim);
    }

    // When a final result comes, add as segment
    if (finalText.trim()) {
      const elapsed = (Date.now() - recordingStart) / 1000;
      const hindiRegex = /[\u0900-\u097F]/;
      const segment = {
        segment_id: segmentCounter++,
        start:      Math.round((elapsed - 3) * 100) / 100,
        end:        Math.round(elapsed * 100) / 100,
        text:       finalText.trim(),
        language:   hindiRegex.test(finalText) ? 'hi' : 'en',
        speaker:    'You (live)',
        source:     'speech',
        confidence: event.results[event.resultIndex][0].confidence || 0.8,
      };

      allSegments.push(segment);
      addSegmentToUI(segment);
      updateInterimDisplay('');

      // Also store in background
      chrome.runtime.sendMessage(
        { type: 'TRANSCRIPT_SEGMENT', segment },
        () => { void chrome.runtime.lastError; }
      );
    }
  };

  recognition.onerror = (e) => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    console.warn('PointTaker Speech:', e.error);
  };

  recognition.onend = () => {
    // Auto-restart if still recording
    if (isRecording && !speechRestarting) {
      speechRestarting = true;
      setTimeout(() => {
        if (isRecording && recognition) {
          try { recognition.start(); } catch (_) {}
        }
        speechRestarting = false;
      }, 300);
    }
  };

  try {
    recognition.start();
    console.log('PointTaker: Web Speech API started (instant live transcript)');
  } catch (e) {
    console.warn('PointTaker: Speech start failed:', e.message);
  }
}

function stopSpeechRecognition() {
  if (recognition) {
    try { recognition.stop(); } catch (_) {}
    recognition = null;
  }
  speechRestarting = false;
}

// ============================================================
//  START / STOP RECORDING
// ============================================================

async function startCapture(streamId) {
  if (isRecording) return { ok: true };

  // Reset state
  allSegments     = [];
  myPoints        = [];
  segmentCounter  = 0;
  recordingStart  = Date.now();
  isRecording     = true;
  transcribeErrors = 0;
  lastTranscribeOk = Date.now();
  captureMode     = 'none';

  // Create sidebar
  if (!sidebarEl || !document.body.contains(sidebarEl)) createSidebar();
  if (!sidebarOpen) toggleSidebar(true);

  // Notify background
  chrome.runtime.sendMessage(
    { type: 'START_RECORDING' },
    () => { void chrome.runtime.lastError; }
  );

  // Refresh backend URL
  const data = await new Promise(r => chrome.storage.local.get(['backendUrl'], r));
  backendUrl = data.backendUrl || '';

  if (!backendUrl) {
    isRecording = false;
    return { ok: false, error: 'Set your Colab backend URL first' };
  }

  // Setup audio capture (tab + mic mixing)
  try {
    const stream = await setupAudioCapture(streamId);
    startMediaRecorder(stream);
  } catch (e) {
    isRecording = false;
    return { ok: false, error: e.message };
  }

  // Start auxiliary systems
  startSpeakerObserver();
  startNotesPolling();
  startHealthMonitor();
  startDurationTimer();
  startSpeechRecognition();
  updateLangIndicator();
  updateCaptureMode();

  console.log(`PointTaker: Recording started [${captureMode}] lang=${languageMode}`);
  return { ok: true, captureMode };
}

function stopCapture() {
  isRecording = false;

  stopSpeakerObserver();
  stopNotesPolling();
  stopHealthMonitor();
  stopDurationTimer();
  stopMediaRecorder();
  stopSpeechRecognition();

  // Stop all audio tracks
  if (tabAudioStream) {
    tabAudioStream.getTracks().forEach(t => t.stop());
    tabAudioStream = null;
  }
  if (micAudioStream) {
    micAudioStream.getTracks().forEach(t => t.stop());
    micAudioStream = null;
  }
  if (mixedStream) {
    mixedStream.getTracks().forEach(t => t.stop());
    mixedStream = null;
  }
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }

  captureMode = 'none';

  // Process any remaining chunks in queue
  drainWhisperQueue();

  // Update UI
  const recDot = document.getElementById('pt-rec-dot');
  if (recDot) recDot.classList.remove('active');
  const recText = document.getElementById('pt-rec-text');
  if (recText) recText.textContent = 'Stopped';
  const healthEl = document.getElementById('pt-health');
  if (healthEl) healthEl.style.background = 'var(--pt-text-dim)';

  // Auto-download notes
  if (window._ptNotes) downloadMarkdown();

  // Notify background
  chrome.runtime.sendMessage(
    { type: 'STOP_RECORDING' },
    () => { void chrome.runtime.lastError; }
  );

  console.log('PointTaker: Recording stopped');
}

// ============================================================
//  HEALTH MONITOR
// ============================================================

function startHealthMonitor() {
  stopHealthMonitor();
  healthTimer = setInterval(() => {
    if (!isRecording) return;
    const sinceLastOk = Date.now() - lastTranscribeOk;
    updateHealthIndicator(sinceLastOk);
  }, HEALTH_INTERVAL_MS);
}

function stopHealthMonitor() {
  if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
}

function updateHealthIndicator(msSinceOk) {
  const el = document.getElementById('pt-health');
  if (!el) return;

  if (!isRecording) {
    el.style.background = 'var(--pt-text-dim)';
    el.title = 'Not recording';
    return;
  }

  if (msSinceOk < 30000) {
    el.style.background = '#34d399'; // Green
    el.title = 'Active — Whisper transcribing';
  } else if (msSinceOk < 60000) {
    el.style.background = '#fbbf24'; // Yellow
    el.title = 'Waiting for transcription...';
  } else {
    el.style.background = '#f87171'; // Red
    el.title = `No transcription for ${Math.round(msSinceOk / 1000)}s`;
  }
}

function updateCaptureMode() {
  const modeEl = document.getElementById('pt-capture-mode');
  if (!modeEl) return;
  const labels = {
    'tab+mic':  'Tab + Mic',
    'mic-only': 'Mic Only',
    'none':     '—',
  };
  modeEl.textContent = labels[captureMode] || captureMode;
}

// ============================================================
//  DURATION TIMER
// ============================================================
function startDurationTimer() {
  stopDurationTimer();
  durationTimer = setInterval(() => {
    const el = document.getElementById('pt-duration');
    if (el && isRecording) {
      const elapsed = Math.floor((Date.now() - recordingStart) / 1000);
      const mm = Math.floor(elapsed / 60);
      const ss = elapsed % 60;
      el.textContent = `${mm}:${String(ss).padStart(2, '0')}`;
    }
  }, 1000);
}

function stopDurationTimer() {
  if (durationTimer) { clearInterval(durationTimer); durationTimer = null; }
}

// ============================================================
//  UI HELPERS
// ============================================================

function updateLangIndicator() {
  const subtitle = document.querySelector('#pt-title small');
  if (!subtitle) return;
  const labels = { en: 'English', hi: 'Hindi', auto: 'Hindi + English' };
  subtitle.textContent = `Whisper v3 - ${labels[languageMode]} - ${captureMode === 'tab+mic' ? 'All Participants' : 'Mic Only'}`;

  document.querySelectorAll('#pointtaker-sidebar .pt-lang-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.lang === languageMode);
  });
}

// ============================================================
//  LIVE NOTES POLLING (Groq API via background.js)
// ============================================================
function startNotesPolling() {
  stopNotesPolling();
  notesInterval = setInterval(fetchLiveNotes, 30_000);
}

function stopNotesPolling() {
  if (notesInterval) { clearInterval(notesInterval); notesInterval = null; }
}

function fetchLiveNotes() {
  if (!allSegments || allSegments.length < 3) return;
  chrome.runtime.sendMessage({ type: 'GENERATE_LIVE_NOTES' });
}

// ============================================================
//  SIDEBAR UI
// ============================================================
function createSidebar() {
  if (document.getElementById('pointtaker-sidebar')) {
    sidebarEl = document.getElementById('pointtaker-sidebar');
    return;
  }

  sidebarEl    = document.createElement('div');
  sidebarEl.id = 'pointtaker-sidebar';
  sidebarEl.innerHTML = `
    <div id="pt-header">
      <div id="pt-logo">PT</div>
      <div id="pt-title">
        <span>PointTaker</span>
        <small>Colab GPU - All Participants</small>
      </div>
      <div id="pt-lang-toggle">
        <button class="pt-lang-btn ${languageMode === 'en' ? 'active' : ''}" data-lang="en" title="English only">EN</button>
        <button class="pt-lang-btn ${languageMode === 'auto' ? 'active' : ''}" data-lang="auto" title="Hindi + English (Auto)">HI+EN</button>
        <button class="pt-lang-btn ${languageMode === 'hi' ? 'active' : ''}" data-lang="hi" title="Hindi only">HI</button>
      </div>
      <button id="pt-close" title="Close sidebar">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>

    <div id="pt-tabs">
      <button class="pt-tab active" data-tab="transcript">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>
        Transcript
      </button>
      <button class="pt-tab" data-tab="summary">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/></svg>
        AI Notes
      </button>
      <button class="pt-tab" data-tab="mypoints">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 20h9"/><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z"/></svg>
        My Points
      </button>
      <button class="pt-tab" data-tab="search">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        Search
      </button>
    </div>

    <div id="pt-recording-bar">
      <span id="pt-rec-dot"></span>
      <span id="pt-rec-text">Waiting to record...</span>
      <span id="pt-health" title="Connection health"></span>
      <span id="pt-capture-mode" title="Audio capture mode">--</span>
      <span id="pt-duration">0:00</span>
      <span id="pt-speaker-name" style="display:none"></span>
    </div>

    <div class="pt-panel active" id="panel-transcript">
      <div id="pt-transcript-list"></div>
      <div id="pt-interim" style="padding:8px 12px;color:#2563EB;font-style:italic;font-size:12px;min-height:20px"></div>
      <div id="pt-empty-msg">Start recording to capture all meeting participants</div>
    </div>

    <div class="pt-panel" id="panel-summary">
      <div id="pt-summary-content">
        <div class="pt-placeholder">AI notes will appear here automatically during recording.<br><br>Make sure your Colab backend is running.</div>
      </div>
      <div id="pt-notes-buttons" style="display:none">
        <button id="pt-download-md">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="vertical-align:middle;margin-right:4px"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          Download Notes
        </button>
      </div>
    </div>

    <div class="pt-panel" id="panel-mypoints">
      <div style="padding:12px">
        <div style="display:flex;gap:6px;margin-bottom:12px">
          <input id="pt-point-input" type="text" placeholder="Type your point, task or action item..."
            style="flex:1;padding:10px 12px;background:#F8FAFC;border:1px solid #E2E8F0;
                   border-radius:10px;color:#1E293B;font-size:12px;outline:none"/>
          <button id="pt-add-point"
            style="padding:10px 14px;background:#2563EB;color:white;border:none;border-radius:10px;
                   font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap">Add</button>
        </div>
        <div style="display:flex;gap:6px;margin-bottom:12px;flex-wrap:wrap">
          <button class="pt-point-quick" data-type="task" style="padding:4px 10px;border-radius:8px;font-size:10px;font-weight:600;border:1px solid #E2E8F0;background:#FFFFFF;color:#64748B;cursor:pointer">+ Task</button>
          <button class="pt-point-quick" data-type="action" style="padding:4px 10px;border-radius:8px;font-size:10px;font-weight:600;border:1px solid #E2E8F0;background:#FFFFFF;color:#64748B;cursor:pointer">+ Action Item</button>
          <button class="pt-point-quick" data-type="decision" style="padding:4px 10px;border-radius:8px;font-size:10px;font-weight:600;border:1px solid #E2E8F0;background:#FFFFFF;color:#64748B;cursor:pointer">+ Decision</button>
          <button class="pt-point-quick" data-type="note" style="padding:4px 10px;border-radius:8px;font-size:10px;font-weight:600;border:1px solid #E2E8F0;background:#FFFFFF;color:#64748B;cursor:pointer">+ Note</button>
        </div>
        <div id="pt-points-list"></div>
        <div id="pt-points-empty" style="padding:30px 20px;text-align:center;color:#94A3B8;font-size:13px">
          Add your own tasks, action items and notes here.<br>These are YOUR points — separate from the meeting transcript.
        </div>
      </div>
    </div>

    <div class="pt-panel" id="panel-search">
      <div style="padding:10px">
        <input id="pt-search-input" type="text" placeholder="Search transcript..."
          style="width:100%;padding:10px 12px;background:#F8FAFC;border:1px solid #E2E8F0;
                 border-radius:10px;color:#1E293B;font-size:12px;outline:none"/>
        <div style="display:flex;gap:6px;margin-top:8px">
          <button class="pt-filter-btn active" data-filter="all">All</button>
          <button class="pt-filter-btn" data-filter="hi">Hindi</button>
          <button class="pt-filter-btn" data-filter="en">English</button>
        </div>
        <div id="pt-search-results" style="margin-top:10px"></div>
      </div>
    </div>
  `;

  document.body.appendChild(sidebarEl);
  sidebarOpen = true;
  attachSidebarEvents();
}

function attachSidebarEvents() {
  // Close button
  const closeBtn = document.getElementById('pt-close');
  if (closeBtn) {
    const newBtn = closeBtn.cloneNode(true);
    closeBtn.parentNode.replaceChild(newBtn, closeBtn);
    newBtn.addEventListener('mousedown', (e) => {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      toggleSidebar(false);
    }, true);
    newBtn.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      toggleSidebar(false);
    }, true);
  }

  // Tab switching
  document.querySelectorAll('#pointtaker-sidebar .pt-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#pointtaker-sidebar .pt-tab').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('#pointtaker-sidebar .pt-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      const panel = document.getElementById('panel-' + btn.dataset.tab);
      if (panel) panel.classList.add('active');
    });
  });

  // Download button
  const dlBtn = document.getElementById('pt-download-md');
  if (dlBtn) dlBtn.addEventListener('click', downloadMarkdown);

  // Search
  const si = document.getElementById('pt-search-input');
  if (si) si.addEventListener('input', () => searchTranscript(si.value));

  // Search filters
  document.querySelectorAll('#pointtaker-sidebar .pt-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#pointtaker-sidebar .pt-filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const inp = document.getElementById('pt-search-input');
      if (inp) searchTranscript(inp.value);
    });
  });

  // Language toggle buttons
  document.querySelectorAll('#pointtaker-sidebar .pt-lang-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const newLang = btn.dataset.lang;
      if (newLang === languageMode) return;
      languageMode = newLang;
      chrome.storage.local.set({ ptLanguageMode: languageMode });
      document.querySelectorAll('#pointtaker-sidebar .pt-lang-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      updateLangIndicator();
      // Language change takes effect on next Whisper chunk (no restart needed unlike Web Speech API)
      console.log('PointTaker: Language changed to', languageMode, '(applies to next chunk)');
    });
  });

  // ── My Points: Add point button ──────────────────────────
  const addBtn = document.getElementById('pt-add-point');
  const pointInput = document.getElementById('pt-point-input');
  if (addBtn && pointInput) {
    const addPoint = (type) => {
      const text = pointInput.value.trim();
      if (!text) return;
      const point = {
        id: Date.now(),
        text,
        type: type || 'note',
        time: isRecording ? Math.floor((Date.now() - recordingStart) / 1000) : 0,
        created: new Date().toLocaleTimeString(),
      };
      myPoints.push(point);
      addPointToUI(point);
      pointInput.value = '';
      pointInput.focus();
    };

    addBtn.addEventListener('click', () => addPoint('note'));
    pointInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addPoint('note'); }
    });
  }

  // Quick type buttons
  document.querySelectorAll('#pointtaker-sidebar .pt-point-quick').forEach(btn => {
    btn.addEventListener('click', () => {
      const pointInput = document.getElementById('pt-point-input');
      if (pointInput) {
        const prefix = { task: 'TASK: ', action: 'ACTION: ', decision: 'DECISION: ', note: '' };
        pointInput.value = prefix[btn.dataset.type] || '';
        pointInput.focus();
      }
    });
  });
}

// ── Add point to My Points list ────────────────────────────
function addPointToUI(point) {
  const list = document.getElementById('pt-points-list');
  const empty = document.getElementById('pt-points-empty');
  if (!list) return;
  if (empty) empty.style.display = 'none';

  const typeColors = {
    task: { bg: '#EFF6FF', color: '#2563EB', label: 'TASK' },
    action: { bg: '#FEF3C7', color: '#D97706', label: 'ACTION' },
    decision: { bg: '#F0FDF4', color: '#16A34A', label: 'DECISION' },
    note: { bg: '#F8FAFC', color: '#64748B', label: 'NOTE' },
  };
  const tc = typeColors[point.type] || typeColors.note;

  const mm = Math.floor(point.time / 60);
  const ss = point.time % 60;

  const item = document.createElement('div');
  item.style.cssText = 'padding:10px 12px;background:#FFFFFF;border-radius:10px;border:1px solid #E2E8F0;margin-bottom:6px;display:flex;align-items:flex-start;gap:8px;animation:ptFadeIn 0.3s ease';
  item.innerHTML = `
    <span style="font-size:9px;font-weight:700;padding:2px 6px;border-radius:6px;background:${tc.bg};color:${tc.color};flex-shrink:0;margin-top:2px">${tc.label}</span>
    <div style="flex:1;min-width:0">
      <div style="font-size:12px;color:#1E293B;line-height:1.5">${point.text}</div>
      <div style="font-size:10px;color:#94A3B8;margin-top:2px">${point.created}${point.time ? ` - ${mm}:${String(ss).padStart(2,'0')}` : ''}</div>
    </div>
    <button onclick="this.parentElement.remove();document.getElementById('pt-points-list').children.length===0&&(document.getElementById('pt-points-empty').style.display='')" style="background:none;border:none;color:#CBD5E1;cursor:pointer;padding:2px;font-size:14px;line-height:1">&times;</button>
  `;

  item.style.opacity = '0';
  item.style.transform = 'translateY(6px)';
  list.insertBefore(item, list.firstChild);
  requestAnimationFrame(() => {
    item.style.transition = 'opacity 0.3s ease, transform 0.3s ease';
    item.style.opacity = '1';
    item.style.transform = 'translateY(0)';
  });
}

function toggleSidebar(forceOpen) {
  if (!sidebarEl || !document.body.contains(sidebarEl)) {
    createSidebar();
    return;
  }
  sidebarOpen = forceOpen !== undefined ? forceOpen : !sidebarOpen;
  if (sidebarOpen) {
    sidebarEl.classList.remove('pt-hidden');
  } else {
    sidebarEl.classList.add('pt-hidden');
  }
}

// ── Interim display ──────────────────────────────────────────
function updateInterimDisplay(text) {
  const el = document.getElementById('pt-interim');
  if (!el) return;
  if (text) {
    el.innerHTML = `<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:#2563EB;margin-right:6px;vertical-align:middle"></span>${text}`;
    el.style.opacity = '1';
  } else if (isRecording) {
    el.innerHTML = '<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:#2563EB;margin-right:6px;vertical-align:middle;animation:ptPulse 1.5s infinite"></span>Listening...';
    el.style.opacity = '0.7';
  } else {
    el.textContent = '';
    el.style.opacity = '0';
  }
}

// ── Add final segment to UI ─────────────────────────────────
function addSegmentToUI(seg) {
  if (!sidebarEl || !document.body.contains(sidebarEl)) createSidebar();
  if (!sidebarOpen) toggleSidebar(true);

  const list     = document.getElementById('pt-transcript-list');
  const emptyMsg = document.getElementById('pt-empty-msg');
  if (!list) return;

  if (emptyMsg) emptyMsg.style.display = 'none';

  // Update recording bar
  const recText = document.getElementById('pt-rec-text');
  const recDot  = document.getElementById('pt-rec-dot');
  const totalWords = allSegments.reduce((n, s) => n + s.text.split(' ').length, 0);
  if (recText) recText.textContent = `${totalWords} words - ${allSegments.length} segs`;
  if (recDot) recDot.classList.add('active');

  // Speaker name
  const spkEl = document.getElementById('pt-speaker-name');
  if (spkEl && seg.speaker) {
    spkEl.textContent = seg.speaker;
    spkEl.style.display = '';
  }

  const item = document.createElement('div');
  item.className = 'pt-segment';
  const isHi = seg.language === 'hi';
  const mm = Math.floor(seg.start / 60);
  const ss = Math.floor(seg.start % 60);

  const sourceLabel = seg.source === 'tab' ? 'Meeting' : 'You';

  item.innerHTML = `
    <div class="pt-seg-meta">
      <span class="pt-time">${mm}:${String(ss).padStart(2,'0')}</span>
      <span class="pt-speaker">${seg.speaker || sourceLabel}</span>
      <span class="pt-lang ${isHi ? 'lang-hi' : 'lang-en'}">${isHi ? 'HI' : 'EN'}</span>
      ${seg.source === 'tab' ? '<span style="font-size:9px;color:#2563EB;background:#EFF6FF;padding:1px 5px;border-radius:8px">TAB</span>' : ''}
    </div>
    <div class="pt-seg-text">${seg.text}</div>
  `;

  // Smooth entry animation
  item.style.opacity = '0';
  item.style.transform = 'translateY(8px)';
  list.appendChild(item);

  requestAnimationFrame(() => {
    item.style.transition = 'opacity 0.4s ease, transform 0.4s ease';
    item.style.opacity = '1';
    item.style.transform = 'translateY(0)';
  });

  // Smooth scroll to bottom
  list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
}

// ── Add slide to UI ──────────────────────────────────────────
// ── Show AI notes in sidebar ─────────────────────────────────
function showNotes(notes) {
  if (!sidebarEl || !document.body.contains(sidebarEl)) createSidebar();
  if (!sidebarOpen) toggleSidebar(true);

  const content = document.getElementById('pt-summary-content');
  const buttons = document.getElementById('pt-notes-buttons');
  if (!content) return;

  const kwHTML = (notes.keywords || [])
    .map(k => `<span class="pt-keyword-chip">${k}</span>`).join('') || '--';

  const actHTML = (notes.action_items || [])
    .map(a => `<div class="pt-action-item"><span class="pt-checkbox"></span><span>${a}</span></div>`)
    .join('') || '<span style="color:#555">None detected</span>';

  // Summary as bullet points
  const summaryArr = Array.isArray(notes.summary) ? notes.summary : [notes.summary || ''];
  const summaryHTML = summaryArr.filter(Boolean).length > 0
    ? `<ul class="pt-summary-bullets">${summaryArr.filter(Boolean).map(s => `<li>${s}</li>`).join('')}</ul>`
    : '--';

  content.innerHTML = `
    <div class="pt-notes-model">${notes.model || 'Groq'} - ${notes.total_words || 0} words</div>

    <div class="pt-notes-section">
      <div class="pt-notes-label">Summary</div>
      ${summaryHTML}
    </div>

    <div class="pt-notes-section">
      <div class="pt-notes-label">Keywords</div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px">${kwHTML}</div>
    </div>

    <div class="pt-notes-section">
      <div class="pt-notes-label">Action Items (${(notes.action_items || []).length})</div>
      ${actHTML}
    </div>

    <div class="pt-notes-section">
      <div class="pt-notes-label">People</div>
      <p>${(notes.people_mentioned || []).join(', ') || 'None'}</p>
    </div>

    <div class="pt-notes-section">
      <div class="pt-notes-label">Dates & Deadlines</div>
      <p>${(notes.dates_deadlines || []).join(', ') || 'None'}</p>
    </div>

    <div class="pt-notes-section">
      <div class="pt-notes-label">Decisions</div>
      <p>${(notes.decisions || []).join(', ') || 'None'}</p>
    </div>
  `;

  if (buttons) buttons.style.display = 'flex';
  window._ptNotes = notes;
}

// ── Search ───────────────────────────────────────────────────
function searchTranscript(query) {
  const results = document.getElementById('pt-search-results');
  if (!results) return;
  if (!query || query.length < 2) {
    results.innerHTML = '<div style="color:#555;font-size:12px;padding:8px">Type to search...</div>';
    return;
  }
  const activeFilter = document.querySelector('#pointtaker-sidebar .pt-filter-btn.active')?.dataset.filter || 'all';
  const q = query.toLowerCase();
  const matches = allSegments.filter(seg => {
    if (activeFilter !== 'all' && seg.language !== activeFilter) return false;
    return seg.text.toLowerCase().includes(q);
  });
  if (matches.length === 0) {
    results.innerHTML = '<div style="color:#555;font-size:12px;padding:8px">No results</div>';
    return;
  }
  results.innerHTML = matches.slice(0, 30).map(seg => {
    const mm = Math.floor(seg.start / 60);
    const ss = Math.floor(seg.start % 60);
    const hi = seg.text.replace(
      new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'),
      '<mark style="background:#4f46e5;color:#fff;border-radius:2px;padding:0 2px">$1</mark>'
    );
    return `<div class="pt-segment">
      <div class="pt-seg-meta">
        <span class="pt-time">${mm}:${String(ss).padStart(2,'0')}</span>
        <span class="pt-speaker">${seg.speaker || ''}</span>
        <span class="pt-lang ${seg.language==='hi'?'lang-hi':'lang-en'}">${seg.language==='hi'?'HI':'EN'}</span>
      </div>
      <div class="pt-seg-text">${hi}</div>
    </div>`;
  }).join('');
}

// ── Download ─────────────────────────────────────────────────
function downloadMarkdown() {
  const n = window._ptNotes;
  const transcriptLines = allSegments.map(s => {
    const mm = Math.floor(s.start / 60);
    const ss = Math.floor(s.start % 60);
    return `[${mm}:${String(ss).padStart(2,'0')}] ${s.speaker || 'Unknown'}: ${s.text}`;
  }).join('\n');

  // Summary as bullet points
  const summaryArr = n?.summary
    ? (Array.isArray(n.summary) ? n.summary : [n.summary])
    : ['--'];
  const summaryLines = summaryArr.map(s => `- ${s}`);

  const md = [
    '# PointTaker Meeting Notes',
    `**Generated:** ${new Date().toLocaleString()}`,
    `**Speakers:** ${[...knownSpeakers].join(', ') || 'Unknown'}`,
    `**Duration:** ${Math.floor((Date.now() - recordingStart) / 60000)} minutes`,
    `**Capture Mode:** ${captureMode === 'tab+mic' ? 'Tab + Mic (all participants)' : 'Mic only'}`,
    `**Language Mode:** ${languageMode === 'auto' ? 'Hindi + English' : languageMode === 'hi' ? 'Hindi' : 'English'}`,
    `**Transcription:** Groq Whisper large-v3`,
    '',
    '## Summary',
    ...summaryLines,
    '',
    '## Keywords', (n?.keywords || []).join(', '), '',
    '## Action Items', ...(n?.action_items || []).map(a => `- [ ] ${a}`),
    '', '## People', (n?.people_mentioned || []).join(', ') || 'None',
    '', '## Dates & Deadlines', (n?.dates_deadlines || []).join(', ') || 'None',
    '', '## Decisions', ...(n?.decisions || []).map(d => `- ${d}`),
    '', '## My Points',
    ...(myPoints.length > 0
      ? myPoints.map(p => `- **[${p.type.toUpperCase()}]** ${p.text} _(${p.created})_`)
      : ['No manual points added']),
    '', '## Full Transcript', '```', transcriptLines || 'No transcript', '```'
  ].join('\n');

  const a    = document.createElement('a');
  a.href     = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  a.download = `pointtaker_${Date.now()}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Keyboard shortcut Alt+P
document.addEventListener('keydown', e => {
  if (e.altKey && (e.key === 'p' || e.key === 'P')) {
    e.preventDefault();
    if (!sidebarEl || !document.body.contains(sidebarEl)) createSidebar();
    else toggleSidebar();
  }
});

// ============================================================
//  MESSAGE LISTENER
// ============================================================
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {

  if (msg.type === 'PING') {
    sendResponse({ ok: true, isRecording });
    return true;
  }

  if (msg.type === 'START_CAPTURE') {
    startCapture(msg.streamId).then(result => {
      sendResponse(result);
    }).catch(err => {
      sendResponse({ ok: false, error: err.message });
    });
    return true; // async
  }

  if (msg.type === 'STOP_CAPTURE') {
    stopCapture();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'TOGGLE_SIDEBAR') {
    if (!sidebarEl || !document.body.contains(sidebarEl)) createSidebar();
    else toggleSidebar();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'SHOW_NOTES') {
    showNotes(msg.notes);
    sendResponse({ ok: true });
    return true;
  }

  // ── Tab audio transcript from offscreen → background → here ──
  if (msg.type === 'OFFSCREEN_TRANSCRIPT') {
    const seg = msg.segment;
    if (!seg || !seg.text) { sendResponse({ ok: false }); return true; }

    // Dedup: tab audio includes user's voice too, skip if similar to recent mic segments
    const recentMicSegs = allSegments
      .filter(s => s.source !== 'tab')
      .slice(-5);
    const isDuplicate = recentMicSegs.some(recent => {
      return jaccardSimilarity(recent.text, seg.text) > 0.6;
    });

    if (!isDuplicate) {
      allSegments.push(seg);
      addSegmentToUI(seg);
      // Store in background (already stored by background.js, but update local stats)
      chrome.runtime.sendMessage(
        { type: 'TRANSCRIPT_SEGMENT', segment: seg },
        () => { void chrome.runtime.lastError; }
      );
    }
    sendResponse({ ok: true });
    return true;
  }
});

// ── Deduplication helper ──────────────────────────────────────
function jaccardSimilarity(text1, text2) {
  if (!text1 || !text2) return 0;
  const words1 = new Set(text1.toLowerCase().split(/\s+/).filter(w => w.length > 2));
  const words2 = new Set(text2.toLowerCase().split(/\s+/).filter(w => w.length > 2));
  const intersection = [...words1].filter(w => words2.has(w)).length;
  const union = new Set([...words1, ...words2]).size;
  return union === 0 ? 0 : intersection / union;
}
