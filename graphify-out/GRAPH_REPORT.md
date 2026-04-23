# Graph Report - .  (2026-04-15)

## Corpus Check
- 24 files · ~27,915 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 220 nodes · 326 edges · 23 communities detected
- Extraction: 87% EXTRACTED · 13% INFERRED · 0% AMBIGUOUS · INFERRED: 44 edges (avg confidence: 0.6)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]
- [[_COMMUNITY_Community 2|Community 2]]
- [[_COMMUNITY_Community 3|Community 3]]
- [[_COMMUNITY_Community 4|Community 4]]
- [[_COMMUNITY_Community 5|Community 5]]
- [[_COMMUNITY_Community 6|Community 6]]
- [[_COMMUNITY_Community 7|Community 7]]
- [[_COMMUNITY_Community 8|Community 8]]
- [[_COMMUNITY_Community 9|Community 9]]
- [[_COMMUNITY_Community 10|Community 10]]
- [[_COMMUNITY_Community 11|Community 11]]
- [[_COMMUNITY_Community 12|Community 12]]
- [[_COMMUNITY_Community 13|Community 13]]
- [[_COMMUNITY_Community 14|Community 14]]
- [[_COMMUNITY_Community 15|Community 15]]
- [[_COMMUNITY_Community 16|Community 16]]
- [[_COMMUNITY_Community 17|Community 17]]
- [[_COMMUNITY_Community 18|Community 18]]
- [[_COMMUNITY_Community 19|Community 19]]
- [[_COMMUNITY_Community 20|Community 20]]
- [[_COMMUNITY_Community 21|Community 21]]
- [[_COMMUNITY_Community 22|Community 22]]

## God Nodes (most connected - your core abstractions)
1. `BotSession` - 36 edges
2. `startCapture()` - 12 edges
3. `start_bot()` - 11 edges
4. `join_google_meet()` - 10 edges
5. `stopCapture()` - 9 edges
6. `broadcast()` - 6 edges
7. `drainWhisperQueue()` - 6 edges
8. `createSidebar()` - 6 edges
9. `start_audio_capture()` - 5 edges
10. `stop_bot()` - 5 edges

## Surprising Connections (you probably didn't know these)
- `Synchronous Groq call used by the bot's notes_fn callback.     Runs in a thread` --uses--> `BotSession`  [INFERRED]
  colab\PointTaker_Backend_v7.py → colab\meeting_bot.py
- `Start a PointTaker bot that joins the given Google Meet.      Returns immediat` --uses--> `BotSession`  [INFERRED]
  colab\PointTaker_Backend_v7.py → colab\meeting_bot.py
- `Stop the bot and return the final transcript + notes.` --uses--> `BotSession`  [INFERRED]
  colab\PointTaker_Backend_v7.py → colab\meeting_bot.py
- `System-level diagnostic for troubleshooting bot issues.` --uses--> `BotSession`  [INFERRED]
  colab\PointTaker_Backend_v7.py → colab\meeting_bot.py
- `Synchronous faster-whisper transcription.     Run in a ThreadPoolExecutor to av` --uses--> `BotSession`  [INFERRED]
  colab\PointTaker_Backend_v7.py → colab\meeting_bot.py

## Communities

### Community 0 - "Community 0"
Cohesion: 0.06
Nodes (42): BaseModel, BotSession, All mutable state for one PointTaker bot session., bot_debug(), bot_join(), bot_leave(), bot_list_sessions(), bot_status() (+34 more)

### Community 1 - "Community 1"
Cohesion: 0.11
Nodes (28): addSegmentToUI(), attachSidebarEvents(), createSidebar(), detectMeetParticipants(), downloadMarkdown(), drainWhisperQueue(), setupAudioCapture(), showNotes() (+20 more)

### Community 2 - "Community 2"
Cohesion: 0.11
Nodes (27): _best_capture_device(), BotError, broadcast(), _broadcast_error(), _broadcast_status(), cleanup_bot(), _click_join_button(), _collect_button_labels() (+19 more)

### Community 3 - "Community 3"
Cohesion: 0.09
Nodes (19): bot_debug(), bot_join(), bot_leave(), generate_notes(), _groq_configured(), _groq_notes(), _groq_notes_quick(), _groq_notes_sync() (+11 more)

