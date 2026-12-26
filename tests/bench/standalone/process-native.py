"""One launch subtree. Raw output contains aliases, relative times and numeric counters only."""
import json
import select
import time


class Journal:
    def __init__(self, stream):
        self.stream = stream
        self.baseline = None

    def write(self, entry):
        self.stream.write(json.dumps(entry, separators=(',', ':'), allow_nan=False) + '\n')

    def sample(self, record):
        at, duration, name, issues, rows = record
        ids = tuple(rows)
        if not name and not issues and self.baseline and ids == tuple(self.baseline):
            values = [x-y for k in ids for x, y in zip(rows[k], self.baseline[k])]
            self.write(['d', at, duration, values])
        else:
            self.write(['s', at, duration, name, issues, [[k, *row] for k, row in rows.items()]])
        self.baseline = None if issues else rows


def register(queue, pid, alias):
    note = select.kevent(pid, filter=select.KQ_FILTER_PROC,
                         flags=select.KQ_EV_ADD | select.KQ_EV_ENABLE | select.KQ_EV_CLEAR,
                         fflags=select.KQ_NOTE_FORK | select.KQ_NOTE_EXIT, udata=alias)
    queue.control([note], 0, 0)


class Tree:
    def __init__(self, kernel, queue, journal):
        self.kernel = kernel
        self.queue = queue
        self.journal = journal
        self.origin = kernel.ticks()
        self.processes = {}
        self.identities = {}
        self.threads = {}
        self.helpers = set()
        self.detached = {}
        self.live = {}
        self.exited = set()

    def age(self):
        return self.kernel.ticks_to_ns(self.kernel.ticks()-self.origin)

    def enroll(self, pid, birth, parent):
        key = (pid, birth)
        if key not in self.identities:
            alias = len(self.identities)+1
            self.identities[key] = (alias, parent)
            identity = self.processes.setdefault(pid, len(self.processes)+1)
            started = self.kernel.ticks_to_ns(birth-self.origin)
            self.journal.write(['i', alias, identity, started, parent, False])
            register(self.queue, pid, alias)
        alias, original = self.identities[key]
        if parent != original or alias in self.exited:
            raise OSError('changed parent or stale identity')
        return alias

    def claim(self, pid, birth):
        # A fast observer can have seen this child between fork and reparenting.
        # Preserve its original alias and exit watch if so.
        _, original = self.identities.get((pid,birth),(None,0))
        alias = self.enroll(pid,birth,original)
        self.detached[pid] = (birth,alias)
        self.journal.write(['c',alias])

    def add_detached(self, live, rows, issues):
        for pid,(birth,alias) in self.detached.items():
            try:
                now, counters = self.kernel.counters(pid)
                if pid in live or birth != now or alias in self.exited or self.kernel.children(pid):
                    raise OSError('Overlapping or changed helper')
                live[pid] = alias
                rows[alias] = counters
            except OSError:
                issues.append('detached coverage lost')

    def scan(self, root, name=''):
        start = self.age()
        issues, pending, live, rows = [], [(root, 0)], {}, {}
        for pid, parent in pending:
            if pid in live or len(pending) > 256:
                issues.append('unstable or oversized tree')
                break
            try:
                birth, counters = self.kernel.counters(pid)
                alias = self.enroll(pid, birth, parent)
                live[pid] = alias
                rows[alias] = counters
                pending.extend((child, alias) for child in self.kernel.children(pid))
            except OSError:
                issues.append('identity, event or census loss')
        self.add_detached(live,rows,issues)
        self.live = live
        self.journal.sample((start, self.age()-start, name, issues, dict(sorted(rows.items()))))

    def thread_census(self, name):
        start = self.age()
        entries, missing = [], []
        for pid, alias in self.live.items():
            # NOTE_FORK can arrive before exec. Identify the packaged helper
            # from its current executable name, never a command-line substring.
            if alias not in self.helpers and self.kernel.native(pid):
                self.helpers.add(alias)
                self.journal.write(['n', alias])
            try:
                for key, label, ns in self.kernel.threads(pid):
                    token = self.threads.setdefault((alias, key), len(self.threads)+1)
                    entries.append([alias, token, label, ns])
            except OSError:
                missing.append(alias)
        self.journal.write(['t', name, start, self.age()-start, entries, missing, time.process_time_ns()])

    def mark(self, root, name):
        self.scan(root, name+'/check')
        self.scan(root, name)
        self.thread_census(name)
        self.journal.stream.flush()
        # Real PIDs stay in the local socket, solely to correlate the browser census.
        return dict(mark=name, ids=list(self.live.items()))

    def event(self, note):
        alias = note.udata
        if note.fflags & select.KQ_NOTE_EXIT:
            self.exited.add(alias)
        self.journal.write(['e', self.age(), alias, bool(note.fflags & select.KQ_NOTE_FORK),
                            bool(note.fflags & select.KQ_NOTE_EXIT), bool(note.flags & select.KQ_EV_ERROR)])
