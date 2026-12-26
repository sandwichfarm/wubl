"""Find detached Crashpad processes by the measured bundle's own executable inode."""
import ctypes as c
from pathlib import Path
import time


class Bundle:
    def __init__(self, binary):
        contents = Path(binary).resolve(strict=True).parent.parent
        paths = {p.resolve(strict=True) for p in contents.glob(
            'Frameworks/*.framework/Versions/*/Helpers/chrome_crashpad_handler')}
        if len(paths) != 1:
            raise OSError('Expected a unique packaged crash handler')
        self.path, = paths
        self.lib = c.CDLL('/usr/lib/libproc.dylib')

    def using(self):
        # The kernel restricts results to the one file. No process table,
        # command lines, personal profiles or unrelated processes are read.
        ids = (c.c_int*128)()
        n = self.lib.proc_listpidspath(1,0,bytes(self.path),0,ids,c.sizeof(ids))
        if n < 0 or n % 4 or n >= c.sizeof(ids):
            raise OSError('Incomplete handler census')
        return set(ids[:n//4])

    def detached(self, pid):
        path = c.create_string_buffer(4096)
        count = self.lib.proc_pidpath(pid,path,len(path))
        task = (c.c_uint*16)()
        size = c.sizeof(task)
        if count <= 0 or self.lib.proc_pidinfo(pid,13,0,task,size) != size:
            raise OSError('Lost handler')
        return task[0] == pid and task[1] == 1 and Path(path.value.decode()).resolve() == self.path


class Scope:
    def __init__(self, bundle, host):
        self.bundle = bundle
        self.expected = {'web':2,'desktop':0}[host]
        start = time.monotonic_ns()
        self.before = bundle.using()
        self.setup_ns = time.monotonic_ns()-start
        self.active = set()

    def attach(self, tree):
        start = tree.age()
        issues = []
        try:
            self.active = self.bundle.using()-self.before
            if len(self.active) != self.expected:
                issues.append('unexpected detached helper count')
            else:
                for pid in sorted(self.active):
                    self.claim(tree,pid)
        except OSError:
            issues.append('detached identity unavailable')
        tree.journal.write(['h',start,tree.age()-start,len(self.before),len(self.active),
                            self.setup_ns,issues])

    def claim(self, tree, pid):
        born, _ = tree.kernel.counters(pid)
        if born < tree.origin or not self.bundle.detached(pid):
            raise OSError('Unverified detached helper')
        tree.claim(pid,born)

    def verify_exit(self):
        try:
            return not (self.bundle.using()-self.before)
        except OSError:
            return False
