#!/usr/bin/python3 -ISB
"""Direct parent of exactly one packaged browser, preserving Playwright's pipes and app sandbox."""
from contextlib import closing
import json
import os
from pathlib import Path
import resource
import runpy
import select
import signal
import socket
import sys
import time

folder = Path(__file__).parent
native = runpy.run_path(str(folder/'process-native.py'))
handlers = runpy.run_path(str(folder/'process-crashpad.py'))
abi = runpy.run_path(str(folder/'process-darwin.py'))
PERIOD_NS = 50_000_000


def usage(stats):
    return [round(1e6*stats.ru_utime), round(1e6*stats.ru_stime)]


def children():
    return usage(resource.getrusage(resource.RUSAGE_CHILDREN))


def write(stream, item):
    stream.sendall(json.dumps(item, separators=(',', ':')).encode('ascii')+b'\n')


def client(stream, queue):
    queue.control([select.kevent(stream, filter=select.KQ_FILTER_READ, flags=select.KQ_EV_ADD)], 0, 0)


class Observer:
    def __init__(self, tree, root, stream, periodic):
        self.tree = tree
        self.root = root
        self.stream = stream
        self.periodic = periodic
        self.pending = b''
        self.lost = False

    def receive(self):
        data = self.stream.recv(4096)
        if not data:
            self.lost = True
            return
        self.pending += data
        while b'\n' in self.pending:
            line, self.pending = self.pending.split(b'\n', 1)
            message = json.loads(line)
            if message.get('enroll'):
                self.tree.scope.attach(self.tree)
                write(self.stream, {'enrolled':True})
            else:
                write(self.stream, self.tree.mark(self.root, message['mark']))

    def poll(self, timeout):
        notes = self.tree.queue.control(None, 256, timeout)
        changed = False
        for note in notes:
            if note.filter == select.KQ_FILTER_PROC:
                self.tree.event(note)
                changed = True
        if changed:
            self.tree.scan(self.root)
        if any(note.filter == select.KQ_FILTER_READ for note in notes):
            self.receive()

    def watch(self):
        # The recorded switches come from the actual spawn arguments. Sending
        # them through the private socket avoids enabling extra CDP features.
        write(self.stream, dict(pid=self.root, args=sys.argv[1:]))
        client(self.stream, self.tree.queue)
        self.tree.scan(self.root)
        due = self.tree.age()+PERIOD_NS
        while not self.lost:
            pid, status, result = os.wait4(self.root, os.WNOHANG)
            if pid:
                return status, result
            timeout = max(0, due-self.tree.age())/1e9 if self.periodic else .2
            self.poll(timeout)
            if self.periodic and self.tree.age() >= due:
                self.tree.scan(self.root)
                due = self.tree.age()+PERIOD_NS
        raise ConnectionError('observer channel lost')


def terminate(root):
    # The direct child cannot be PID-reused before our wait.
    os.kill(root, signal.SIGTERM)
    deadline = time.monotonic()+1
    while time.monotonic() < deadline:
        pid, status, result = os.wait4(root, os.WNOHANG)
        if pid:
            return status, result
        time.sleep(.01)
    os.kill(root, signal.SIGKILL)
    return os.wait4(root, 0)[1:]


def final_events(tree):
    deadline = time.monotonic()+1
    while True:
        awaiting = [alias for _,alias in tree.detached.values() if alias not in tree.exited]
        timeout = max(0,deadline-time.monotonic()) if awaiting else 0
        notes = tree.queue.control(None,256,timeout)
        for note in notes:
            if note.filter == select.KQ_FILTER_PROC:
                tree.event(note)
        if not awaiting or not notes or time.monotonic() >= deadline:
            return


def observe(tree, root, stream, periodic):
    interrupted = False
    try:
        status, result = Observer(tree, root, stream, periodic).watch()
    except (OSError, ValueError):
        interrupted = True
        status, result = terminate(root)
    reaped_ns = tree.age()
    final_events(tree)
    released = tree.scope.verify_exit() if getattr(tree,'scope',None) else None
    tree.journal.write(dict(type='terminal', ageNs=tree.age(), status=status,
        reapedNs=reaped_ns, detachedReleased=released,
        wait4Us=usage(result), childrenUs=children(), interrupted=interrupted,
        observerCpuNs=time.process_time_ns()))
    return os.waitstatus_to_exitcode(status)


def run():
    env = os.environ.copy()
    exe = env.pop('FLOW_PROCESS_EXECUTABLE')
    path = env.pop('FLOW_PROCESS_RAW')
    address = env.pop('FLOW_PROCESS_SOCKET')
    mode = env.pop('FLOW_PROCESS_MODE')
    host = env.pop('FLOW_PROCESS_HOST',None)
    with open(path, 'x') as out, closing(select.kqueue()) as queue, socket.socket(socket.AF_UNIX) as stream:
        stream.connect(address)
        scope = handlers['Scope'](handlers['Bundle'](exe),host) if host else None
        tree = native['Tree'](abi['Darwin'](), queue, native['Journal'](out))
        tree.scope = scope
        tree.journal.write(dict(type='launch', timebase=tree.kernel.scale, mode=mode,
                                 python=sys.version.split()[0], childrenUs=children(), periodNs=PERIOD_NS))
        root = os.posix_spawn(exe, [exe, *sys.argv[1:]], env)
        # Both supported Playwright launchers allocate descriptors 3 and 4 for CDP.
        for fd in {3, 4} - {out.fileno(), queue.fileno(), stream.fileno()}:
            os.close(fd)
        code = observe(tree, root, stream, mode=='full')
        out.flush()
        return code


if __name__ == '__main__':
    sys.exit(run())
