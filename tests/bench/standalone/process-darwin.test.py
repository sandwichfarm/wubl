"""Darwin ABI, lifecycle, socket and failure-path tests. No browser required."""
import ctypes
import dis
import hashlib
import io
import itertools
import json
import os
from pathlib import Path
import runpy
import select
import socket
import sys
import tempfile
from types import CodeType, SimpleNamespace
import unittest
from unittest.mock import Mock, patch

folder = Path(__file__).parent.resolve()
files = [folder/('process-'+key+'.py') for key in ('darwin', 'native', 'launch', 'crashpad')]
hits = {str(path): set() for path in files}
called = {str(path): set() for path in files}


def tracer(frame, event, _):
    code = frame.f_code
    name = code.co_filename
    if name not in hits:
        return None
    if event == 'call':
        called[name].add((code.co_name, code.co_firstlineno))
    if event == 'line':
        hits[name].add(frame.f_lineno)
    return tracer


def blocks(code):
    yield code
    for inner in code.co_consts:
        if isinstance(inner, CodeType):
            yield from blocks(inner)


def inventory(path):
    source = path.read_bytes()
    units = list(blocks(compile(source, str(path), 'exec')))
    lines = {n for code in units for _, n in dis.findlinestarts(code) if n > 0}
    functions = {(c.co_name, c.co_firstlineno) for c in units}
    seen = hits[str(path)]
    return dict(path=path.name, sha256=hashlib.sha256(source).hexdigest(),
                executable=sorted(lines), covered=sorted(lines & seen), missed=sorted(lines-seen),
                functions=sorted(functions), uncalled=sorted(functions-called[str(path)]))


sys.settrace(tracer)
abi, native, launch, services = (runpy.run_path(str(path)) for path in files)


class Kernel(unittest.TestCase):
    def setUp(self):
        self.kernel = abi['Darwin']()

    def test_self(self):
        pid = os.getpid()
        born, values = self.kernel.counters(pid)
        self.assertTrue(born > 0 and self.kernel.ticks_to_ns(born) > 0)
        self.assertTrue(all(values[n] > 0 for n in (0, 4, 5, 6, 7)))
        self.assertFalse(self.kernel.native(pid))
        self.assertEqual(self.kernel.children(pid), [])
        self.assertIsInstance(self.kernel.threads(pid), list)

    def test_refuse_wrong_layout_and_clock(self):
        with patch.object(ctypes, 'sizeof', return_value=0):
            self.assertRaisesRegex(ValueError, 'ABI', abi['Darwin'])
        system = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
        proxy = SimpleNamespace(mach_absolute_time=system.mach_absolute_time, mach_timebase_info=lambda _: 1)
        with patch.object(ctypes,'CDLL', side_effect=[ctypes.CDLL('/usr/lib/libproc.dylib'), proxy]):
            self.assertRaisesRegex(ValueError, 'clock', abi['Darwin'])

    def test_failed_reads(self):
        k = self.kernel
        k.rusage = lambda *_: 1
        self.assertRaises(OSError, k.counters, 2)
        k.list = lambda *_: 256
        self.assertRaises(OSError, k.children, 2)
        k.info = lambda *_: 0
        self.assertRaises(OSError, k.threads, 2)
        k.info = Mock(side_effect=[8, 0])
        self.assertRaises(OSError, k.threads, 2)

    def test_thread_allowlist(self):
        labels = [b'CrRendererMain', b'DedicatedWorker thread', b'OfflineAudioWorklet', b'AudioOutput', b'private']

        def read(_, kind, key, destination, length):
            if kind == 6:
                for index in range(len(labels)):
                    destination._obj[index] = index+1
                return len(labels)*8
            destination._obj.name = labels[key-1]
            destination._obj.system = 20
            return length

        self.kernel.info = read
        rows = self.kernel.threads(2)
        self.assertEqual([r[1] for r in rows], ['main', 'worker', 'worklet', 'audio'])
        self.assertEqual([r[2] for r in rows], [20]*4)


