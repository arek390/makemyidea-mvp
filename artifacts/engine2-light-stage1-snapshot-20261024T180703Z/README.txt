Snapshot before Engine 2 Light stage 1.
127 code/config/documentation files archived; no environment files, LIVE histories, approvals, ledger or JSON data fixtures copied. Excluded files remain in place and are protected by hashes.

Code before: code-before.tar.gz and source-sha256.json.
Original Git state: git-status-before.txt and git-head.txt.
Inventory: untracked-light-files.txt, excluded-paths.json.
All 14 edited/added implementation/documentation/test paths: changed-files.json.

Selective rollback preview:
python3 /Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-light-stage1-snapshot-20261024T180703Z/rollback.py

Restore the pre-refactor implementation:
python3 /Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-light-stage1-snapshot-20261024T180703Z/rollback.py --apply

Rollback checks post-change hashes and refuses to overwrite later edits. It restores only the 9 modified source/docs/test files and removes the 5 newly added source/test files. It does not restore/reset LIVE data, approvals, ledger, or unrelated changes. Keep unchanged excluded dependencies alongside the archived code.
