// ============================================================
// offscreen.js — PointTaker v7.3
//
// Captures tab audio using getDisplayMedia (most reliable in MV3).
// This captures ALL audio playing in the tab — all meeting
// participants, not just your mic.
// Records 10-second chunks → sends to background.js → Colab.
// ============================================================

let mediaRecorder   = null;
let tabStream       = null;
let audioContext     = null;
let chunkTimer      = null;
let audioChunks     = [];
let isCapturing     = false;

const CHUNK_DURATION_MS = 10000; // 10s chunks for faster feedback

// ── Message listener from background.js ─────────────────────
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {

  if (msg.type === 'START_TAB_CAPTURE') {
    startCapture(msg.streamId)
      .then(ok => sendResponse({ ok }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'STOP_TAB_CAPTURE') {
    stopCapture();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'PING') {
    sendResponse({ ok: true, capturing: isCapturing });
    return true;
  }
});

// ============================================================
//  TAB AUDIO CAPTURE — tries multiple methods
// ============================================================

async function startCapture(streamId) {
  if (isCapturing) {
    console.log('Offscreen: Already capturing');
    return true;
  }

  // Method 1: Use streamId from tabCapture (if provided and valid)
  if (streamId) {
    try {
      tabStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          mandatory: {
            chromeMediaSource: 'tab',
            chromeMediaSourceId: streamId,
          }
        }
      });
      console.log('Offscreen: Tab audio via streamId ✓');
    } catch (e) {
      console.warn('Offscreen: streamId method failed:', e.message);
      tabStream = null;
    }
  }

  // Method 2: getDisplayMedia with preferCurrentTab (fallback)
  if (!tabStream) {
    try {
      tabStream = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: false,  // audio only
      });
      console.log('Offscreen: Tab audio via getDisplayMedia ✓');
    } catch (e) {
      console.warn('Offscreen: getDisplayMedia failed:', e.message);
    }
  }

  // Method 3: getDisplayMedia with video (some browsers require it)
  if (!tabStream) {
    try {
      tabStream = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: { width: 1, height: 1 },  // minimal video
      });
      // Remove video track — we only need audio
      tabStream.getVideoTracks().forEach(t => t.stop());
      console.log('Offscreen: Tab audio via getDisplayMedia+video ✓');
    } catch (e) {
      console.error('Offscreen: All capture methods failed:', e.message);
      throw new Error('Cannot capture tab audio. Please allow screen sharing when prompted.');
    }
  }

  // Check we have audio tracks
  const audioTracks = tabStream.getAudioTracks();
  if (audioTracks.length === 0) {
    throw new Error('No audio tracks in captured stream');
  }
  console.log('Offscreen: Audio tracks:', audioTracks.length, audioTracks[0].label);

  // Start recording
  isCapturing = true;
  startRecorder();
  return true;
}

function startRecorder() {
  audioChunks = [];

  mediaRecorder = new MediaRecorder(tabStream, {
    mimeType: 'audio/webm;codecs=opus',
  });

  mediaRecorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      audioChunks.push(event.data);
    }
  };

  mediaRecorder.onstop = async () => {
    if (audioChunks.length > 0) {
      const blob = new Blob(audioChunks, { type: 'audio/webm' });
      audioChunks = [];

      if (blob.size > 1000) {
        try {
          const buffer = await blob.arrayBuffer();
          chrome.runtime.sendMessage({
            type: 'AUDIO_CHUNK',
            audio: Array.from(new Uint8Array(buffer)),
            mimeType: 'audio/webm',
            source: 'tab',
          }, () => { void chrome.runtime.lastError; });
          console.log('Offscreen: Sent chunk', (blob.size / 1024).toFixed(1), 'KB');
        } catch (e) {
          console.error('Offscreen: Failed to send chunk:', e.message);
        }
      }
    }
  };

  mediaRecorder.start();
  console.log('Offscreen: Recording started (10s chunks)');

  chunkTimer = setInterval(() => {
    if (mediaRecorder && mediaRecorder.state === 'recording' && isCapturing) {
      mediaRecorder.stop();
      setTimeout(() => {
        if (isCapturing && tabStream && tabStream.active) {
          startRecorder();
        }
      }, 100);
    }
  }, CHUNK_DURATION_MS);
}

function stopCapture() {
  isCapturing = false;

  if (chunkTimer) {
    clearInterval(chunkTimer);
    chunkTimer = null;
  }

  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch (_) {}
  }
  mediaRecorder = null;

  if (tabStream) {
    tabStream.getTracks().forEach(t => t.stop());
    tabStream = null;
  }

  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }

  audioChunks = [];
  console.log('Offscreen: Capture stopped');
}
