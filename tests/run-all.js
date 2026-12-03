// Runs every automated test suite against throwaway databases and prints a summary.
//   node tests/run-all.js            (about 2 minutes; needs nothing but Node.js)
// Each suite starts its own server with a fresh demo database, and the fake courier servers it needs, then stops them again.
// Your real data folder is never touched.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-tests-'));
const SUITES = [
  { name: 'Finance, expenses, reports, profit & loss, storefront CMS', test: 'test-finance.js', port: 3100 },
  { name: 'Courier engine (Sandbox and Custom API)', test: 'test-couriers.js', port: 3100, mocks: ['mock-courier.js'], env: { MP_ALLOW_INSECURE_COURIER_URLS: '1', MP_ALLOW_PRIVATE_COURIER_URLS: '1' } },
  { name: 'Ready-made courier connectors (Leopards, PostEx)', test: 'test-presets.js', port: 3100, mocks: ['mock-presets.js'], env: { MP_PRESET_BASE_LEOPARDS: 'http://127.0.0.1:4001/api/', MP_PRESET_BASE_POSTEX: 'http://127.0.0.1:4002/services/integration/api/order' } },
  { name: 'Bulk product import, exports and seller backup', test: 'test-bulk.js', port: 3100, mocks: ['mock-images.js'], env: { MP_ALLOW_INSECURE_COURIER_URLS: '1', MP_ALLOW_PRIVATE_COURIER_URLS: '1' } },
  { name: 'Courier and photo URLs must be public https', test: 'ssrf-test.js', port: 3101 },
];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function ready(port) { for (let i = 0; i < 90; i++) { try { await fetch(`http://localhost:${port}/api/site`); return true; } catch { await wait(1000); } } return false; }

(async () => {
  let failed = 0; const started = [];
  const stop = () => started.forEach((p) => { try { p.kill(); } catch { /* already gone */ } });
  process.on('exit', stop);
  for (const s of SUITES) {
    const data = path.join(tmp, s.test.replace(/\W/g, '_')); fs.mkdirSync(data, { recursive: true });
    const procs = (s.mocks || []).map((m) => spawn(process.execPath, [path.join(__dirname, m)], { stdio: 'ignore' }));
    const server = spawn(process.execPath, [path.join(root, 'server', 'server.js')], { stdio: 'ignore', env: { ...process.env, MP_DATA_DIR: data, PORT: String(s.port), MP_COURIER_SYNC_MIN: '0', ...(s.env || {}) } });
    started.push(server, ...procs);
    process.stdout.write(`\n== ${s.name}\n`);
    if (!(await ready(s.port))) { console.log('   server did not start'); failed++; stop(); continue; }
    const r = spawnSync(process.execPath, [path.join(__dirname, s.test), data], { encoding: 'utf8', env: { ...process.env, TEST_PORT: String(s.port) } });
    process.stdout.write((r.stdout || '').split('\n').map((l) => '   ' + l).join('\n') + (r.stderr ? '\n' + r.stderr : ''));
    if (r.status !== 0) failed++;
    server.kill(); procs.forEach((p) => p.kill()); await wait(1500);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed ? `\n${failed} suite(s) FAILED` : '\nAll suites passed');
  process.exit(failed ? 1 : 0);
})();
