"""Generate local, source-bound line coverage and the independent Darwin calibration."""
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import tempfile

folder = Path(__file__).parent.resolve()
repo = folder.parents[2]
source = folder.relative_to(repo)
base = os.environ.get('FLOW_COVERAGE_BASE','622bcff337c4a3961cfdd46c9473301751502d6d')
wrappers = {'apps/desktop/test/session.mjs', 'tests/bench/sweep/lib.mjs'}


def read(*args):
    return subprocess.check_output(args,cwd=repo,text=True).strip()


def changed(path):
    patch = read('git','diff','--unified=0',base,'--',path)
    lines = set()
    for start, count in re.findall(r'^@@ [^ ]+ \+(\d+)(?:,(\d+))? @@',patch,re.M):
        lines.update(range(int(start),int(start)+int(count or 1)))
    assert lines, path
    return lines


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def js_rows(lcov):
    entries = {}
    for raw in lcov.splitlines():
        if raw.startswith('SF:'):
            path = raw[3:]
            entries[path] = {}
        if raw.startswith('DA:'):
            number, count = raw[3:].split(',')[:2]
            entries[path][int(number)] = int(count)
    expected = wrappers | {str(p.relative_to(repo)) for p in folder.glob('process-*.mjs')
                           if not p.name.endswith('.test.mjs')}
    assert set(entries) == expected, {'missing':sorted(expected-set(entries)), 'extra':sorted(set(entries)-expected)}
    for path, counts in sorted(entries.items()):
        selected = changed(path) if path in wrappers else set(counts)
        assert selected and selected <= set(counts), path
        covered = {n for n in selected if counts[n] > 0}
        yield dict(path=path,sha256=digest(repo/path),executable=sorted(selected),
                   covered=sorted(covered),missed=sorted(selected-covered),
                   scope='added lines' if path in wrappers else 'all lines')


def run():
    assert sys.platform=='darwin' and __debug__
    parent = repo/'test-results/coverage/observer'
    parent.mkdir(exist_ok=True,parents=True)
    out = Path(tempfile.mkdtemp(prefix='capture-',dir=parent))
    command = ['node','--test','--experimental-test-coverage','--test-reporter=lcov',
               '--test-coverage-include='+str(source/'process-*.mjs'),
               *['--test-coverage-include='+p for p in sorted(wrappers)],
               '--test-coverage-exclude=**/*.test.mjs', 'tests/bench/sweep/cpu.test.mjs',
               *[str(p.relative_to(repo)) for p in sorted(folder.glob('process-*.test.mjs'))]]
    environ = dict(os.environ,FLOW_PYTHON_COVERAGE=str(out/'darwin.json'),
                   FLOW_CALIBRATION_DIR=str(out/'calibration'))
    command[4:4] = ['--test-reporter-destination=stdout','--test-reporter=spec',
                     '--test-reporter-destination=stderr']
    result = subprocess.run(command,env=environ,cwd=repo,capture_output=True,text=True)
    (out/'v8.info').write_text(result.stdout)
    if result.returncode:
        (out/'failures.log').write_text(result.stderr)
        raise RuntimeError(f"Observer tests failed. Inspect {out.relative_to(repo)}/failures.log")
    files = list(js_rows(result.stdout))
    python = json.loads((out/'darwin.json').read_text())
    for item in python:
        item.update(path=str(source/item['path']),scope='all executable lines and code objects')
    files.extend(python)
    defects = {r['path']:dict(missed=r['missed'],uncalled=r.get('uncalled'),lines=len(r['executable']))
               for r in files if not r['executable'] or r['missed'] or r.get('uncalled')}
    if defects:
        raise RuntimeError(f"Coverage gaps against {base} in {out.relative_to(repo)}: {defects}")
    evidence = {str(f.relative_to(parent)):digest(f) for f in out.rglob('*') if f.is_file()}
    return parent,dict(command=command,status=result.returncode,commit=read('git','rev-parse','HEAD'),
                       commandPython=['/usr/bin/python3','-ISB',str(source/'process-darwin.test.py')],
                       comparison=read('git','rev-parse',base),node=read('node','--version'),
                       v8=read('node','-p','process.versions.v8'),python=platform.python_version(),
                       files=files,evidence=evidence)


if __name__ == '__main__':
    folder_out, report = run()
    (folder_out/'coverage.json').write_text(json.dumps(report,indent=2)+'\n')
