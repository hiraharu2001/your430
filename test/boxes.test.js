import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { access, cp, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// ja: ビルドした Worker を、テストごとに作り直す空の手元 D1 で wrangler dev に載せ、HTTP で呼ぶ。
const root = fileURLToPath(new URL('..', import.meta.url));
const wrangler = join(root, 'node_modules/wrangler/bin/wrangler.js');
const config = join(root, 'dist/server/wrangler.json');
// ja: wrangler dev は CF-Connecting-IP を送り手の IP として扱うため、ヘッダーで IP を変えられる。
const POSTER = '203.0.113.1';
const REPORTERS = ['203.0.113.11', '203.0.113.12', '203.0.113.13', '203.0.113.14'];

let work;
let count = 0;
let server = null;
let env;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().on('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

// ja: wrangler は自分のプロセスグループで起動しているため、グループごと止めると子の workerd も止まる。
function kill(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

async function stop() {
  if (!server) return;
  const { child } = server;
  server = null;
  if (child.exitCode === null && child.signalCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    kill(child, 'SIGTERM');
    await Promise.race([exited, sleep(5000)]);
  }
  kill(child, 'SIGKILL');
}

// ja: テストが途中で止められても、起動した wrangler を残さない。
process.once('exit', () => server && kill(server.child, 'SIGKILL'));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));

before(async () => {
  await access(config).catch(() => {
    throw new Error('dist/server/wrangler.json がない。先に pnpm build を実行する');
  });
  work = await mkdtemp(join(tmpdir(), 'your430-test-'));
  env = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: join(work, 'logs') };
  // ja: マイグレーションは一度だけ当て、テストごとにその複製を使う。
  await promisify(execFile)(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'your430', '--local', '-c', config, '--persist-to', join(work, 'template')], { cwd: root, env });
});

after(async () => {
  await stop();
  if (work) await rm(work, { recursive: true, force: true });
});

beforeEach(async () => {
  const state = join(work, `state-${++count}`);
  await cp(join(work, 'template'), state, { recursive: true });
  const port = await freePort();
  const child = spawn(process.execPath, [wrangler, 'dev', '-c', config, '--persist-to', state, '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(await freePort()), '--show-interactive-dev-session=false'], { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  server = { child, base: `http://127.0.0.1:${port}` };
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`wrangler dev が止まった:\n${output}`);
    if (await fetch(`${server.base}/boxes`).then(response => response.ok, () => false)) return;
    await sleep(200);
  }
  throw new Error(`wrangler dev が 30 秒で起動しなかった:\n${output}`);
});

afterEach(stop);

const box = (seed, owner) => ({ ids: Array.from({ length: 9 }, (_, i) => seed * 100 + i + 1), owner });
const entry = (id, crate) => ({ id, ...crate });
const byId = list => list.toSorted((a, b) => a.id - b.id);

