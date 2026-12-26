"""Darwin process and thread fields from sys/resource.h and sys/proc_info.h."""
import ctypes as c

u64 = c.c_uint64
u32 = c.c_uint32
i32 = c.c_int32


class Usage(c.Structure):
    """RUSAGE_INFO_V1 keeps the calling and waited descendant CPU clocks distinct."""
    _fields_ = [('uuid', c.c_uint8 * 16)] + [(name, u64) for name in (
        'user', 'system', 'pkg_idle', 'interrupt', 'pageins', 'wired',
        'resident', 'footprint', 'start', 'exit', 'child_user', 'child_system',
        'child_pkg_idle', 'child_interrupt', 'child_pageins', 'child_elapsed')]


class Task(c.Structure):
    _fields_ = [(name, u64) for name in ('virtual', 'resident', 'user', 'system',
                                         'threads_user', 'threads_system')] + [('other', i32 * 12)]


class Thread(c.Structure):
    _fields_ = [('user', u64), ('system', u64), ('stats', i32 * 8), ('name', c.c_char * 64)]


def symbol(lib, name, args):
    fn = getattr(lib, name)
    fn.argtypes = args
    fn.restype = i32
    return fn


def category(name):
    if name.startswith(b'CrRendererMain'):
        return 'main'
    if name.startswith(b'DedicatedWorker'):
        return 'worker'
    if b'AudioWorklet' in name:
        return 'worklet'
    if name.startswith(b'AudioOutput'):
        return 'audio'
    return None


class Darwin:
    def __init__(self):
        lib = c.CDLL('/usr/lib/libproc.dylib', use_errno=True)
        self.rusage = symbol(lib, 'proc_pid_rusage', [i32, i32, c.c_void_p])
        self.list = symbol(lib, 'proc_listchildpids', [i32, c.c_void_p, i32])
        self.name = symbol(lib, 'proc_name', [i32, c.c_void_p, u32])
        self.info = symbol(lib, 'proc_pidinfo', [i32, i32, u64, c.c_void_p, i32])
        mach = c.CDLL('/usr/lib/libSystem.B.dylib')
        self.ticks = mach.mach_absolute_time
        self.ticks.restype = u64
        scale = (u32 * 2)()
        if mach.mach_timebase_info(c.byref(scale)) or not all(scale):
            raise ValueError('unsupported CPU clock')
        self.scale = list(scale)
        if tuple(map(c.sizeof, (Usage, Task, Thread))) != (144, 96, 112):
            raise ValueError('unsupported process ABI')

    def ticks_to_ns(self, ticks):
        return ticks * self.scale[0] // self.scale[1]

    def counters(self, pid):
        rec = Usage()
        if self.rusage(pid, 1, c.byref(rec)) or rec.exit or not rec.start:
            raise OSError('process gone')
        task = Task()
        size = c.sizeof(task)
        available = self.info(pid, 4, 0, c.byref(task), size) == size
        row = [rec.user, rec.system, rec.child_user, rec.child_system, rec.resident, rec.footprint,
               task.virtual if available else 0, task.user + task.system if available else 0]
        return rec.start, row

    def children(self, pid):
        children = (i32 * 256)()
        n = self.list(pid, children, c.sizeof(children))
        if not 0 <= n < len(children) or n != sum(v > 0 for v in children) or min(children[:n], default=2) < 2:
            raise OSError('child census incomplete')
        return children[:n]

    def native(self, pid):
        buf = c.create_string_buffer(128)
        return bool(self.name(pid, buf, len(buf)) and buf.value == b'wubl-audio')

    def threads(self, pid):
        keys = (u64 * 1024)()
        count = self.info(pid, 6, 0, c.byref(keys), c.sizeof(keys))
        if count <= 0 or count >= c.sizeof(keys) or count % 8:
            raise OSError('thread census unavailable')
        rows = []
        for key in keys[:count//8]:
            record = Thread()
            size = c.sizeof(record)
            if self.info(pid, 5, key, c.byref(record), size) != size:
                raise OSError('thread ended during census')
            role = category(record.name)
            if role:
                rows.append([key, role, record.user + record.system])
        return rows