### Community 4 - "Community 4"
Cohesion: 0.18
Nodes (10): NotesRequest, PointTaker Web Backend — FastAPI Speech-to-text via Groq Whisper API + AI Notes, Send a single file to Groq Whisper API., Split large file into 10-minute chunks and transcribe each., transcribe(), transcribe_large_file(), transcribe_single_file(), _transcribe_sync() (+2 more)

### Community 5 - "Community 5"
Cohesion: 0.22
Nodes (8): appendTranscript(), createOffscreen(), deleteMeeting(), getMeetings(), getTranscript(), openDB(), saveMeeting(), waitForOffscreenReady()

### Community 6 - "Community 6"
Cohesion: 0.33
Nodes (5): $(), checkBackendHealth(), setRecordingUI(), setStatus(), updateStats()

### Community 7 - "Community 7"
Cohesion: 0.47
Nodes (3): joinMeeting(), leaveMeeting(), readErrorMessage()

### Community 8 - "Community 8"
Cohesion: 0.67
Nodes (2): startCapture(), startRecorder()

### Community 9 - "Community 9"
Cohesion: 0.5
Nodes (0): 

### Community 10 - "Community 10"
Cohesion: 0.5
Nodes (2): MeetingBot(), useWebSocket()

### Community 11 - "Community 11"
Cohesion: 0.67
Nodes (0): 

### Community 12 - "Community 12"
Cohesion: 1.0
Nodes (0): 

### Community 13 - "Community 13"
Cohesion: 1.0
Nodes (0): 

### Community 14 - "Community 14"
Cohesion: 1.0
Nodes (0): 

### Community 15 - "Community 15"
Cohesion: 1.0
Nodes (0): 

### Community 16 - "Community 16"
Cohesion: 1.0
Nodes (0): 

### Community 17 - "Community 17"
Cohesion: 1.0
Nodes (0): 

### Community 18 - "Community 18"
Cohesion: 1.0
Nodes (0): 

### Community 19 - "Community 19"
Cohesion: 1.0
Nodes (0): 

### Community 20 - "Community 20"
Cohesion: 1.0
Nodes (0): 

### Community 21 - "Community 21"
Cohesion: 1.0
Nodes (0): 

### Community 22 - "Community 22"
Cohesion: 1.0
Nodes (0): 

## Knowledge Gaps
- **15 isolated node(s):** `BotError`, `Install every shared library Playwright's Chromium needs on a bare     Colab/Ubu`, `Run `playwright install-deps chromium` — Playwright's own dependency     install`, `All mutable state for one PointTaker bot session.`, `Start Xvfb on :99.  Returns the process handle or None.` (+10 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **Thin community `Community 12`** (2 nodes): `Loader()`, `Loader.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 13`** (2 nodes): `Navbar()`, `Navbar.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 14`** (2 nodes): `Dashboard()`, `Dashboard.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 15`** (2 nodes): `Login()`, `Login.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 16`** (2 nodes): `MeetingDetail()`, `MeetingDetail.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 17`** (2 nodes): `Signup()`, `Signup.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 18`** (2 nodes): `Upload()`, `Upload.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 19`** (1 nodes): `eslint.config.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 20`** (1 nodes): `vite.config.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 21`** (1 nodes): `main.jsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 22`** (1 nodes): `supabase.js`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `BotSession` connect `Community 0` to `Community 2`, `Community 3`, `Community 4`?**
  _High betweenness centrality (0.160) - this node is a cross-community bridge._
- **Why does `start_bot()` connect `Community 2` to `Community 0`, `Community 3`?**
  _High betweenness centrality (0.030) - this node is a cross-community bridge._
- **Are the 31 inferred relationships involving `BotSession` (e.g. with `NotesRequest` and `BotJoinRequest`) actually correct?**
  _`BotSession` has 31 INFERRED edges - model-reasoned connections that need verification._
- **Are the 2 inferred relationships involving `start_bot()` (e.g. with `bot_join()` and `bot_join()`) actually correct?**
  _`start_bot()` has 2 INFERRED edges - model-reasoned connections that need verification._
- **What connects `BotError`, `Install every shared library Playwright's Chromium needs on a bare     Colab/Ubu`, `Run `playwright install-deps chromium` — Playwright's own dependency     install` to the rest of the system?**
  _15 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.06 - nodes in this community are weakly interconnected._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.11 - nodes in this community are weakly interconnected._