async function call(method, path, body, ip = POSTER) {
  const response = await fetch(server.base + path, { method, headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const publish = (crate, replace) => call('POST', '/api/boxes', replace ? { ...crate, replace } : crate);
const unpublish = async (id, token) => (await call('DELETE', `/api/boxes/${id}`, { token })).status;

async function report(id, ip) {
  assert.equal((await call('POST', `/api/boxes/${id}/report`, {}, ip)).status, 204);
}

async function created(crate, replace) {
  const { status, body } = await publish(crate, replace);
  assert.equal(status, 201, JSON.stringify(body));
  return body;
}

async function listed() {
  const html = await (await fetch(`${server.base}/boxes`)).text();
  return [...html.matchAll(/<li class="board-crate"([^>]*)>([\s\S]*?)<\/li>/g)].map(([, attributes, inner]) => ({
    id: Number(/data-box="(\d+)"/.exec(attributes)[1]),
    ids: /data-ids="([\d,]+)"/.exec(attributes)[1].split(',').map(Number),
    owner: /<span class="board-name">([\s\S]*?) の 430<\/span>/.exec(inner)[1],
  }));
}

test('箱を入れ替えても、一覧での位置は変わらず中身だけが変わる', async () => {
  const a = await created(box(1, 'a'));
  const b = await created(box(2, 'b'));
  const c = await created(box(3, 'c'));
  const replaced = await created(box(4, 'a2'), a);
  assert.equal(replaced.id, a.id);
  assert.deepEqual(await listed(), [entry(c.id, box(3, 'c')), entry(b.id, box(2, 'b')), entry(a.id, box(4, 'a2'))]);
});

test('入れ替えたあとは、新しいトークンで下ろせ、古いトークンでは下ろせない', async () => {
  const a = await created(box(1, 'a'));
  const replaced = await created(box(2, 'a'), a);
  assert.equal(await unpublish(replaced.id, a.token), 404);
  assert.equal(await unpublish(replaced.id, replaced.token), 204);
  assert.deepEqual(await listed(), []);
});

test('入れ替えた箱を、もう一度入れ替えられる', async () => {
  const a = await created(box(1, 'a'));
  const first = await created(box(2, 'a'), a);
  const second = await created(box(3, 'a'), first);
  assert.deepEqual(await listed(), [entry(second.id, box(3, 'a'))]);
  assert.equal(await unpublish(second.id, second.token), 204);
});

test('下ろしてから載せ直した箱は、先頭に並ぶ', async () => {
  const a = await created(box(1, 'a'));
  const b = await created(box(2, 'b'));
  const c = await created(box(3, 'c'));
  assert.equal(await unpublish(a.id, a.token), 204);
  // ja: 下ろした箱の番号とトークンがブラウザに残っていた場合も含めて確かめるため、replace に渡す。
  const again = await created(box(1, 'a'), a);
  assert.deepEqual(await listed(), [entry(again.id, box(1, 'a')), entry(c.id, box(3, 'c')), entry(b.id, box(2, 'b'))]);
});

test('通報が2件付いた箱を入れ替えると通報が消え、そのあと2件の通報が付いても一覧に残る', async () => {
  const a = await created(box(1, 'a'));
  await report(a.id, REPORTERS[0]);
  await report(a.id, REPORTERS[1]);
  const replaced = await created(box(2, 'a'), a);
  await report(replaced.id, REPORTERS[2]);
  await report(replaced.id, REPORTERS[3]);
  assert.deepEqual(await listed(), [entry(replaced.id, box(2, 'a'))]);
});

test('通報で外れた箱は書き換えられず、新しく載せる扱いになって上限に数える', async () => {
  const a = await created(box(1, 'a'));
  const fillers = [];
  for (const seed of [2, 3, 4]) fillers.push(await created(box(seed, `f${seed}`)));
  for (const ip of REPORTERS.slice(0, 3)) await report(a.id, ip);
  const again = await created(box(5, 'a'), a);
  assert.notEqual(again.id, a.id);
  assert.deepEqual(await listed(), [entry(again.id, box(5, 'a')), entry(fillers[2].id, box(4, 'f4')), entry(fillers[1].id, box(3, 'f3')), entry(fillers[0].id, box(2, 'f2'))]);
  assert.deepEqual(await publish(box(6, 'f6')), { status: 429, body: { error: 'limit' } });
  // ja: 外れた箱のトークンが前のままなら、その行は書き換えられていない。
  assert.equal(await unpublish(a.id, a.token), 204);
});

test('同じ曲と名前の箱がすでにあるときは入れ替えず、元の箱が残る', async () => {
  const a = await created(box(1, 'a'));
  const b = await created(box(2, 'b'));
  assert.deepEqual(await publish(box(2, 'b'), a), { status: 409, body: { error: 'duplicate' } });
  assert.deepEqual(await listed(), [entry(b.id, box(2, 'b')), entry(a.id, box(1, 'a'))]);
  assert.equal(await unpublish(a.id, a.token), 204);
});

test('1日5箱の上限に達したあとも入れ替えられ、新しく載せるのは断られる', async () => {
  const boxes = [];
  for (const seed of [1, 2, 3, 4, 5]) boxes.push(await created(box(seed, `n${seed}`)));
  assert.deepEqual(await publish(box(6, 'n6')), { status: 429, body: { error: 'limit' } });
  const replaced = await created(box(7, 'n1'), boxes[0]);
  assert.deepEqual(await publish(box(8, 'n8')), { status: 429, body: { error: 'limit' } });
  assert.deepEqual(byId(await listed()), byId([entry(replaced.id, box(7, 'n1')), ...boxes.slice(1).map((added, i) => entry(added.id, box(i + 2, `n${i + 2}`)))]));
});

test('入れ替えは、1日の上限に数えない', async () => {
  const boxes = [];
  for (const seed of [1, 2, 3, 4]) boxes.push(await created(box(seed, `n${seed}`)));
  await created(box(5, 'n1'), boxes[0]);
  await created(box(6, 'n6'));
  assert.deepEqual(await publish(box(7, 'n7')), { status: 429, body: { error: 'limit' } });
});

test('トークンが合わない入れ替えでは、その箱の通報は消えない', async () => {
  const a = await created(box(1, 'a'));
  await report(a.id, REPORTERS[0]);
  await report(a.id, REPORTERS[1]);
  const other = await created(box(2, 'a'), { id: a.id, token: 'wrong' });
  await report(a.id, REPORTERS[2]);
  assert.deepEqual(await listed(), [entry(other.id, box(2, 'a'))]);
});
