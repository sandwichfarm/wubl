"""Check libproc units against getrusage on this process without synthesizing load."""
import os
import pathlib
import resource
import runpy
import sys

sys.argv = [sys.argv[0], str(os.getpid())]
read = runpy.run_path(str(pathlib.Path(__file__).with_name('processes.py')))['snapshot']


def cpu_seconds():
    r = resource.getrusage(resource.RUSAGE_SELF)
    return r.ru_utime + r.ru_stime


before = cpu_seconds()
snapshot = read()
after = cpu_seconds()
assert not snapshot['issues'], snapshot['issues']
assert len(snapshot['rows']) == 1
sample = snapshot['rows'][0]
assert sample['pid'] == os.getpid()
assert before - .001 <= sample['cpu'] <= after + .001, 'rusage_info_v0 timebase mismatch'
assert sample['physical'] > 0 and sample['rss'] > 0
