import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import test from 'node:test';
import { promisify } from 'node:util';
import { errorHandler } from '../dist/middleware/errorHandler.js';

const run = promisify(execFile);
const cwd = new URL('../', import.meta.url);

test('production CORS configuration requires an HTTPS application frontend origin', async () => {
  const env = { ...process.env, NODE_ENV: 'production', PORT: '5000' };
  const args = ['--input-type=module', '-e', "import './dist/config/env.js'"];
  await assert.rejects(run(process.execPath, args, {
    cwd, env: { ...env, FRONTEND_URL: 'http://staff.example.invalid' },
  }), error => {
    assert.match(error.stderr, /FRONTEND_URL.*HTTPS/);
    return true;
  });
  await run(process.execPath, args, { cwd, env: { ...env, FRONTEND_URL: 'https://staff.example.invalid' } });
});

test('late request errors close the response without forwarding sensitive driver errors', t => {
  const log = t.mock.method(console, 'error', () => {});
  const res = { headersSent: true, destroy: t.mock.fn() };
  const next = t.mock.fn();
  errorHandler(new Error('synthetic driver credential detail'), {}, res, next);
  assert.equal(res.destroy.mock.callCount(), 1);
  assert.equal(next.mock.callCount(), 0);
  assert.deepEqual(log.mock.calls[0].arguments, ['Unhandled request error.']);
});
