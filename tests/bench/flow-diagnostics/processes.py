"""Use libproc only for the test browser and its descendants. No argv or paths."""
import ctypes as c
import json
import sys


class Usage(c.Structure):
    # Darwin sys/resource.h, rusage_info_v0
    _fields_ = [('uuid', c.c_uint8 * 16)] + [(name, c.c_uint64) for name in (
        'user', 'system', 'pkg_idle', 'interrupt', 'pageins', 'wired',
        'resident', 'footprint', 'start', 'exit')]


# rusage_info_v0 user and system counters are Mach ticks. The ratio can be
# different from 1 on Apple Silicon. Preserve it in every raw snapshot.
class Timebase(c.Structure):
    _fields_ = [('numer', c.c_uint32), ('denom', c.c_uint32)]


system = c.CDLL('/usr/lib/libSystem.B.dylib')
timebase = Timebase()
if system.mach_timebase_info(c.byref(timebase)) or not timebase.numer or not timebase.denom:
    raise ValueError('unsupported CPU timebase')
seconds_per_tick = timebase.numer / timebase.denom / 1e9


lib = c.CDLL('/usr/lib/libproc.dylib', use_errno=True)
lib.proc_pid_rusage.argtypes = [c.c_int, c.c_int, c.c_void_p]
lib.proc_pid_rusage.restype = c.c_int
lib.proc_listchildpids.argtypes = [c.c_int, c.c_void_p, c.c_int]
lib.proc_listchildpids.restype = c.c_int
root = int(sys.argv[1])
if root <= 1 or c.sizeof(Usage) != 96:
    raise ValueError('unsupported process or layout')


def snapshot():
    rows = []
    issues = []
    queue = [root]
    seen = set()
    for pid in queue:
        if pid in seen or len(seen) >= 512:
            issues.append('unstable tree')
            break
        seen.add(pid)
        record = Usage()
        if lib.proc_pid_rusage(pid, 0, c.byref(record)) != 0 or record.exit:
            issues.append('resource sample unavailable')
            continue
        if not record.start or not record.resident or not record.footprint:
            issues.append('incomplete resource sample')
        rows.append(dict(pid=pid, birth=str(record.start), rss=record.resident,
                         physical=record.footprint, cpu=(record.user+record.system)*seconds_per_tick))
        children = (c.c_int * 256)()
        count = lib.proc_listchildpids(pid, children, c.sizeof(children))
        if count < 0 or children[-1] != 0:
            issues.append('child enumeration incomplete')
        queue.extend(child for child in children if child > 0)
    return dict(rows=rows, issues=issues, mach=[timebase.numer, timebase.denom])


if __name__ == '__main__':
    print(json.dumps(snapshot()))