class Journal(unittest.TestCase):
    def setUp(self):
        self.stream = io.StringIO()
        self.journal = native['Journal'](self.stream)
        self.kernel = Mock(ticks=itertools.count(100).__next__, ticks_to_ns=lambda n:n)
        self.kernel.counters.return_value = (100,[10]*8)
        self.kernel.children.return_value = []
        self.kernel.native.return_value = False
        self.kernel.threads.return_value = [(40, 'worker', 500)]
        self.tree = native['Tree'](self.kernel, Mock(), self.journal)

    def rows(self):
        return list(map(json.loads, self.stream.getvalue().splitlines()))

    def test_identity_and_discontinuity(self):
        self.tree.scan(11)
        self.tree.scan(11)
        self.assertEqual(self.rows()[-1][-1], [0]*8)
        self.assertRaises(OSError,self.tree.enroll,11,100,2)
        self.kernel.children.return_value = [11]
        self.tree.scan(11)
        self.assertIn('unstable', self.rows()[-1][4][0])
        self.kernel.children.return_value = []
        self.kernel.native.return_value = True
        self.kernel.threads.side_effect = OSError
        self.tree.mark(11,'gap')
        self.assertEqual(self.rows()[-2],['n',1])
        self.assertEqual(self.rows()[-1][5],[1])
        self.kernel.counters.side_effect = OSError
        self.tree.scan(11)
        self.assertIn('loss',self.rows()[-1][4][0])

    def test_boundary_and_kernel_events(self):
        record = self.tree.mark(11,'first')
        self.assertEqual(record,dict(ids=[(11,1)],mark='first'))
        self.assertEqual(self.rows()[-1][4],[[1,1,'worker',500]])
        self.tree.event(SimpleNamespace(udata=1,fflags=select.KQ_NOTE_EXIT,flags=0))
        self.assertRaises(OSError,self.tree.enroll,11,100,0)
        self.assertEqual(self.tree.enroll(11,105,0),2)
        self.assertEqual(self.rows()[-1],['i',2,1,5,0,False])

    def test_fork_rescan_precedes_a_simultaneous_boundary(self):
        # A real child can exit between a poll timeout and wait4. Exercise a
        # delivered event batch independently of that timing window.
        self.tree.scan(11)
        start = len(self.rows())
        self.kernel.children.side_effect = lambda pid: [22] if pid == 11 else []
        stream = Mock()
        stream.recv.return_value = b'{"mark":"edge"}\n'
        observer = launch['Observer'](self.tree,11,stream,False)
        read = SimpleNamespace(filter=select.KQ_FILTER_READ)
        fork = SimpleNamespace(filter=select.KQ_FILTER_PROC,fflags=select.KQ_NOTE_FORK,udata=1,flags=0)
        self.tree.queue.control.return_value = [read,fork]
        observer.poll(0)
        batch = self.rows()[start:]
        self.assertEqual([row[0] for row in batch[:4]], ['e','i','s','s'])
        self.assertEqual(batch[0][2:], [1,True,False,False])
        self.assertEqual(batch[1][4], 1)
        self.assertEqual([row[3] for row in batch[2:4]], ['', 'edge/check'])
        self.assertEqual(json.loads(stream.sendall.call_args.args[0]), {'mark':'edge','ids':[[11,1],[22,2]]})

    def test_frame_fragment_and_disconnect(self):
        stream = Mock()
        stream.recv.side_effect = [b'{"mark":"ed', b'ge"}\n', b'']
        observer = launch['Observer'](self.tree,11,stream,False)
        note = SimpleNamespace(filter=select.KQ_FILTER_READ)
        self.tree.queue.control.return_value = [note]
        observer.poll(0)
        stream.sendall.assert_not_called()
        observer.poll(0)
        self.assertEqual(json.loads(stream.sendall.call_args.args[0])['mark'],'edge')
        observer.receive()
        self.assertTrue(observer.lost)

    def test_exact_service_catalog_and_original_exit_watch(self):
        bundle = Mock()
        bundle.using.side_effect = [{99},{99,22,33},{99}]
        self.tree.scope = services['Scope'](bundle,'web')
        self.tree.scan(11)
        alias = self.tree.enroll(22,100,1)
        stream = Mock()
        stream.recv.return_value = b'{"enroll":true}\n'
        launch['Observer'](self.tree,11,stream,False).receive()
        self.assertEqual(self.tree.detached[22][1],alias)
        self.assertEqual(len(self.tree.identities),3)
        self.assertEqual(self.rows()[-1][3:5],[1,2])
        self.tree.scan(11)
        self.assertEqual(set(self.tree.live),{11,22,33})
        self.assertTrue(self.tree.scope.verify_exit())
        self.kernel.children.side_effect = lambda pid: [44] if pid==22 else []
        self.tree.scan(11)
        self.assertIn('detached coverage lost',self.rows()[-1][4])
        self.kernel.counters.return_value = (200,[10]*8)
        self.tree.scan(11)
        self.assertIn('detached coverage lost',self.rows()[-1][4])

    def test_unavailable_or_mismatched_detached_census(self):
        bundle = Mock()
        bundle.using.side_effect = [set(),{22},{22,33},OSError()]
        bundle.detached.return_value = False
        scope = services['Scope'](bundle,'web')
        scope.attach(self.tree)
        self.assertIn('unexpected detached helper count',self.rows()[-1][-1])
        scope.attach(self.tree)
        self.assertIn('detached identity unavailable',self.rows()[-1][-1])
        self.assertFalse(scope.verify_exit())

    def test_lost_observer_terminates_only_the_controlled_child(self):
        with patch.object(os,'kill') as kill, patch.object(os,'wait4') as wait:
            usage = SimpleNamespace(ru_utime=.1, ru_stime=.2)
            wait.side_effect = [(0,0,None),(900,0,usage)]
            self.assertEqual(launch['terminate'](900),(0,usage))
            self.assertEqual(kill.call_count,1)
            wait.side_effect = [(900,0,usage)]
            with patch('time.monotonic',side_effect=[0,3]):
                self.assertEqual(launch['terminate'](900),(0,usage))
            self.assertEqual(kill.call_count,3)

    def test_failed_channel_writes_an_interrupted_terminal(self):
        stream = Mock(fileno=lambda: 10, recv=lambda n:b'')
        event = SimpleNamespace(filter=select.KQ_FILTER_READ)
        exit_note = SimpleNamespace(filter=select.KQ_FILTER_PROC,fflags=select.KQ_NOTE_EXIT,udata=1,flags=0)
        self.tree.queue.control.side_effect = [[],[],[event],[exit_note]]
        with patch.object(os,'kill'), patch.object(os,'wait4') as wait:
            usage = SimpleNamespace(ru_utime=.1, ru_stime=.2)
            wait.side_effect = [(0,0,None),(11,0,usage)]
            self.assertEqual(launch['observe'](self.tree,11,stream,False),0)
        self.assertTrue(self.rows()[-1]['interrupted'])


