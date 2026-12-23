"""Real macOS/Linux terminal subprocess regression. Never invokes live or OpenAI."""
import errno
import json
import os
import pathlib
import pty
import re
import select
import shutil
import signal
import sys
import tempfile
import time

node, scenario = sys.argv[1:]
cli = pathlib.Path(__file__).with_name('cli.mjs').resolve()
scratch = pathlib.Path(tempfile.mkdtemp(prefix='natural-pty-'))
demo_root = None
pid = None
status = None
output = b''


def read_some(timeout=.1):
    global output
    if select.select([fd], [], [], timeout)[0]:
        try:
            output += os.read(fd, 65536)
        except OSError as error:
            if error.errno != errno.EIO:
                raise


def wait_for(marker):
    limit = time.monotonic() + 12
    while marker.encode() not in output:
        read_some()
        assert time.monotonic() < limit, ('Missing marker', marker, output.decode(errors='replace'))


def alive():
    global status
    found, code = os.waitpid(pid, os.WNOHANG)
    if found:
        status = code
    return not found


def finish():
    limit = time.monotonic() + 12
    while alive():
        read_some()
        assert time.monotonic() < limit, 'Child failed to exit'
    read_some(0)


try:
    if scenario == 'legacy-sigint':
        # Exact old readline construction and rl-only SIGINT handler; no app/API.
        source = scratch / 'legacy.mjs'
        source.write_text('''import readline from 'node:readline';
import fs from 'node:fs/promises';
const rl=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
rl.on('SIGINT',()=>rl.close());
console.log('LEGACY_READY terminal='+rl.terminal);
try { for await(const line of rl) { if(line==='/end')break; } }
finally { await fs.writeFile(process.argv[2],'finalized'); }
''')
        args = [node, str(source), str(scratch / 'summary')]
    else:
        args = [node, str(cli), 'demo']
    pid, fd = pty.fork()
    if pid == 0:
        os.execv(node, args)
    if scenario == 'legacy-sigint':
        wait_for('LEGACY_READY terminal=false')
        read_some(.3)
        assert alive(), 'Original readline exited before any signal'
        os.write(fd, b'\x03')
        finish()
        assert os.WIFSIGNALED(status) and os.WTERMSIG(status) == signal.SIGINT
        assert not (scratch / 'summary').exists(), 'Legacy finally unexpectedly ran'
    else:
        wait_for('Oczekuję na wiadomość użytkownika.')
        wait_for('Ty> ')
        text = output.decode(errors='replace')
        assert 'stdin TTY=true' in text
        demo_root = pathlib.Path(re.search(r'Dane: ([^\r\n]+)', text).group(1))
        read_some(.5)
        assert alive(), 'CLI exited while awaiting first user input'
        assert not (demo_root / 'summary.json').exists()
        if scenario == 'status-send-end':
            os.write(fd, b'/status\n')
            wait_for('brak odpowiedzi facylitatora')
            read_some(.2)
            assert alive()
            os.write(fd, b'Mam trzy czujniki.\n/send\n')
            wait_for('DEMO: odpowiedź kontrolowana')
            os.write(fd, b'/end\n')
        elif scenario == 'ctrl-c':
            os.write(fd, b'\x03')
        elif scenario == 'os-sigint':
            os.kill(pid, signal.SIGINT)
        elif scenario == 'eof':
            os.write(fd, b'\x04')
        finish()
        assert os.WIFEXITED(status) and os.WEXITSTATUS(status) == 0, output.decode(errors='replace')
        assert b'KONIEC Natural E2E:' in output
        summary = json.loads((demo_root / 'summary.json').read_text())
        export = json.loads((demo_root / 'export.json').read_text())
        expected = 1 if scenario == 'status-send-end' else 0
        assert summary['turnCount'] == expected
        assert summary['usage']['calls'] == expected * 2
        assert summary['usage']['usd'] == 0
        assert len(export['session']['messages']) == expected * 2
        assert not list((demo_root / 'wire').iterdir())
        if scenario in ['ctrl-c', 'os-sigint']:
            assert b'KONIEC Natural E2E: SIGINT' in output
    print(json.dumps({'ok': True, 'scenario': scenario, 'apiCalls': 0}))
finally:
    if pid and status is None:
        try:
            os.kill(pid, signal.SIGKILL)
            os.waitpid(pid, 0)
        except ProcessLookupError:
            pass
    if demo_root:
        shutil.rmtree(demo_root.parent)
    shutil.rmtree(scratch)
