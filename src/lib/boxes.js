import { env } from 'cloudflare:workers';
import { crateFromParams } from './crate.js';

export const LIST_LIMIT = 60;
const DAILY_POSTS = 5;
const REPORTS_TO_HIDE = 3;
const DAY = 86400;

// ja: 名前に含まれていたら載せない語。ひらがな・小文字にそろえ、空白と記号を除いた形で書く。
// ja: 部分一致で調べるため、普通の名前の一部になりうる短い語（「かす」など）は入れない。
const NG_WORDS = ['死ね', '氏ね', '殺す', 'ころす', 'ちんこ', 'ちんぽ', 'まんこ', 'せっくす', 'sex', 'fuck', 'shit', 'bitch', 'nigger', 'nigga', 'cunt', 'faggot', 'porn', 'ぽるの', 'れいぷ', '強姦', 'きちがい', '気違い', '池沼', 'がいじ', '支那'];
// ja: 宣伝の書き込みを防ぐため、URL やドメインに見える名前も載せない。
const LINK = /https?:|www\.|[a-z0-9-]+\.(com|net|org|jp|io|me|co|xyz|info|link|ly|gg|tv)\b/;

const normalize = name => name.normalize('NFKC').toLowerCase().replace(/[\u30a1-\u30f6]/g, char => String.fromCharCode(char.charCodeAt(0) - 0x60));

export function allowedName(name) {
  const normal = normalize(name);
  if (LINK.test(normal)) return false;
  const compact = normal.replace(/[\s\p{P}\p{S}]/gu, '');
  return !NG_WORDS.some(word => compact.includes(word));
}

export const json = (status, body) => new Response(body ? JSON.stringify(body) : null, { status, headers: body ? { 'content-type': 'application/json' } : {} });

// ja: 書き込みは JSON に限る。ほかのサイトのフォームや画像から、訪れた人の IP で投稿や通報をさせないため（JSON はプリフライトで止まる）。
export async function readJson(request) {
  if (request.headers.get('content-type') !== 'application/json') return null;
  return request.json().catch(() => null);
}

const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
const sha256 = async text => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

// ja: IPv6 は利用者ごとに /64 をまるごと割り当てられることが多く、末尾を変えるだけで別の IP になるため、/64 単位で数える。
function network(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::').map(part => part ? part.split(':') : []);
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
  return `${groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(':')}::/64`;
}

async function ipHash(ip) {
  const salt = await env.DB.prepare("SELECT value FROM meta WHERE key = 'ip_salt'").first('value');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(salt), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(network(ip ?? ''))));
}

export const boxId = value => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

export async function listBoxes() {
  const { results } = await env.DB.prepare('SELECT id, ids, owner FROM boxes WHERE hidden = 0 ORDER BY id DESC LIMIT ?').bind(LIST_LIMIT).all();
  return results.map(row => ({ id: row.id, ids: row.ids.split(',').map(Number), owner: row.owner }));
}

// ja: 戻り値の error は、画面に出す文言を選ぶための種類。
// ja: 確かめてから書くと、同時に届いた投稿が上限をすり抜けるため、確かめと書き込みを1つのトランザクション（batch）で行う。
// ja: replace に載せている箱の番号とトークンがあれば、その行の曲・名前・トークンを書き換える。番号と載せた日時は変えないため、一覧での位置は変わらない。入れ替えは箱が増えないため、投稿数の上限に数えない。
// ja: 通報は前の中身に向けたものなので、書き換えた同じ batch の中で消す。書き換えなかったときに消すと、トークンを知らない人が他人の箱の通報を消せてしまう。
// ja: 通報で外れた箱は入れ替えの対象にせず、新しく載せる扱いにする。中身を変えて上限の外で一覧に戻せないようにするため。
export async function addBox(body, ip) {
  const crate = Array.isArray(body?.ids) && typeof body.owner === 'string' ? crateFromParams(new URLSearchParams({ t: body.ids.join(','), n: body.owner })) : null;
  if (!crate) return { error: 'invalid' };
  if (!allowedName(crate.owner)) return { error: 'name' };
  const ids = crate.ids.join(',');
  const now = Math.floor(Date.now() / 1000);
  const token = hex(crypto.getRandomValues(new Uint8Array(24)));
  const tokenHash = await sha256(token);
  const replaceId = boxId(body.replace?.id);
  if (replaceId && typeof body.replace.token === 'string' && body.replace.token.length <= 64) {
    const [replaced] = await env.DB.batch([
      env.DB.prepare('UPDATE boxes SET ids = ?, owner = ?, token_hash = ? WHERE id = ? AND token_hash = ? AND hidden = 0 AND NOT EXISTS (SELECT 1 FROM boxes WHERE ids = ? AND owner = ?) RETURNING id').bind(ids, crate.owner, tokenHash, replaceId, await sha256(body.replace.token), ids, crate.owner),
      env.DB.prepare('DELETE FROM reports WHERE box_id = ? AND changes() = 1').bind(replaceId),
    ]);
    if (replaced.results[0]) return { id: replaced.results[0].id, token };
  }
  const ipKey = await ipHash(ip);
  const [, added] = await env.DB.batch([
    env.DB.prepare('DELETE FROM posts WHERE created_at < ?').bind(now - DAY),
    env.DB.prepare('INSERT INTO boxes (ids, owner, token_hash, created_at) SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM posts WHERE ip_hash = ?) < ? ON CONFLICT DO NOTHING RETURNING id').bind(ids, crate.owner, tokenHash, now, ipKey, DAILY_POSTS),
    env.DB.prepare('INSERT INTO posts (ip_hash, created_at) SELECT ?, ? WHERE changes() = 1').bind(ipKey, now),
  ]);
  if (added.results[0]) return { id: added.results[0].id, token };
  const duplicate = await env.DB.prepare('SELECT 1 FROM boxes WHERE ids = ? AND owner = ?').bind(ids, crate.owner).first();
  return { error: duplicate ? 'duplicate' : 'limit' };
}

export async function removeBox(id, token) {
  if (typeof token !== 'string' || token.length > 64) return false;
  const { meta } = await env.DB.prepare('DELETE FROM boxes WHERE id = ? AND token_hash = ?').bind(id, await sha256(token)).run();
  return meta.changes > 0;
}

// ja: 別々の IP から REPORTS_TO_HIDE 件の通報が集まった箱は、一覧から外す。
export async function reportBox(id, ip) {
  const ipKey = await ipHash(ip);
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO reports (box_id, ip_hash) SELECT id, ? FROM boxes WHERE id = ?').bind(ipKey, id),
    env.DB.prepare('UPDATE boxes SET hidden = 1 WHERE id = ? AND (SELECT count(*) FROM reports WHERE box_id = ?) >= ?').bind(id, id, REPORTS_TO_HIDE),
  ]);
}