class ServiceInode(unittest.TestCase):
    def test_executable_and_parent(self):
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)/'Contents'
            executable = folder/'MacOS'/'app'
            executable.parent.mkdir(parents=True)
            executable.touch()
            self.assertRaises(OSError,services['Bundle'],executable)
            path = folder/'Frameworks'/'Test.framework'/'Versions'/'A'/'Helpers'/'chrome_crashpad_handler'
            path.parent.mkdir(parents=True)
            path.touch()
            bundle = services['Bundle'](executable)
            with path.open('rb'):
                self.assertIn(os.getpid(),bundle.using())
            self.assertFalse(bundle.detached(os.getpid()))
            bundle.lib = Mock()
            bundle.lib.proc_listpidspath.return_value = 512
            self.assertRaises(OSError,bundle.using)
            bundle.lib.proc_pidinfo.return_value = 0
            bundle.lib.proc_pidpath.return_value = 0
            self.assertRaises(OSError,bundle.detached,22)


class Holder(unittest.TestCase):
    def test_python_entry_point_and_steady_poll(self):
        with tempfile.TemporaryDirectory() as work, socket.socket(socket.AF_UNIX) as server:
            path = Path(work)/'journal'
            address = str(Path(work)/'link')
            server.bind(address)
            server.listen(1)
            env = dict(FLOW_PROCESS_MODE='full', FLOW_PROCESS_EXECUTABLE='/usr/bin/python3',
                       FLOW_PROCESS_RAW=str(path), FLOW_PROCESS_SOCKET=address)
            args = ['launcher','-ISB','-c','import time; time.sleep(.12)']
            # The unit test needs its own descriptors. A separate real-pipe
            # regression checks that Playwright's descriptors survive exec.
            with patch.dict(os.environ,env), patch.object(sys,'argv',args), patch.object(os,'close'):
                with self.assertRaises(SystemExit) as result:
                    runpy.run_path(str(files[2]),run_name='__main__')
            self.assertEqual(result.exception.code, 0)
            rows = list(map(json.loads,path.read_text().splitlines()))
            self.assertTrue(any(x[0]=='d' for x in rows[1:-1]))
            self.assertEqual(rows[-1]['wait4Us'], rows[-1]['childrenUs'])


if __name__ == '__main__':
    status = unittest.main(exit=False)
    sys.settrace(None)
    reports = list(map(inventory, files))
    if os.environ.get('FLOW_PYTHON_COVERAGE'):
        Path(os.environ['FLOW_PYTHON_COVERAGE']).write_text(json.dumps(reports)+'\n')
    assert all(not x['missed'] and not x['uncalled'] for x in reports), reports
    sys.exit(not status.result.wasSuccessful())
