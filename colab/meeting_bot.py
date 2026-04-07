# ============================================================
# meeting_bot.py — PointTaker Meeting Bot
#
# Joins Google Meet via Playwright, captures all audio via
# PulseAudio, transcribes with faster-whisper, streams
# results via WebSocket.
#
# USAGE: Imported by PointTaker_Backend_v6.py
# ============================================================

import os
import sys
import time
import wave
import struct
import re
import asyncio
import subprocess
import tempfile
import uuid
import json
from datetime import datetime

# ── Bot session state ─────────────────────────────────────────
class BotSession:
    """Holds state for one meeting bot session."""

    def __init__(self, session_id, meeting_url, title, transcribe_fn, notes_fn):
        self.session_id   = session_id
        self.meeting_url  = meeting_url
        self.title        = title or 'Untitled Meeting'
        self.state        = 'idle'       # idle | joining | recording | stopped | error
        self.start_time   = None
        self.segments     = []
        self.notes        = None
        self.error        = None
        self.word_count   = 0
        self.last_notes_words = 0

        # External functions (passed from backend)
        self._transcribe_fn = transcribe_fn
        self._notes_fn      = notes_fn

        # Internal
        self._browser      = None
        self._page         = None
        self._parec_proc   = None
        self._xvfb_proc    = None
        self._pulse_proc   = None
        self._audio_task   = None
        self._stop_event   = asyncio.Event()
        self._ws_clients   = set()  # WebSocket connections for this session
        self._segment_counter = 0

    @property
    def duration(self):
        if not self.start_time:
            return 0
        return int(time.time() - self.start_time)

    def to_dict(self, include_data=False):
        d = {
            'session_id':     self.session_id,
            'state':          self.state,
            'title':          self.title,
            'meeting_url':    self.meeting_url,
            'duration':       self.duration,
            'segments_count': len(self.segments),
            'word_count':     self.word_count,
            'error':          self.error,
        }
        # Always include segments and notes for polling-based clients
        d['segments'] = self.segments
        d['notes'] = self.notes
        return d


