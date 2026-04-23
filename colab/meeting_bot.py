# ============================================================
# meeting_bot.py  ·  PointTaker Meeting Bot  ·  v9.0
#
# KEY CHANGES in v9.0:
#   1. GOOGLE LOGIN: Bot logs into Google before joining Meet
#      so it appears as a real user (not a guest) and can join
#      without host admission. Set BOT_EMAIL / BOT_PASSWORD below.
#   2. LOGIN FALLBACK: If login fails, bot still attempts to join
#      as guest with "Ask to join" flow.
#   3. All v8 fixes retained (join button, admission detection, etc.)
# ============================================================

from __future__ import annotations

import asyncio
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import wave
from datetime import datetime
from typing import Callable, Optional, Set


# ═══════════════════════════════════════════════════════════════
#  STEP 0 — Install system dependencies at import time
# ═══════════════════════════════════════════════════════════════
def install_chromium_deps() -> None:
    pkgs = [
        'libatk1.0-0', 'libatk-bridge2.0-0',
        'libgtk-3-0', 'libgdk-pixbuf2.0-0',
        'libgbm1', 'libgl1-mesa-glx', 'libgl1', 'libdrm2',
        'xvfb', 'x11-utils',
        'libxcomposite1', 'libxdamage1', 'libxfixes3',
        'libxrandr2', 'libxss1', 'libxtst6', 'libxkbcommon0',
        'pulseaudio', 'pulseaudio-utils', 'libasound2',
        'libnss3', 'libnspr4',
        'fonts-liberation', 'fonts-noto',
        'libpangocairo-1.0-0', 'libpango-1.0-0', 'libcairo2',
        'libcups2',
    ]
    print('  [bot] 📦 Installing Chromium system dependencies…')
    try:
        subprocess.run(['apt-get', 'update', '-qq'], capture_output=True, timeout=60)
        result = subprocess.run(
            ['apt-get', 'install', '-y', '--no-install-recommends', *pkgs],
            capture_output=True, text=True, timeout=300,
        )
        if result.returncode == 0:
            print('  [bot] ✅ System dependencies installed')
        else:
            print(f'  [bot] ⚠️  apt-get warnings:\n       {result.stderr[-500:]}')
    except Exception as exc:
        print(f'  [bot] ⚠️  Dependency install error: {exc}')


def install_playwright_deps() -> None:
    print('  [bot] 📦 Running playwright install-deps chromium…')
    try:
        r = subprocess.run(
            [sys.executable, '-m', 'playwright', 'install-deps', 'chromium'],
            capture_output=True, text=True, timeout=300,
        )
        if r.returncode == 0:
            print('  [bot] ✅ playwright install-deps done')
        else:
            print(f'  [bot] ⚠️  playwright install-deps stderr: {r.stderr[-400:]}')
    except Exception as exc:
        print(f'  [bot] ⚠️  playwright install-deps error: {exc}')


install_chromium_deps()
install_playwright_deps()


# ═══════════════════════════════════════════════════════════════
#  BOT GOOGLE ACCOUNT CREDENTIALS
#  Set your bot Gmail and App Password here.
#  Get App Password from: myaccount.google.com/apppasswords
# ═══════════════════════════════════════════════════════════════
BOT_EMAIL    = 'jatinkavani877@gmail.com'   # ← your bot Gmail
BOT_PASSWORD = 'gzqa qryx gvba wvpp'  # ← replace after revoking old one


# ═══════════════════════════════════════════════════════════════
#  Error catalogue
# ═══════════════════════════════════════════════════════════════
class BotError:
    XVFB_MISSING       = ('XVFB_MISSING',       'Xvfb not found.')
    PULSE_MISSING      = ('PULSE_MISSING',       'PulseAudio not found.')
    BROWSER_LAUNCH     = ('BROWSER_LAUNCH',      'Chromium failed to launch. Check /tmp/pt_browser_error.txt')
    REDIRECT           = ('UNEXPECTED_REDIRECT', 'Google redirected away from Meet.')
    JOIN_BUTTON        = ('JOIN_BUTTON_NOT_FOUND','Could not find "Ask to join" button. Check /tmp/pt_step2_prejoin.png')
    ADMISSION_DENIED   = ('ADMISSION_DENIED',    'Google Meet denied access. Host must admit PointTaker from lobby.')
    ADMISSION_TIMEOUT  = ('ADMISSION_TIMEOUT',   'Timed out waiting 3 min. Ask host to admit "PointTaker" from waiting room.')
    AUDIO_SINK_MISSING = ('AUDIO_SINK_MISSING',  'PulseAudio virtual sink "meetaudio" not found.')


