"""A disposable three-generation tree for the Darwin process observer regression."""
import ctypes
import json
import os
import resource
import time


def burn(ns):
    goal = time.process_time_ns()+ns
    while time.process_time_ns() < goal:
        pass


def reaped(pid):
    _, status, usage = os.wait4(pid, 0)
    assert status == 0
    return round(1e9*(usage.ru_utime+usage.ru_stime))


def transaction():
    # Keep both the explicit nested ledger and an independent wait receipt.
    reader, writer = os.pipe()
    pid = os.fork()
    if not pid:
        nested = os.fork()
        if not nested:
            burn(20_000_000)
            os._exit(0)
        nested_cpu = reaped(nested)
        burn(5_000_000)
        os.write(writer, str(nested_cpu).encode('ascii'))
        os._exit(0)
    os.close(writer)
    child_cpu = reaped(pid)
    grandchild_cpu = int(os.read(reader, 100))
    os.close(reader)
    return dict(waitedNs=child_cpu, nestedNs=grandchild_cpu)


def stage(**values):
    # Independent in-target ledger. In rusage_info_v1 the two child clocks
    # occupy words 12/13 after a 16-byte UUID and ten 64-bit counters.
    counters = (ctypes.c_uint64*18)()
    assert ctypes.CDLL('/usr/lib/libproc.dylib').proc_pid_rusage(
        os.getpid(), 1, ctypes.byref(counters)) == 0
    values['waitedTicks'] = list(counters[12:14])
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    values['childrenNs'] = round(1e9*(usage.ru_utime+usage.ru_stime))
    values['selfNs'] = time.process_time_ns()
    os.write(3, json.dumps(values).encode('ascii')+b'\n')
    assert os.read(4, 1) == b'+'


if __name__ == '__main__':
    assert ctypes.CDLL(None).pthread_setname_np(b'CrRendererMain') == 0
    stage(waitedNs=0)
    details = transaction()
    burn(5_000_000)
    stage(**details)