# ── System setup (Xvfb + PulseAudio) ─────────────────────────
def setup_virtual_display():
    """Start Xvfb virtual display on :99."""
    os.environ['DISPLAY'] = ':99'
    try:
        proc = subprocess.Popen(
            ['Xvfb', ':99', '-screen', '0', '1280x720x24', '-nolisten', 'tcp'],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        time.sleep(1)
        print('  [bot] Xvfb started on :99')
        return proc
    except FileNotFoundError:
        print('  [bot] Xvfb not found — install with: apt-get install -y xvfb')
        return None


def setup_pulseaudio():
    """Start PulseAudio daemon with virtual sink."""
    try:
        # Kill existing pulse
        subprocess.run(['pulseaudio', '--kill'], capture_output=True, timeout=5)
        time.sleep(0.5)
    except Exception:
        pass

    try:
        proc = subprocess.Popen(
            ['pulseaudio', '--start', '--exit-idle-time=-1',
             '--load=module-virtual-sink sink_name=meetaudio'],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        time.sleep(1)

        # Set default sink
        subprocess.run(
            ['pactl', 'set-default-sink', 'meetaudio'],
            capture_output=True, timeout=5,
        )
        print('  [bot] PulseAudio started with virtual sink "meetaudio"')
        return proc
    except FileNotFoundError:
        print('  [bot] PulseAudio not found — install with: apt-get install -y pulseaudio')
        return None


# ── Join Google Meet ──────────────────────────────────────────
async def join_google_meet(session: BotSession):
    """Launch Playwright Chromium and join a Google Meet."""
    from playwright.async_api import async_playwright

    session.state = 'joining'
    await broadcast(session, 'status', {'state': 'joining', 'message': 'Launching browser...'})

    print(f'  [bot] DISPLAY={os.environ.get("DISPLAY", "NOT SET")}')
    print(f'  [bot] Starting Playwright...')

    pw = await async_playwright().start()

    try:
        browser = await pw.chromium.launch(
            headless=False,  # Need headed for audio to work with PulseAudio
            args=[
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-blink-features=AutomationControlled',
                '--use-fake-ui-for-media-stream',
                '--use-fake-device-for-media-stream',
                '--disable-web-security',
                '--disable-features=IsolateOrigins,site-per-process',
                '--disable-site-isolation-trials',
                '--autoplay-policy=no-user-gesture-required',
                '--disable-infobars',
                '--disable-extensions',
                '--no-first-run',
                '--no-default-browser-check',
                f'--window-size=1280,720',
            ],
        )
        print('  [bot] Browser launched successfully')
    except Exception as e:
        session.state = 'error'
        session.error = f'Browser launch failed: {str(e)}'
        await broadcast(session, 'status', {'state': 'error', 'message': session.error})
        print(f'  [bot] Browser launch error: {e}')
        return False

    # Use a realistic Chrome user agent (Chrome 131 on Linux, Jan 2026)
    context = await browser.new_context(
        viewport={'width': 1280, 'height': 720},
        user_agent='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        permissions=['microphone', 'camera'],
    )

    page = await context.new_page()
    session._browser = browser
    session._page = page

    # ── Stealth: hide automation detection ────────────────────
    await page.add_init_script("""
        // Remove webdriver flag
        Object.defineProperty(navigator, 'webdriver', { get: () => false });
        // Fake plugins (real Chrome has plugins)
        Object.defineProperty(navigator, 'plugins', {
            get: () => [1, 2, 3, 4, 5],
        });
        // Fake languages
        Object.defineProperty(navigator, 'languages', {
            get: () => ['en-US', 'en'],
        });
        // Remove automation-related properties
        delete window.cdc_adoQpoasnfa76pfcZLmcfl_Array;
        delete window.cdc_adoQpoasnfa76pfcZLmcfl_Promise;
        delete window.cdc_adoQpoasnfa76pfcZLmcfl_Symbol;
    """)

    await broadcast(session, 'status', {'state': 'joining', 'message': 'Opening Google Meet...'})

    try:
        # Navigate to Meet
        await broadcast(session, 'status', {'state': 'joining', 'message': 'Loading meeting page...'})
        await page.goto(session.meeting_url, wait_until='domcontentloaded', timeout=45000)
        print('  [bot] Page loaded, waiting for meeting UI...')

        # Basic diagnostics for flaky Meet UI states (redirects, account prompts, etc.)
        try:
            page_title = await page.title()
            print(f'  [bot] URL after load: {page.url}')
            print(f'  [bot] Title after load: {page_title}')
        except Exception:
            pass

        if 'meet.google.com' not in (page.url or ''):
            session.state = 'error'
            session.error = f'Unexpected redirect before join flow: {page.url}'
            await broadcast(session, 'status', {'state': 'error', 'message': session.error})
            print(f'  [bot] {session.error}')
            return False

        # Wait for page to fully render
        await page.wait_for_load_state('networkidle', timeout=20000)
        await asyncio.sleep(4)

        # Save debug screenshot
        try:
            await page.screenshot(path='/tmp/bot_step1_loaded.png')
            print('  [bot] Screenshot saved: /tmp/bot_step1_loaded.png')
        except Exception:
            pass

        # Wait for meeting interface to appear (try multiple selectors)
        meeting_ui_found = False
        ui_selectors = [
            'button[aria-label*="Join"]',
            'button[aria-label*="join"]',
            'button[aria-label*="Ask"]',
            '[role="button"][aria-label*="Join" i]',
            '[role="button"][aria-label*="Ask" i]',
            '[role="button"]',
            '[data-button-id]',
            'div[data-meeting-title]',
            'input[aria-label*="name" i]',
            'input[placeholder*="name" i]',
        ]
        for sel in ui_selectors:
            try:
                await page.wait_for_selector(sel, timeout=5000)
                meeting_ui_found = True
                print(f'  [bot] Meeting UI detected via: {sel}')
                break
            except Exception:
                continue

        if not meeting_ui_found:
            print('  [bot] No meeting UI selector found, collecting diagnostics...')
            try:
                body_text = (await page.locator('body').inner_text())[:1200]
                print(f'  [bot] Page text preview: {body_text!r}')
            except Exception:
                pass
            try:
                await page.screenshot(path='/tmp/bot_step1b_no_ui.png', full_page=True)
                print('  [bot] Screenshot saved: /tmp/bot_step1b_no_ui.png')
            except Exception:
                pass
            await asyncio.sleep(3)

        # ── Dismiss any "Got it" / cookie / consent dialogs ───
        for dismiss_text in ['Got it', 'Dismiss', 'Accept', 'OK']:
            try:
                dismiss_btn = page.locator(f'button:has-text("{dismiss_text}")')
                if await dismiss_btn.count() > 0:
                    await dismiss_btn.first.click()
                    print(f'  [bot] Dismissed dialog: {dismiss_text}')
                    await asyncio.sleep(0.5)
            except Exception:
                pass

        # ── Turn off camera and mic before joining ────────────
        cam_selectors = [
            '[data-is-muted="false"][aria-label*="camera" i]',
            'button[aria-label*="Turn off camera" i]',
            'button[aria-label*="camera" i][data-is-muted="false"]',
        ]
        for sel in cam_selectors:
            try:
                cam_btn = page.locator(sel)
                if await cam_btn.count() > 0:
                    await cam_btn.first.click()
                    print('  [bot] Camera turned off')
                    await asyncio.sleep(0.5)
                    break
            except Exception:
                pass

        mic_selectors = [
            '[data-is-muted="false"][aria-label*="microphone" i]',
            'button[aria-label*="Turn off microphone" i]',
            'button[aria-label*="microphone" i][data-is-muted="false"]',
        ]
        for sel in mic_selectors:
            try:
                mic_btn = page.locator(sel)
                if await mic_btn.count() > 0:
                    await mic_btn.first.click()
                    print('  [bot] Microphone turned off')
                    await asyncio.sleep(0.5)
                    break
            except Exception:
                pass

        # ── Enter bot name ────────────────────────────────────
        name_selectors = [
            'input[aria-label="Your name"]',
            'input[aria-label*="name" i]',
            'input[placeholder*="name" i]',
            'input[type="text"]',
        ]
        for sel in name_selectors:
            try:
                name_input = page.locator(sel)
                if await name_input.count() > 0:
                    await name_input.first.clear()
                    await name_input.first.fill('PointTaker Bot')
                    print(f'  [bot] Name entered via: {sel}')
                    await asyncio.sleep(0.5)
                    break
            except Exception:
                pass

        # Save pre-join screenshot
        try:
            await page.screenshot(path='/tmp/bot_step2_prejoin.png')
            print('  [bot] Screenshot saved: /tmp/bot_step2_prejoin.png')
        except Exception:
            pass

        # ── Click "Ask to join" or "Join now" ─────────────────
        joined = False
        print('  [bot] Looking for join button...')
        await broadcast(session, 'status', {'state': 'joining', 'message': 'Looking for join button...'})

        join_text_re = re.compile(r'(join now|ask to join|request to join|join the meeting|join)', re.I)

        async def click_request_control(locator, label):
            try:
                if await locator.count() == 0:
                    return False
                target = locator.first
                try:
                    await target.scroll_into_view_if_needed()
                except Exception:
                    pass
                try:
                    await target.hover()
                except Exception:
                    pass
                try:
                    await target.click(force=True, timeout=4000)
                except Exception:
                    await target.click(timeout=4000)
                print(f'  [bot] Clicked join request control: {label}')
                return True
            except Exception as e:
                print(f'  [bot] Click failed for {label}: {e}')
                return False

        # Strategy 1: role-based lookup (robust against markup changes)
        try:
            role_btn = page.get_by_role('button', name=join_text_re)
            if await click_request_control(role_btn, 'role=button name regex'):
                joined = True
        except Exception:
            pass

        # Strategy 2: scan generic button-like controls
        if not joined:
            try:
                controls = await page.locator('button, [role="button"]').all()
                for btn in controls[:120]:
                    txt = (await btn.inner_text() or '').strip()
                    aria = (await btn.get_attribute('aria-label') or '').strip()
                    if join_text_re.search(txt) or join_text_re.search(aria):
                        if await click_request_control(btn, f'text={txt!r} aria={aria!r}'):
                            joined = True
                            break
            except Exception as e:
                print(f'  [bot] Button scan failed: {e}')

        # Strategy 3: explicit text locators for split nodes / nested spans
        if not joined:
            for text in ['Ask to join', 'Request to join', 'Join now', 'Join the meeting']:
                try:
                    locators = [
                        page.get_by_text(text, exact=False),
                        page.locator(f'button:has-text("{text}")'),
                        page.locator(f'[role="button"]:has-text("{text}")'),
                    ]
                    for idx, locator in enumerate(locators):
                        if await click_request_control(locator, f'{text} / variant {idx + 1}'):
                            joined = True
                            break
                    if joined:
                        break
                except Exception:
                    pass

        # Strategy 4: keyboard fallback if the join control was not matched
        if not joined:
            print('  [bot] No join button found, trying Enter key...')
            try:
                name_input = page.locator('input[aria-label*="name" i], input[placeholder*="name" i], input[type="text"]').first
                if await name_input.count() > 0:
                    await name_input.click()
                await page.keyboard.press('Enter')
                await asyncio.sleep(1)
                await page.keyboard.press('Enter')
                print('  [bot] Pressed Enter key (fallback)')
            except Exception:
                pass

        # Save post-join screenshot
        try:
            await page.screenshot(path='/tmp/bot_step3_postjoin.png')
            print('  [bot] Screenshot saved: /tmp/bot_step3_postjoin.png')
        except Exception:
            pass

        if not joined:
            print('  [bot] WARNING: Could not find join button. May need manual admit.')
            try:
                candidates = []
                for btn in await page.locator('button, [role="button"]').all():
                    txt = (await btn.inner_text() or '').strip()
                    aria = (await btn.get_attribute('aria-label') or '').strip()
                    label = txt or aria
                    if label and label not in candidates:
                        candidates.append(label)
                    if len(candidates) >= 20:
                        break
                print(f'  [bot] Visible button labels sample: {candidates}')
            except Exception:
                pass

        # If the click happened, confirm the request was actually submitted.
        if joined:
            try:
                await asyncio.sleep(2)
                body_text = (await page.locator('body').inner_text()).lower()
                request_markers = [
                    'request sent',
                    'asking to join',
                    'waiting for host',
                    'you will be let in',
                    'lobby',
                    'the host will let you in',
                ]
                if not any(marker in body_text for marker in request_markers):
                    print('  [bot] Join control clicked, but request confirmation text was not found yet.')
                else:
                    print('  [bot] Join request appears to be submitted / waiting in lobby.')
            except Exception:
                pass

        # Verify meeting admission before moving to recording.
        await broadcast(session, 'status', {'state': 'joining', 'message': 'Waiting for meeting admission...'})
        admitted = False
        denied_msg = None

        joined_indicators = [
            'button[aria-label*="Leave call" i]',
            'button[aria-label*="End call" i]',
            '[data-tooltip*="Leave call" i]',
        ]
        denied_patterns = [
            'you can\'t join this call',
            'cannot join this call',
            'meeting is full',
            'access denied',
            'you were removed from the meeting',
        ]

        for _ in range(45):  # ~90 seconds max wait
            for sel in joined_indicators:
                try:
                    if await page.locator(sel).count() > 0:
                        admitted = True
                        break
                except Exception:
                    pass
            if admitted:
                break

            try:
                body_text = (await page.locator('body').inner_text()).lower()
                if any(p in body_text for p in denied_patterns):
                    denied_msg = 'Google Meet denied guest access. Host must allow external participants or admit the bot.'
                    break
            except Exception:
                pass

            await asyncio.sleep(2)

        if denied_msg:
            session.state = 'error'
            session.error = denied_msg
            await broadcast(session, 'status', {'state': 'error', 'message': denied_msg})
            print(f'  [bot] Join denied: {denied_msg}')
            return False

        if not admitted:
            session.state = 'error'
            session.error = 'Timed out waiting for meeting admission. Keep the meeting open and admit the bot from lobby.'
            await broadcast(session, 'status', {'state': 'error', 'message': session.error})
            print('  [bogit t] Join timeout: bot was not admitted to the meeting')
            return False

        print('  [bot] Bot admitted to meeting')

        session.state = 'recording'
        session.start_time = time.time()
        await broadcast(session, 'status', {
            'state': 'recording',
            'message': 'Bot joined the meeting! Recording...',
        })
        print(f'  [bot] Joined meeting: {session.meeting_url}')

        return True

    except Exception as e:
        session.state = 'error'
        session.error = str(e)
        await broadcast(session, 'status', {'state': 'error', 'message': str(e)})
        print(f'  [bot] Failed to join: {e}')
        return False


# ── Audio Capture Loop ────────────────────────────────────────
async def start_audio_capture(session: BotSession, chunk_seconds=10):
    """Capture audio from PulseAudio monitor sink in chunks."""
    SAMPLE_RATE = 16000
    CHANNELS    = 1
    SAMPLE_WIDTH = 2  # 16-bit

    chunk_samples = SAMPLE_RATE * chunk_seconds * CHANNELS

    print(f'  [bot] Starting audio capture (chunk={chunk_seconds}s)')
    
    # Diagnostic: Check PulseAudio devices
    try:
        result = subprocess.run(['pactl', 'list', 'sinks'], 
                              capture_output=True, text=True, timeout=5)
        if 'meetaudio' in result.stdout:
            print('  [bot] ✅ PulseAudio sink "meetaudio" found')
        else:
            print('  [bot] ⚠️  PulseAudio sink "meetaudio" NOT found!')
            print(f'  [bot] Available sinks:\n{result.stdout[:500]}')
    except Exception as e:
        print(f'  [bot] ⚠️  Could not list PulseAudio sinks: {e}')
    
    await broadcast(session, 'status', {
        'state': 'recording',
        'message': f'Capturing audio ({chunk_seconds}s chunks)...',
    })

    while not session._stop_event.is_set():
        try:
            # Record chunk using parec (PulseAudio record)
            tmp_raw = tempfile.mktemp(suffix='.raw')
            tmp_wav = tempfile.mktemp(suffix='.wav')

            print(f'  [bot] Recording chunk to {tmp_raw}...')

            raw_file = open(tmp_raw, 'wb')
            proc = None
            session._parec_proc = None
            try:
                proc = await asyncio.create_subprocess_exec(
                    'parec',
                    '--rate', str(SAMPLE_RATE),
                    '--channels', str(CHANNELS),
                    '--format', 's16le',
                    '--device', 'meetaudio.monitor',
                    stdout=raw_file,
                    stderr=asyncio.subprocess.PIPE,
                )
                session._parec_proc = proc

                # Record for the requested chunk length, unless the bot is asked to stop.
                try:
                    await asyncio.wait_for(
                        session._stop_event.wait(),
                        timeout=chunk_seconds
                    )
                except asyncio.TimeoutError:
                    pass

                # parec may already have exited cleanly; terminate only if still running.
                if proc.returncode is None:
                    try:
                        proc.terminate()
                    except ProcessLookupError:
                        pass

                try:
                    await asyncio.wait_for(proc.wait(), timeout=3)
                except asyncio.TimeoutError:
                    try:
                        proc.kill()
                    except ProcessLookupError:
                        pass
                    await proc.wait()
            finally:
                raw_file.close()
                session._parec_proc = None

            await asyncio.sleep(0.1)

            # Check parec stderr for errors
            if proc and proc.returncode is not None and proc.returncode != 0:
                try:
                    stderr = await asyncio.wait_for(proc.stderr.read(), timeout=1)
                    if stderr:
                        err_msg = stderr.decode('utf-8', errors='replace')[:200]
                        print(f'  [bot] parec error: {err_msg}')
                except:
                    pass

            # Check if file has data
            if not os.path.exists(tmp_raw) or os.path.getsize(tmp_raw) < 1000:
                for f in [tmp_raw, tmp_wav]:
                    try: os.unlink(f)
                    except: pass
                continue

            # Convert raw PCM to WAV
            try:
                raw_data = open(tmp_raw, 'rb').read()
                with wave.open(tmp_wav, 'wb') as wf:
                    wf.setnchannels(CHANNELS)
                    wf.setsampwidth(SAMPLE_WIDTH)
                    wf.setframerate(SAMPLE_RATE)
                    wf.writeframes(raw_data)
            except Exception as e:
                print(f'  [bot] WAV conversion error: {e}')
                for f in [tmp_raw, tmp_wav]:
                    try: os.unlink(f)
                    except: pass
                continue

            # Transcribe using faster-whisper (via the passed function)
            try:
                segments = await asyncio.get_event_loop().run_in_executor(
                    None, session._transcribe_fn, tmp_wav
                )

                for seg in segments:
                    seg['segment_id'] = session._segment_counter
                    seg['speaker'] = 'Meeting Audio'
                    session._segment_counter += 1
                    session.segments.append(seg)
                    session.word_count += len(seg.get('text', '').split())

                    # Broadcast segment to WebSocket clients
                    await broadcast(session, 'segment', seg)

                if segments:
                    print(f'  [bot] Transcribed: {len(segments)} segments, {session.word_count} total words')

                # Generate notes every 50 new words
                new_words = session.word_count - session.last_notes_words
                if new_words >= 50 and session._notes_fn:
                    try:
                        full_text = ' '.join(s['text'] for s in session.segments)
                        notes = await asyncio.get_event_loop().run_in_executor(
                            None, session._notes_fn, full_text, session.segments
                        )
                        if notes:
                            session.notes = notes
                            session.last_notes_words = session.word_count
                            await broadcast(session, 'notes', notes)
                            print(f'  [bot] Notes generated ({len(notes.get("action_items", []))} actions)')
                    except Exception as e:
                        print(f'  [bot] Notes error: {e}')

            except Exception as e:
                print(f'  [bot] Transcription error: {e}')
            finally:
                for f in [tmp_raw, tmp_wav]:
                    try: os.unlink(f)
                    except: pass

        except asyncio.CancelledError:
            break
        except Exception as e:
            print(f'  [bot] Audio capture error: {type(e).__name__}: {str(e)[:100]}')
            await asyncio.sleep(1)

    print('  [bot] Audio capture stopped')


# ── WebSocket Broadcast ───────────────────────────────────────
async def broadcast(session: BotSession, msg_type: str, data: dict):
    """Send a message to all WebSocket clients of this session."""
    message = json.dumps({'type': msg_type, 'data': data})
    dead = set()
    for ws in session._ws_clients:
        try:
            await ws.send_text(message)
        except Exception:
            dead.add(ws)
    session._ws_clients -= dead


# ── Start Bot ─────────────────────────────────────────────────
async def start_bot(session: BotSession):
    """Full bot lifecycle: setup → join → capture → stop."""
    try:
        # Setup virtual display and audio
        session._xvfb_proc = setup_virtual_display()
        session._pulse_proc = setup_pulseaudio()

        if not session._xvfb_proc or not session._pulse_proc:
            session.state = 'error'
            session.error = 'Failed to setup Xvfb or PulseAudio'
            await broadcast(session, 'status', {'state': 'error', 'message': session.error})
            return

        # Join Google Meet
        success = await join_google_meet(session)
        if not success:
            return

        # Start audio capture loop
        session._audio_task = asyncio.create_task(start_audio_capture(session))
        await session._audio_task

    except asyncio.CancelledError:
        print('  [bot] Bot task cancelled')
    except Exception as e:
        session.state = 'error'
        session.error = str(e)
        print(f'  [bot] Bot error: {e}')
    finally:
        await cleanup_bot(session)


async def cleanup_bot(session: BotSession):
    """Clean up all bot resources."""
    session.state = 'stopped'

    # Stop audio capture
    session._stop_event.set()
    if session._audio_task and not session._audio_task.done():
        session._audio_task.cancel()

    # Close browser
    try:
        if session._browser:
            await session._browser.close()
    except Exception:
        pass

    # Kill processes
    for proc in [session._xvfb_proc, session._pulse_proc, session._parec_proc]:
        try:
            if proc and proc.poll() is None:
                proc.terminate()
        except Exception:
            pass

    await broadcast(session, 'status', {
        'state': 'stopped',
        'message': 'Bot left the meeting',
        'duration': session.duration,
        'segments_count': len(session.segments),
    })

    print(f'  [bot] Cleanup complete. {len(session.segments)} segments, {session.word_count} words')


# ── Stop Bot ──────────────────────────────────────────────────
async def stop_bot(session: BotSession):
    """Gracefully stop the bot."""
    session._stop_event.set()
    await asyncio.sleep(2)
    await cleanup_bot(session)
    return {
        'session_id':  session.session_id,
        'title':       session.title,
        'duration':    session.duration,
        'segments':    session.segments,
        'notes':       session.notes,
        'word_count':  session.word_count,
    }