# ═══════════════════════════════════════════════════════════════
#  BotSession
# ═══════════════════════════════════════════════════════════════
class BotSession:
    def __init__(
        self,
        session_id:    str,
        meeting_url:   str,
        title:         str,
        transcribe_fn: Callable,
        notes_fn:      Optional[Callable] = None,
    ):
        self.session_id  = session_id
        self.meeting_url = meeting_url
        self.title       = title or 'Untitled Meeting'
        self.created_at  = datetime.utcnow().isoformat() + 'Z'

        self.state:      str             = 'idle'
        self.start_time: Optional[float] = None
        self.stopped_at: Optional[float] = None
        self.error_code: Optional[str]   = None
        self.error:      Optional[str]   = None

        self.segments:         list           = []
        self.notes:            Optional[dict] = None
        self.word_count:       int            = 0
        self._last_notes_wc:   int            = 0
        self._segment_counter: int            = 0

        self._transcribe_fn = transcribe_fn
        self._notes_fn      = notes_fn

        self._browser    = None
        self._page       = None
        self._xvfb_proc  = None
        self._pulse_proc = None
        self._parec_proc = None
        self._audio_task = None

        self._stop_event: asyncio.Event = asyncio.Event()
        self._ws_clients: Set           = set()

    @property
    def duration(self) -> int:
        if self.start_time is None:
            return 0
        return int((self.stopped_at or time.time()) - self.start_time)

    def to_dict(self, include_data: bool = True) -> dict:
        d = {
            'session_id':     self.session_id,
            'state':          self.state,
            'title':          self.title,
            'meeting_url':    self.meeting_url,
            'created_at':     self.created_at,
            'duration':       self.duration,
            'segments_count': len(self.segments),
            'word_count':     self.word_count,
            'error_code':     self.error_code,
            'error':          self.error,
        }
        if include_data:
            d['segments'] = self.segments
            d['notes']    = self.notes
        return d

    def _set_error(self, code_tuple: tuple, extra: str = '') -> None:
        code, msg = code_tuple
        self.state      = 'error'
        self.error_code = code
        self.error      = msg + (f'  Detail: {extra}' if extra else '')


# ═══════════════════════════════════════════════════════════════
#  WebSocket helpers
# ═══════════════════════════════════════════════════════════════
async def broadcast(session: BotSession, msg_type: str, data: dict) -> None:
    payload = json.dumps({'type': msg_type, 'data': data})
    dead: Set = set()
    for ws in session._ws_clients:
        try:
            await ws.send_text(payload)
        except Exception:
            dead.add(ws)
    session._ws_clients -= dead


async def _broadcast_status(session: BotSession, message: str) -> None:
    await broadcast(session, 'status', {
        'state':      session.state,
        'message':    message,
        'session_id': session.session_id,
        'duration':   session.duration,
    })


async def _broadcast_error(session: BotSession) -> None:
    await broadcast(session, 'error', {
        'code':       session.error_code,
        'message':    session.error,
        'session_id': session.session_id,
        'state':      'error',
    })


