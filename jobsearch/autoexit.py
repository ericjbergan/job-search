"""Stop the server once every tab of the app is closed, so the shortcut's command window closes too.

Each open tab checks in (POST /api/tab/ping) when it loads and every minute after, and says
goodbye (POST /api/tab/close) when it's closed or reloaded. Once the last tab has said goodbye
and no tab has come back within GRACE_SECONDS (a reload comes back in a second or two), and no
request is still running (Rank Jobs, checking companies), the server exits.

Only a goodbye counts: a tab that just stops checking in (a sleeping or discarded background tab,
a crashed browser) still counts as open, so the app never stops under a tab she's coming back to.
At worst the window stays open, as it always did.

Turned on by JOBSEARCH_AUTO_EXIT=1, which start-jobsearch.bat sets; a plain `py -3 app.py`,
the demo server and the tests keep running until stopped.
"""

import os
import threading
import time

GRACE_SECONDS = 15
CHECK_SECONDS = 1


def enabled():
    return os.getenv("JOBSEARCH_AUTO_EXIT") == "1"


class TabTracker:
    """Which tabs are open, and whether it's time to stop. `clock` is injectable for tests."""

    def __init__(self, grace=GRACE_SECONDS, clock=time.monotonic):
        self.grace = grace
        self.clock = clock
        self._lock = threading.Lock()
        self._tabs = set()
        self._busy = 0
        self._empty_since = None  # when the last tab said goodbye; None while a tab is open

    def ping(self, tab):
        with self._lock:
            self._tabs.add(tab)
            self._empty_since = None

    def close(self, tab):
        with self._lock:
            had = tab in self._tabs
            self._tabs.discard(tab)
            if had and not self._tabs:
                self._empty_since = self.clock()

    def request_started(self):
        with self._lock:
            self._busy += 1

    def request_finished(self):
        with self._lock:
            self._busy = max(0, self._busy - 1)
            # A long request that ends after the last tab closed starts the grace period over.
            if not self._busy and not self._tabs and self._empty_since is not None:
                self._empty_since = self.clock()

    def should_exit(self):
        with self._lock:
            return (self._empty_since is not None and not self._tabs and not self._busy
                    and self.clock() - self._empty_since >= self.grace)

    def open_tabs(self):
        with self._lock:
            return len(self._tabs)


def watch(tracker, stop=None):
    """Background loop: exit the process once the tracker says so. `stop` is for tests."""
    def run():
        while True:
            time.sleep(CHECK_SECONDS)
            if tracker.should_exit():
                (stop or _stop)()
                return
    thread = threading.Thread(target=run, name="auto-exit", daemon=True)
    thread.start()
    return thread


def _stop():
    print("\nAll Job Search tabs are closed: stopping the app.", flush=True)
    # Exit code 0 ends the auto-reloader's parent process as well, and the shortcut's window closes.
    os._exit(0)
