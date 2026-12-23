import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const driver=fileURLToPath(new URL('./pty-test.py',import.meta.url));
for(const scenario of ['legacy-sigint','status-send-end','ctrl-c','os-sigint','eof']) {
  test(`real interactive PTY process: ${scenario} (DEMO, no API)`,()=>{
    const result=spawnSync('python3',[driver,process.execPath,scenario],{
      encoding:'utf8',timeout:25000,env:{...process.env,OPENAI_API_KEY:''},maxBuffer:1000000});
    assert.ifError(result.error);
    assert.equal(result.status,0,result.stderr||result.stdout);
    const report=JSON.parse(result.stdout);
    assert.equal(report.ok,true);assert.equal(report.apiCalls,0);
  });
}