# ═══════════════════════════════════════════════════════════════
#  Xvfb
# ═══════════════════════════════════════════════════════════════
def setup_virtual_display() -> Optional[subprocess.Popen]:
    os.environ['DISPLAY']                  = ':99'
    os.environ['DBUS_SESSION_BUS_ADDRESS'] = 'disabled:'

    subprocess.run(['pkill', '-f', 'Xvfb :99'], capture_output=True)
    time.sleep(0.5)

    try:
        proc = subprocess.Popen(
            ['Xvfb', ':99', '-screen', '0', '1280x720x24', '-ac', '-nolisten', 'tcp'],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        time.sleep(1.5)
        if proc.poll() is not None:
            print('  [bot] ❌ Xvfb exited immediately')
            return None
        print('  [bot] ✅ Xvfb running on :99')
        return proc
    except FileNotFoundError:
        print('  [bot] ❌ Xvfb not found')
        return None


# ═══════════════════════════════════════════════════════════════
#  PulseAudio
# ═══════════════════════════════════════════════════════════════
def setup_pulseaudio() -> Optional[subprocess.Popen]:
    try:
        subprocess.run(['pulseaudio', '--kill'], capture_output=True, timeout=5)
        time.sleep(0.8)
    except Exception:
        pass
    subprocess.run(['pkill', '-f', 'pulseaudio'], capture_output=True)
    time.sleep(0.4)

    pa_conf = '/tmp/pointtaker_pulse.pa'
    with open(pa_conf, 'w') as f:
        f.write(
            'load-module module-native-protocol-unix\n'
            'load-module module-null-sink '
            'sink_name=meetaudio '
            'sink_properties=device.description=MeetAudio\n'
            'set-default-sink meetaudio\n'
            'set-default-source meetaudio.monitor\n'
        )

    os.environ.setdefault('HOME', '/root')
    proc = None
    try:
        proc = subprocess.Popen(
            ['pulseaudio', '--daemonize=no', '--exit-idle-time=-1',
             '--log-level=error', '--system=false', f'--file={pa_conf}'],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        time.sleep(2.0)

        if proc.poll() is not None:
            print('  [bot] ⚠️  PulseAudio config-file start failed, trying fallback…')
            proc = subprocess.Popen(
                ['pulseaudio', '--daemonize=no', '--exit-idle-time=-1', '--log-level=error'],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            time.sleep(1.5)
            subprocess.run(
                ['pactl', 'load-module', 'module-null-sink', 'sink_name=meetaudio'],
                capture_output=True, timeout=5,
            )
            time.sleep(0.5)

        subprocess.run(['pactl', 'set-default-sink', 'meetaudio'], capture_output=True, timeout=5)
        subprocess.run(['pactl', 'set-sink-mute', 'meetaudio', '0'], capture_output=True, timeout=5)
        os.environ['PULSE_SINK'] = 'meetaudio'

        r = subprocess.run(['pactl', 'list', 'sinks', 'short'], capture_output=True, text=True, timeout=5)
        if 'meetaudio' in r.stdout:
            print('  [bot] ✅ PulseAudio — virtual sink "meetaudio" ready')
        else:
            print('  [bot] ⚠️  "meetaudio" sink not yet listed (may appear shortly)')

        return proc
    except FileNotFoundError:
        print('  [bot] ❌ PulseAudio not found')
        return None
    except Exception as exc:
        print(f'  [bot] ❌ PulseAudio startup error: {exc}')
        return proc


def _best_capture_device() -> str:
    try:
        r = subprocess.run(['pactl', 'list', 'sources', 'short'],
                           capture_output=True, text=True, timeout=5)
        lines = r.stdout.strip().splitlines()
        for line in lines:
            if 'meetaudio.monitor' in line:
                return 'meetaudio.monitor'
        for line in lines:
            if '.monitor' in line:
                parts = line.split()
                if len(parts) >= 2:
                    dev = parts[1]
                    print(f'  [bot] ⚠️  meetaudio.monitor not found — using {dev}')
                    return dev
    except Exception:
        pass
    return 'meetaudio.monitor'


# ═══════════════════════════════════════════════════════════════
#  Google Login
# ═══════════════════════════════════════════════════════════════
async def _login_google(page, email: str, password: str) -> bool:
    """Log the bot into Google before joining Meet.
    Uses App Password — never your real Gmail password."""
    try:
        print('  [bot] 🔐 Logging into Google account…')
        await page.goto(
            'https://accounts.google.com/signin/v2/identifier',
            wait_until='domcontentloaded',
            timeout=30_000,
        )
        await asyncio.sleep(3)
        await _screenshot(page, '/tmp/pt_login_step1.png')

        # ── Enter email ───────────────────────────────────────
        for sel in ['input[type="email"]', 'input[id="identifierId"]']:
            try:
                inp = page.locator(sel)
                if await inp.count() > 0:
                    await inp.first.fill(email)
                    await asyncio.sleep(0.5)
                    await inp.first.press('Enter')
                    break
            except Exception:
                pass
        await asyncio.sleep(3)
        await _screenshot(page, '/tmp/pt_login_step2.png')

        # ── Enter password ────────────────────────────────────
        for sel in ['input[type="password"]', 'input[name="password"]', 'input[name="Passwd"]']:
            try:
                inp = page.locator(sel)
                if await inp.count() > 0:
                    await inp.first.fill(password)
                    await asyncio.sleep(0.5)
                    await inp.first.press('Enter')
                    break
            except Exception:
                pass
        await asyncio.sleep(5)
        await _screenshot(page, '/tmp/pt_login_step3.png')

        # ── Handle extra prompts (2FA bypass, "Not now", etc.) ─
        for label in ['Not now', 'Skip', 'Dismiss', 'Cancel', 'Continue', 'Allow']:
            try:
                btn = page.locator(f'button:has-text("{label}")')
                if await btn.count() > 0:
                    await btn.first.click()
                    await asyncio.sleep(2)
            except Exception:
                pass

        current = page.url or ''
        if 'myaccount.google.com' in current or 'google.com' in current:
            print(f'  [bot] ✅ Logged into Google — {email}')
            return True
        else:
            print(f'  [bot] ⚠️  Login uncertain, URL: {current} — will attempt Meet anyway')
            return True  # optimistic — let Meet decide
    except Exception as exc:
        print(f'  [bot] ❌ Google login error: {exc}')
        return False


# ═══════════════════════════════════════════════════════════════
#  Join Google Meet  — v8 FIX
#  Key changes:
#   • Properly clears the name field and types "PointTaker"
#   • Uses Tab key to move focus before clicking join
#   • Aggressive multi-strategy join button detection
#   • Waits 3 min for host to admit (was 2 min)
#   • Screenshots at every step
# ═══════════════════════════════════════════════════════════════
_JOIN_TEXT_RE = re.compile(
    r'\b(join now|ask to join|request to join|join the meeting|join)\b', re.I
)
_ADMITTED_SELECTORS = [
    'button[aria-label*="Leave call" i]',
    'button[aria-label*="End call" i]',
    '[data-tooltip*="Leave call" i]',
    '[data-call-status="joined"]',
    '[aria-label*="end call" i]',
]
_DENIED_PATTERNS = [
    "you can't join this call",
    'cannot join this call',
    'meeting is full',
    'access denied',
    'you were removed',
    "you've been removed",
    'no one else is allowed to join',
]


async def join_google_meet(session: BotSession) -> bool:
    from playwright.async_api import async_playwright

    session.state = 'joining'
    await _broadcast_status(session, 'Launching Chromium browser…')
    print(f'  [bot] DISPLAY={os.environ.get("DISPLAY", "NOT SET")}')

    pw = await async_playwright().start()

    try:
        browser = await pw.chromium.launch(
            headless=False,
            args=[
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-blink-features=AutomationControlled',
                # ⚠️  DO NOT add --use-fake-ui-for-media-stream here.
                # That flag tells Chrome to auto-grant media permissions AND
                # auto-join without showing the lobby, which means Google Meet
                # never shows the "Ask to join" pre-join screen, so the bot
                # enters as a silent ghost that the host cannot admit or deny.
                # Removing it forces Chrome to show the real lobby flow so
                # the host sees the "PointTaker wants to join" notification.
                '--disable-web-security',
                '--disable-features=IsolateOrigins,site-per-process',
                '--autoplay-policy=no-user-gesture-required',
                '--disable-gpu',
                '--disable-software-rasterizer',
                '--enable-unsafe-swiftshader',
                '--disable-dev-shm-usage',
                '--shm-size=512m',
                '--window-size=1280,720',
                '--disable-infobars',
                '--disable-notifications',
                '--disable-extensions',
                '--no-first-run',
                '--no-default-browser-check',
                '--disable-background-networking',
                '--disable-sync',
                '--metrics-recording-only',
            ],
            env={
                **os.environ,
                'DISPLAY':                  ':99',
                'PULSE_SINK':               'meetaudio',
                'DBUS_SESSION_BUS_ADDRESS': 'disabled:',
            },
        )
        print('  [bot] ✅ Chromium launched')
    except Exception as exc:
        err_str = str(exc)
        try:
            with open('/tmp/pt_browser_error.txt', 'w') as f:
                f.write(err_str)
        except Exception:
            pass
        session._set_error(BotError.BROWSER_LAUNCH, err_str[:600])
        await _broadcast_error(session)
        print(f'  [bot] ❌ Browser launch failed: {err_str[:300]}')
        return False

    context = await browser.new_context(
        viewport={'width': 1280, 'height': 720},
        user_agent=(
            'Mozilla/5.0 (X11; Linux x86_64) '
            'AppleWebKit/537.36 (KHTML, like Gecko) '
            'Chrome/131.0.0.0 Safari/537.36'
        ),
        # Grant microphone + camera so Meet's permission dialog
        # doesn't block the pre-join page from rendering.
        # The bot will immediately mute both in the UI after the
        # lobby loads — audio capture happens via PulseAudio, not
        # the browser's mic track.
        permissions=['microphone', 'camera'],
        locale='en-US',
    )
    page = await context.new_page()
    session._browser = browser
    session._page    = page

    # Stealth patches
    await page.add_init_script("""
        Object.defineProperty(navigator, 'webdriver', { get: () => false });
        Object.defineProperty(navigator, 'plugins',   { get: () => [1,2,3,4,5] });
        Object.defineProperty(navigator, 'languages', { get: () => ['en-US','en'] });
        delete window.cdc_adoQpoasnfa76pfcZLmcfl_Array;
        delete window.cdc_adoQpoasnfa76pfcZLmcfl_Promise;
        delete window.cdc_adoQpoasnfa76pfcZLmcfl_Symbol;
    """)

    # ── Login to Google (so bot joins as real user, not guest) ──
    if BOT_EMAIL and BOT_PASSWORD and 'REPLACE' not in BOT_PASSWORD:
        await _login_google(page, BOT_EMAIL, BOT_PASSWORD)
        await asyncio.sleep(2)
    else:
        print('  [bot] ⚠️  No credentials set — joining as guest')

    # ── Navigate to Meet ──────────────────────────────────────
    await _broadcast_status(session, 'Opening Google Meet…')
    try:
        await page.goto(session.meeting_url, wait_until='domcontentloaded', timeout=45_000)
    except Exception as exc:
        session._set_error(BotError.REDIRECT, str(exc))
        await _broadcast_error(session)
        return False

    try:
        await page.wait_for_load_state('load', timeout=20_000)
    except Exception:
        pass

    current_url = page.url or ''
    if 'meet.google.com' not in current_url and 'accounts.google.com' not in current_url:
        session._set_error(BotError.REDIRECT, f'Landed on: {current_url}')
        await _broadcast_error(session)
        return False

    # Give the page time to fully render the pre-join / lobby screen.
    # Google Meet sometimes shows a loading spinner for 3–6 s before the
    # name field and "Ask to join" button appear.  Waiting 6 s here avoids
    # clicking on a button that is not yet interactive.
    await asyncio.sleep(6)
    await _screenshot(page, '/tmp/pt_step1_loaded.png')

    # ── Dismiss pop-ups ───────────────────────────────────────
    for label in ['Got it', 'Dismiss', 'Accept all', 'Accept', 'OK']:
        try:
            btn = page.locator(f'button:has-text("{label}")')
            if await btn.count() > 0:
                await btn.first.click()
                await asyncio.sleep(0.5)
        except Exception:
            pass

    # ── Mute camera ───────────────────────────────────────────
    for frag in ['Turn off camera', 'camera']:
        try:
            el = page.locator(
                f'button[aria-label*="{frag}" i][data-is-muted="false"],'
                f'[role="button"][aria-label*="{frag}" i][data-is-muted="false"]'
            )
            if await el.count() > 0:
                await el.first.click()
                print('  [bot] Camera off')
                await asyncio.sleep(0.4)
                break
        except Exception:
            pass

    # ── Mute microphone ───────────────────────────────────────
    for frag in ['Turn off microphone', 'microphone']:
        try:
            el = page.locator(
                f'button[aria-label*="{frag}" i][data-is-muted="false"],'
                f'[role="button"][aria-label*="{frag}" i][data-is-muted="false"]'
            )
            if await el.count() > 0:
                await el.first.click()
                print('  [bot] Microphone off')
                await asyncio.sleep(0.4)
                break
        except Exception:
            pass

    # ── CRITICAL FIX: Enter bot name ─────────────────────────
    # We must properly clear any existing text and type the name
    # so Google Meet shows "PointTaker" in the host's admit dialog
    name_entered = False
    name_selectors = [
        'input[aria-label="Your name"]',
        'input[aria-label*="name" i]',
        'input[placeholder*="name" i]',
        'input[placeholder*="your" i]',
        'input[type="text"]:visible',
        'input[type="text"]',
    ]
    for sel in name_selectors:
        try:
            inp = page.locator(sel)
            if await inp.count() > 0:
                await inp.first.click()
                await asyncio.sleep(0.3)
                # Select all existing text and delete it
                await inp.first.press('Control+a')
                await asyncio.sleep(0.1)
                await inp.first.press('Delete')
                await asyncio.sleep(0.1)
                # Clear via fill as backup
                await inp.first.fill('')
                await asyncio.sleep(0.1)
                # Type name character by character (more human-like, avoids detection)
                await inp.first.type('PointTaker', delay=80)
                await asyncio.sleep(0.5)
                # Verify the value was set
                val = await inp.first.input_value()
                if 'PointTaker' in val or 'pointtaker' in val.lower():
                    print(f'  [bot] ✅ Name "PointTaker" entered via {sel}')
                    name_entered = True
                    break
                else:
                    # Try direct fill as last resort
                    await inp.first.fill('PointTaker')
                    await asyncio.sleep(0.3)
                    val2 = await inp.first.input_value()
                    if val2:
                        print(f'  [bot] ✅ Name entered via fill fallback: {val2}')
                        name_entered = True
                        break
        except Exception as e:
            print(f'  [bot]   name selector {sel} failed: {e}')
            continue

    if not name_entered:
        print('  [bot] ⚠️  Could not enter name — bot may appear as "Guest"')

    await asyncio.sleep(1)
    await _screenshot(page, '/tmp/pt_step2_prejoin.png')

    # ── Click "Ask to join" ────────────────────────────────────
    # This sends the join REQUEST to the host — critical step
    await _broadcast_status(session, 'Sending join request to host…')
    print('  [bot] 🔔 Clicking "Ask to join" to send request to host…')

    joined = await _click_join_button(page)

    if not joined:
        print('  [bot] ⚠️  Join button not found — trying Enter key fallback')
        try:
            await page.keyboard.press('Tab')
            await asyncio.sleep(0.3)
            await page.keyboard.press('Enter')
            await asyncio.sleep(1.5)
            joined = True  # optimistic — admission loop will confirm
        except Exception as exc:
            print(f'  [bot] ⚠️  Enter key fallback error: {exc}')

    if not joined:
        visible = await _collect_button_labels(page)
        session._set_error(BotError.JOIN_BUTTON, f'Visible buttons: {visible[:20]}')
        await _broadcast_error(session)
        await _screenshot(page, '/tmp/pt_step2b_nojoin.png')
        return False

    await asyncio.sleep(3)
    await _screenshot(page, '/tmp/pt_step3_postjoin.png')
    print('  [bot] ✅ Join request sent — host should see admission notification now')

    # ── Wait for host to admit (up to 3 minutes) ──────────────
    session.state = 'waiting_admission'
    await _broadcast_status(
        session,
        '⏳ Join request sent! Waiting in lobby — ask the host to admit "PointTaker"…',
    )
    print('  [bot] ⏳ Waiting for host admission (up to 3 min)…')

    admitted    = False
    denied_msg  = None
    check_count = 0

    # 120 iterations × 1.5s = 3 minutes total
    for _ in range(120):
        check_count += 1

        # Check admitted selectors
        for sel in _ADMITTED_SELECTORS:
            try:
                if await page.locator(sel).count() > 0:
                    admitted = True
                    break
            except Exception:
                pass
        if admitted:
            break

        # JS fallback check
        try:
            in_call = await page.evaluate("""
                () => {
                    const hasMic   = !!document.querySelector('[data-is-muted],[aria-label*="microphone" i]');
                    const hasLeave = !!document.querySelector('[aria-label*="leave" i],[aria-label*="end call" i]');
                    const hasChat  = !!document.querySelector('[aria-label*="chat" i]');
                    return hasMic || hasLeave || hasChat;
                }
            """)
            if in_call:
                admitted = True
                break
        except Exception:
            pass

        # Check denial
        try:
            body = (await page.locator('body').inner_text()).lower()
            for p in _DENIED_PATTERNS:
                if p in body:
                    denied_msg = p
                    break
        except Exception:
            pass
        if denied_msg:
            break

        # Every 30s, take a screenshot for debugging
        if check_count % 20 == 0:
            await _screenshot(page, f'/tmp/pt_waiting_{check_count}.png')
            print(f'  [bot]   Still waiting… ({check_count * 1.5:.0f}s elapsed)')

        await asyncio.sleep(1.5)

    if denied_msg:
        session._set_error(BotError.ADMISSION_DENIED, f'Matched: "{denied_msg}"')
        await _broadcast_error(session)
        await _screenshot(page, '/tmp/pt_denied.png')
        return False

    if not admitted:
        session._set_error(BotError.ADMISSION_TIMEOUT)
        await _broadcast_error(session)
        await _screenshot(page, '/tmp/pt_timeout.png')
        return False

    # ── Successfully inside the meeting ───────────────────────
    session.state      = 'recording'
    session.start_time = time.time()
    await broadcast(session, 'status', {
        'state':      'recording',
        'message':    '✅ PointTaker joined — recording started',
        'session_id': session.session_id,
        'duration':   0,
    })
    await _screenshot(page, '/tmp/pt_step4_admitted.png')
    print('  [bot] ✅ Admitted and recording!')
    return True


# ── Join button helpers ───────────────────────────────────────
async def _click_join_button(page) -> bool:
    async def _try(locator, label: str) -> bool:
        try:
            if await locator.count() == 0:
                return False
            el = locator.first
            # Make sure it's visible
            try:
                await el.scroll_into_view_if_needed()
            except Exception:
                pass
            await asyncio.sleep(0.3)
            try:
                await el.hover()
            except Exception:
                pass
            await asyncio.sleep(0.2)
            try:
                await el.click(force=True, timeout=5_000)
            except Exception:
                await el.click(timeout=5_000)
            print(f'  [bot] ✅ Clicked join button: {label}')
            await asyncio.sleep(1.0)
            return True
        except Exception as exc:
            print(f'  [bot]    click failed [{label}]: {exc}')
            return False

    # Strategy 1 — semantic role with regex
    try:
        if await _try(page.get_by_role('button', name=_JOIN_TEXT_RE), 'role+regex'):
            return True
    except Exception:
        pass

    # Strategy 2 — scan all buttons for join text
    try:
        for ctrl in (await page.locator('button, [role="button"]').all())[:150]:
            txt  = (await ctrl.inner_text() or '').strip()
            aria = (await ctrl.get_attribute('aria-label') or '').strip()
            if _JOIN_TEXT_RE.search(txt) or _JOIN_TEXT_RE.search(aria):
                if await _try(ctrl, f'scan text={txt!r} aria={aria!r}'):
                    return True
    except Exception as exc:
        print(f'  [bot] ⚠️  button scan error: {exc}')

    # Strategy 3 — explicit text variants
    for text in ['Ask to join', 'Request to join', 'Join now', 'Join the meeting', 'Join']:
        for loc in [
            page.get_by_text(text, exact=True),
            page.get_by_text(text, exact=False),
            page.locator(f'button:has-text("{text}")'),
            page.locator(f'[role="button"]:has-text("{text}")'),
            page.locator(f'[jsname]:has-text("{text}")'),
        ]:
            try:
                if await _try(loc, f'text:{text!r}'):
                    return True
            except Exception:
                pass

    # Strategy 4 — jsname attributes (Google Meet uses these)
    for jsname in ['Dkn9gc', 'V67aGc', 'LgbsSe']:
        try:
            loc = page.locator(f'[jsname="{jsname}"]')
            if await _try(loc, f'jsname={jsname}'):
                return True
        except Exception:
            pass

    return False


async def _collect_button_labels(page) -> list:
    labels = []
    try:
        for btn in await page.locator('button, [role="button"]').all():
            txt  = (await btn.inner_text() or '').strip()
            aria = (await btn.get_attribute('aria-label') or '').strip()
            lbl  = txt or aria
            if lbl and lbl not in labels:
                labels.append(lbl)
            if len(labels) >= 25:
                break
    except Exception:
        pass
    return labels


async def _screenshot(page, path: str) -> None:
    try:
        await page.screenshot(path=path)
        print(f'  [bot] 📸 Screenshot saved: {path}')
    except Exception:
        pass


# ═══════════════════════════════════════════════════════════════
#  Audio capture loop
# ═══════════════════════════════════════════════════════════════
SAMPLE_RATE  = 16_000
CHANNELS     = 1
SAMPLE_WIDTH = 2


async def start_audio_capture(session: BotSession, chunk_seconds: int = 10) -> None:
    print(f'  [bot] 🎙️  Audio capture starting (chunk={chunk_seconds}s)')
    capture_device = _best_capture_device()
    print(f'  [bot]    Capture device: {capture_device}')

    await broadcast(session, 'status', {
        'state':   'recording',
        'message': f'🎙️  Capturing audio ({chunk_seconds}s chunks)',
    })

    while not session._stop_event.is_set():
        tmp_raw = tmp_wav = None
        try:
            tmp_raw = tempfile.mktemp(suffix='.raw')
            tmp_wav = tempfile.mktemp(suffix='.wav')

            raw_fh = open(tmp_raw, 'wb')
            try:
                proc = await asyncio.create_subprocess_exec(
                    'parec',
                    '--raw',
                    '--rate',     str(SAMPLE_RATE),
                    '--channels', str(CHANNELS),
                    '--format',   's16le',
                    '--device',   capture_device,
                    stdout=raw_fh,
                    stderr=asyncio.subprocess.PIPE,
                )
                session._parec_proc = proc

                try:
                    await asyncio.wait_for(session._stop_event.wait(), timeout=chunk_seconds)
                except asyncio.TimeoutError:
                    pass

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

                if proc.returncode not in (None, 0, -15):
                    try:
                        stderr_bytes = await asyncio.wait_for(proc.stderr.read(), timeout=1)
                        print(f'  [bot] ⚠️  parec exit {proc.returncode}: '
                              f'{stderr_bytes.decode("utf-8", errors="replace")[:300]}')
                    except Exception:
                        pass
            finally:
                raw_fh.close()
                session._parec_proc = None

            await asyncio.sleep(0.05)

            raw_size = os.path.getsize(tmp_raw) if os.path.exists(tmp_raw) else 0
            if raw_size < 2_000:
                continue

            # PCM → WAV
            try:
                raw_bytes = open(tmp_raw, 'rb').read()
                with wave.open(tmp_wav, 'wb') as wf:
                    wf.setnchannels(CHANNELS)
                    wf.setsampwidth(SAMPLE_WIDTH)
                    wf.setframerate(SAMPLE_RATE)
                    wf.writeframes(raw_bytes)
            except Exception as exc:
                print(f'  [bot] ⚠️  WAV write error: {exc}')
                continue

            # Transcribe
            try:
                loop     = asyncio.get_event_loop()
                segments = await loop.run_in_executor(None, session._transcribe_fn, tmp_wav)
            except Exception as exc:
                print(f'  [bot] ⚠️  Transcription error: {exc}')
                continue

            # Broadcast segments
            for seg in segments:
                seg['segment_id'] = session._segment_counter
                seg['speaker']    = 'Meeting Audio'
                session._segment_counter += 1
                session.segments.append(seg)
                session.word_count += len(seg.get('text', '').split())
                await broadcast(session, 'segment', seg)

            if segments:
                print(f'  [bot] ✍️  +{len(segments)} segs | {session.word_count} total words')

            # Notes every 50 new words
            if (session.word_count - session._last_notes_wc) >= 50 and session._notes_fn:
                try:
                    full_text = ' '.join(s['text'] for s in session.segments)
                    notes = await asyncio.get_event_loop().run_in_executor(
                        None, session._notes_fn, full_text, session.segments,
                    )
                    if notes:
                        session.notes          = notes
                        session._last_notes_wc = session.word_count
                        await broadcast(session, 'notes', notes)
                        print(f'  [bot] 📝 Notes updated ({len(notes.get("action_items", []))} actions)')
                except Exception as exc:
                    print(f'  [bot] ⚠️  Notes error: {exc}')

        except asyncio.CancelledError:
            break
        except Exception as exc:
            print(f'  [bot] ⚠️  Audio loop error: {type(exc).__name__}: {exc}')
            await asyncio.sleep(1)
        finally:
            for p in (tmp_raw, tmp_wav):
                try:
                    if p and os.path.exists(p):
                        os.unlink(p)
                except Exception:
                    pass

    print('  [bot] 🛑 Audio capture stopped')


# ═══════════════════════════════════════════════════════════════
#  Bot lifecycle
# ═══════════════════════════════════════════════════════════════
async def start_bot(session: BotSession) -> None:
    try:
        session._xvfb_proc = setup_virtual_display()
        if session._xvfb_proc is None:
            session._set_error(BotError.XVFB_MISSING)
            await _broadcast_error(session)
            return

        session._pulse_proc = setup_pulseaudio()
        if session._pulse_proc is None:
            session._set_error(BotError.PULSE_MISSING)
            await _broadcast_error(session)
            return

        ok = await join_google_meet(session)
        if not ok:
            return

        session._audio_task = asyncio.create_task(start_audio_capture(session))
        await session._audio_task

    except asyncio.CancelledError:
        print('  [bot] Task cancelled')
    except Exception as exc:
        session._set_error(('UNEXPECTED', str(exc)))
        await _broadcast_error(session)
        print(f'  [bot] ❌ Unhandled error: {exc}')
    finally:
        await cleanup_bot(session)


async def stop_bot(session: BotSession) -> dict:
    session._stop_event.set()
    await asyncio.sleep(1.5)
    await cleanup_bot(session)
    return {
        'session_id': session.session_id,
        'title':      session.title,
        'duration':   session.duration,
        'segments':   session.segments,
        'notes':      session.notes,
        'word_count': session.word_count,
    }


async def cleanup_bot(session: BotSession) -> None:
    if session.state not in ('error',):
        session.state = 'stopped'
    session.stopped_at = time.time()
    session._stop_event.set()

    if session._audio_task and not session._audio_task.done():
        session._audio_task.cancel()
        try:
            await asyncio.wait_for(session._audio_task, timeout=3)
        except Exception:
            pass

    try:
        if session._browser:
            await session._browser.close()
    except Exception:
        pass

    for proc in (session._xvfb_proc, session._pulse_proc):
        try:
            if proc and proc.poll() is None:
                proc.terminate()
        except Exception:
            pass

    await broadcast(session, 'status', {
        'state':          session.state,
        'message':        'Bot has left the meeting.',
        'session_id':     session.session_id,
        'duration':       session.duration,
        'segments_count': len(session.segments),
        'word_count':     session.word_count,
    })
    print(f'  [bot] 🧹 Cleanup done — {len(session.segments)} segs | '
          f'{session.word_count} words | {session.duration}s')