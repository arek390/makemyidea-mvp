#!/usr/bin/env python3
"""Selective rollback of stage 1. Dry run by default; --apply restores code only."""
from pathlib import Path
import hashlib, json, sys, tarfile, os
snapshot = Path(__file__).resolve().parent
repo = Path('/Users/arkadiuszlupierz/dev/makemyideawork')
changes = json.loads((snapshot / 'changed-files.json').read_text())
archive = snapshot / 'code-before.tar.gz'
if hashlib.sha256(archive.read_bytes()).hexdigest() != '3f4d3079678c02b378c1e25963ce62104c7282ae7713e8610eedd799d2253f42':
    raise SystemExit('Snapshot archive hash mismatch; no files changed.')
for name, expected in changes['post_sha256'].items():
    target = repo / name
    if not target.is_file() or hashlib.sha256(target.read_bytes()).hexdigest() != expected:
        raise SystemExit('Code changed after stage 1; refusing to overwrite: ' + name)
for name in changes['modified']:
    print('RESTORE ' + name)
for name in changes['added']:
    print('REMOVE ' + name)
if sys.argv[1:] != ['--apply']:
    print('Dry run only. Pass --apply to restore these files; LIVE data and approvals are untouched.')
    raise SystemExit(0)
with tarfile.open(archive) as tar:
    for name in changes['modified']:
        member = tar.getmember(name)
        target = repo / name
        tmp = target.with_name(target.name + '.stage1-rollback.tmp')
        tmp.write_bytes(tar.extractfile(member).read())
        os.chmod(tmp, member.mode)
        os.replace(tmp, target)
for name in changes['added']:
    (repo / name).unlink()
print('Stage 1 rolled back. Session data, approvals, ledger and unrelated edits were not changed.')
