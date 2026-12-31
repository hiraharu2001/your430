import { CRATE_SIZE, SAMPLE, crateFromParams, crateLabel, crateQuery, itunes as fetchSongs, lookup as fetchCrate } from '../lib/crate.js';

const DEFAULT_TINT = { color: '#567c77', glow: '#9dbab2' };
const $ = id => document.getElementById(id);
const CLIP_LENGTH = 30;
const pad = value => String(value).padStart(2, '0');
const time = seconds => `${Math.floor(seconds / 60)}:${pad(Math.floor(seconds % 60))}`;
const esc = value => String(value).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
// ja: 表示の大きさに合わせて、mzstatic の URL で画像の解像度を指定する。
const sized = (song, size) => song.art.replace('600x600bb', `${size}x${size}bb`);
const cover = (song, size = 600) => `<div class="artwork"><img src="${esc(sized(song, size))}" alt="" loading="lazy" crossorigin="anonymous"></div>`;
const record = song => `<span class="vinyl" aria-hidden="true" style="--record-color:${song.color}"><span class="vinyl-spin"><span class="vinyl-label">YOUR430<strong>30″</strong>ONE GOOD FIND.</span></span></span>`;
const withTint = song => ({ ...song, ...DEFAULT_TINT });
const player = new Audio();
let view = 'share';
let collection = [];
let owner = SAMPLE.owner;
let focused = 0;
let current = -1;
let elapsed = 0;
let playing = false;
let continuous = false;
// ja: 通し再生を始めた曲。経過時間・進行バー・次の曲は、この曲を起点に9曲を一周する順で数える。
let playStart = 0;
const order = index => (index - playStart + CRATE_SIZE) % CRATE_SIZE;
let draft = Array(CRATE_SIZE).fill(null);
let selectedSlot = 0;
let candidate = null;
// ja: 新しい箱の下書きは localStorage に置き、タブを閉じても後日つづきから選べるようにする。
// ja: 作成画面にいる目印と編集中の下書きは sessionStorage に置く。編集中の下書きは、開いていた箱のタブだけで続けるため。
// ja: おひろめした箱は localStorage に覚え、同じブラウザでその箱のリンクを開いたときだけ編集できるようにする。
// ja: 目印には開いていた URL を持たせ、同じタブで別の共有リンクを開いたときは作成画面に戻さない。
const DRAFT_KEY = 'your430:draft';
const OPEN_KEY = 'your430:open';
const OWN_KEY = 'your430:own';
// ja: みんなの箱に載せた箱は、共有 URL の問い合わせ部分ごとに、一覧での番号と取り下げ用のトークンを覚える。
const PUBLISHED_KEY = 'your430:published';
let editing = false;
let saveFailed = false;
let results = [];
let searchTimer;
let searchSeq = 0;
// ja: iTunes API の呼び出しを減らすため、一度検索した語の結果をページを開いている間だけ覚えておく。
const searchCache = new Map();
// ja: 制限に達したら、この時刻までは呼ばずに待ち、過ぎたら自動で検索し直す。
// ja: 止められている間に呼ぶと解けるのが遅れるおそれがあるため、待ち時間は失敗のたびに倍にし（15秒〜2分）、成功したら戻す。
let searchPausedUntil = 0;
let searchBackoff = 15000;
// ja: iTunes API は約20回/分の制限があるため、入力が止まってから検索する。スマホで1文字ずつ打つ間隔より長くとる。
const SEARCH_DELAY = 700;
// ja: 検索に失敗した理由。成功したら空に戻す。
let searchFailed = '';
// ja: 共有された箱を読めず見本を出しているあいだは、コピーするリンクを元の URL のままにする。
let unreadUrl = null;
let auditionPlaying = false;
let auditionElapsed = 0;
let toastTimeout;
let drag = null;
let ignoreClickUntil = 0;

function notify(message) {
  clearTimeout(toastTimeout);
  // ja: 同じ文面でも読み上げ直されるよう、いったん空にしてから次の描画で入れる。
  $('toast').textContent = '';
  requestAnimationFrame(() => { $('toast').textContent = message; });
  $('toast').classList.add('show');
  toastTimeout = setTimeout(() => $('toast').classList.remove('show'), 2800);
}

function wake() {
  document.body.classList.remove('intro');
}

const itunes = async (path, params) => (await fetchSongs(path, params)).map(withTint);
const lookup = async ids => (await fetchCrate(ids)).map(withTint);

function hueSaturation(r, g, b) {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const delta = max - min;
  if (!delta) return [0, 0];
  const [rr, gg, bb] = [r / 255, g / 255, b / 255];
  const hue = max === rr ? ((gg - bb) / delta + 6) % 6 : max === gg ? (bb - rr) / delta + 2 : (rr - gg) / delta + 4;
  return [Math.round(hue * 60), Math.round(delta / (1 - Math.abs(max + min - 1)) * 100)];
}

// ja: ジャケットを縮小して代表色を取り、紙の色に馴染むよう彩度と明度を抑えた2色にする。
const tints = new Map();
function tint(song) {
  if (!tints.has(song.art)) tints.set(song.art, new Promise(resolve => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    // ja: 画像が届かない・読めないときも、既定色で必ず先へ進める。
    setTimeout(() => resolve(DEFAULT_TINT), 4000);
    image.onload = () => {
      try {
        const size = 24;
        const context = Object.assign(document.createElement('canvas'), { width: size, height: size }).getContext('2d', { willReadFrequently: true });
        context.drawImage(image, 0, 0, size, size);
        const data = context.getImageData(0, 0, size, size).data;
        let r = 0, g = 0, b = 0, total = 0;
        for (let i = 0; i < data.length; i += 4) {
          // ja: 鮮やかな画素ほど重く数え、平均がくすみすぎないようにする。
          const weight = 1 + Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
          r += data[i] * weight;
          g += data[i + 1] * weight;
          b += data[i + 2] * weight;
          total += weight;
        }
        const [hue, saturation] = hueSaturation(r / total, g / total, b / total);
        // ja: モノクロに近いジャケットは色相が定まらないため、既定色を使う。
        resolve(saturation < 10 ? DEFAULT_TINT : { color: `hsl(${hue} ${Math.min(saturation, 38)}% 40%)`, glow: `hsl(${hue} ${Math.min(saturation, 32)}% 68%)` });
      } catch {
        resolve(DEFAULT_TINT);
      }
    };
    image.onerror = () => resolve(DEFAULT_TINT);
    image.src = sized(song, 100);
  }));
  return tints.get(song.art).then(colors => Object.assign(song, colors));
}

function playbackFailed() {
  playing = auditionPlaying = false;
  player.pause();
  notify('この曲を再生できませんでした');
  if (view === 'share') { updateShelf(); updatePlayback(); } else { renderSearch(); updateAudition(); }
}

// ja: 再生要求の後に曲が替わったり止められたりした場合、古い失敗では状態を変えない。
function resume() {
  const source = player.src;
  player.play().catch(error => {
    if (error.name !== 'AbortError' && player.src === source && (playing || auditionPlaying)) playbackFailed();
  });
}

function playPreview(song) {
  player.src = song.preview;
  resume();
}

// ja: 通し再生では、読み込めない曲で止めずに次の曲へ進む。ひと回りしたら止まるため、通信が切れていても繰り返さない。
player.addEventListener('error', () => {
  const next = (current + 1) % CRATE_SIZE;
  if (playing && continuous && next !== playStart) {
    notify('この曲を再生できなかったため、次の曲へ進みます');
    startTrack(next, true);
  } else if (playing || auditionPlaying) playbackFailed();
});

// ja: OS の再生コントロール、イヤホンの抜き差し、電話などで画面の外から止めたり再開したりしても、表示を音に合わせる。
// ja: 曲を替えたあとに届いた古い pause と、曲の終わりの pause は無視する。曲の終わりは tick が扱う。
player.addEventListener('pause', () => {
  if (!player.paused || player.ended) return;
  if (playing) setPlaying(false);
  if (auditionPlaying) {
    auditionPlaying = false;
    renderSearch();
    updateAudition();
  }
});
player.addEventListener('play', () => {
  if (playing || auditionPlaying) return;
  if (view === 'share' && player.src === collection[current]?.preview) setPlaying(true);
  else if (view === 'create' && player.src === candidate?.preview) {
    auditionPlaying = true;
    renderSearch();
    updateAudition();
  }
});

// ja: 試聴は宣伝目的に限るという Apple の条件に配慮し、画面を離れたあとの聴き流しにならないよう、タブが隠れたら止める。
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (playing) setPlaying(false);
  if (auditionPlaying) {
    auditionPlaying = false;
    player.pause();
    renderSearch();
    updateAudition();
  }
});

function shareUrl() {
  if (unreadUrl) return unreadUrl;
  return `${location.origin}/?${crateQuery({ ids: collection.map(song => song.id), owner })}`;
}

function colorRoom(song, active) {
  document.documentElement.style.setProperty('--accent', song?.color || DEFAULT_TINT.color);
  document.documentElement.style.setProperty('--glow', song?.glow || DEFAULT_TINT.glow);
  document.body.classList.toggle('is-playing', active);
}

// ja: 色の抽出を待たずに既定色で描き、抽出できたらスリーブとページの色だけ差し替える。
function recolor(songs) {
  if (songs !== collection) return;
  $('sleeves').querySelectorAll('.sleeve').forEach((sleeve, index) => {
    sleeve.style.setProperty('--record-color', songs[index].color);
    sleeve.querySelector('.vinyl').style.setProperty('--record-color', songs[index].color);
  });
  updatePlayback();
}

function renderCollection() {
  $('sleeves').innerHTML = collection.map((song, index) => `
    <button class="sleeve" data-sleeve="${index}" style="--i:${index};--record-color:${song.color}" aria-label="${pad(index + 1)} ${esc(song.title)} / ${esc(song.artist)} を引き抜いて試聴" aria-pressed="false" tabindex="-1">
      ${record(song)}<div class="sleeve-face"><div class="sleeve-label"><b>${pad(index + 1)}</b><span>YOUR430 / PERSONAL SELECTION</span></div>${cover(song)}<div class="sleeve-bottom">${esc(song.artist)}</div></div>
    </button>`).join('');
  $('record-grid').innerHTML = collection.map((song, index) => `
    <button class="catalog-track" data-track="${index}" aria-label="${pad(index + 1)} ${esc(song.title)} / ${esc(song.artist)} の30秒を試聴" aria-pressed="false">
      <span class="catalog-top"><span class="catalog-number">${pad(index + 1)}</span><span class="catalog-timer">30″</span></span>${cover(song)}<span class="catalog-title">${esc(song.title)}</span><span class="catalog-artist">${esc(song.artist)}</span>
    </button>`).join('');
  $('progress').innerHTML = collection.map(() => '<span class="progress-segment"></span>').join('');
  $('owner-title').textContent = `${owner} の 430`;
  $('owner-avatar').textContent = Array.from(owner)[0] || 'y';
  $('signature').textContent = owner;
  $('crate-name').textContent = crateLabel(owner);
  updateShelf();
  updatePlayback();
}

function updateShelf() {
  $('sleeves').querySelectorAll('.sleeve').forEach((sleeve, index) => {
    const distance = ((index - focused + 13) % CRATE_SIZE) - 4;
    sleeve.style.setProperty('--d', distance);
    sleeve.style.setProperty('--y', distance === 0 ? 0 : 40 + Math.abs(distance) * 6);
    sleeve.style.setProperty('--z', 30 - Math.abs(distance));
    sleeve.classList.toggle('is-focus', index === focused);
    sleeve.classList.toggle('is-out', index === current && (playing || elapsed > 0));
    sleeve.tabIndex = index === focused ? 0 : -1;
    sleeve.setAttribute('aria-pressed', String(index === current && playing));
  });
  const song = collection[focused];
  if (!song) return;
  $('pick-title').textContent = song.title;
  $('pick-artist').textContent = song.artist;
  $('pick-number').textContent = `${pad(focused + 1)} / 09`;
  $('pull-record').innerHTML = current === focused && playing
    ? 'この一枚を、ひと休み<span>Ⅱ</span>'
    : current === focused && elapsed > 0 && elapsed < CLIP_LENGTH
      ? 'この一枚を、続きから<span>▶</span>'
      : 'この一枚を、引き抜いて聴く<span>↑</span>';
}

function browse(index) {
  wake();
  focused = (index + CRATE_SIZE) % CRATE_SIZE;
  playing = false;
  current = -1;
  elapsed = 0;
  continuous = false;
  player.pause();
  updateShelf();
  updatePlayback();
}

function startTrack(index, all = false) {
  if (!collection[index]) return;
  wake();
  focused = index;
  current = index;
  elapsed = 0;
  playing = true;
  continuous = all;
  if (!all) playStart = 0;
  playPreview(collection[index]);
  updateShelf();
  updatePlayback();
}

function setPlaying(value) {
  playing = value;
  if (playing) resume();
  else player.pause();
  updateShelf();
  updatePlayback();
}

function toggleTrack(index) {
  wake();
  if (current === index && elapsed < CLIP_LENGTH) {
    continuous = false;
    playStart = 0;
    setPlaying(!playing);
  } else {
    startTrack(index);
  }
}

function updatePlayback() {
  const total = current < 0 ? 0 : order(current) * CLIP_LENGTH + elapsed;
  const active = current >= 0 ? collection[current] : null;
  $('play-all').textContent = playing ? 'Ⅱ' : '▶';
  $('play-all').setAttribute('aria-label', playing ? '一時停止' : current >= 0 && elapsed < CLIP_LENGTH ? '続きから通して再生' : '9曲を通して再生');
  $('elapsed').textContent = time(total);
  $('progress').setAttribute('aria-valuenow', Math.floor(total));
  $('remaining').textContent = active ? `${pad(current + 1)} / 09 · ${pad(Math.ceil(CLIP_LENGTH - elapsed))} SECONDS LEFT` : '09 RECORDS TO DISCOVER';
  $('now-label').textContent = active ? `${playing ? 'NOW OUT OF THE CRATE' : elapsed >= CLIP_LENGTH ? 'ONE GOOD FIND, FOUND.' : 'TAKE YOUR TIME.'} / ${pad(current + 1)}` : 'LET THE WHOLE CRATE PLAY';
  $('now-title').textContent = active ? `${active.title} — ${active.artist}` : '4分30秒、この箱をぜんぶ聴く。';
  $('now-caption').textContent = active ? continuous ? '9曲を続けて再生しています。' : 'この一枚の、30秒プレビュー。' : '9曲 × 30秒。ひとりぶんの音楽。';
  // ja: Apple の条件に従い、ジャケットを見せているあいだは再生中か手前の1枚の Apple Music バッジを近くに置く。
  const linked = active ?? collection[focused];
  $('now-link').hidden = !linked;
  if (linked) $('now-link').href = linked.url;
  $('progress').querySelectorAll('.progress-segment').forEach((segment, index) => {
    const fill = current < 0 ? 0 : order(index) < order(current) ? 100 : index === current ? elapsed / CLIP_LENGTH * 100 : 0;
    segment.style.setProperty('--fill', `${fill}%`);
  });
  $('record-grid').querySelectorAll('.catalog-track').forEach((tile, index) => {
    const selected = index === current;
    tile.classList.toggle('selected', selected);
    tile.setAttribute('aria-pressed', String(selected && playing));
    tile.querySelector('.catalog-timer').textContent = selected ? `${playing ? '●' : 'Ⅱ'} ${pad(Math.ceil(CLIP_LENGTH - elapsed))}″` : '30″';
  });
  if (view === 'share') colorRoom(active, playing);
}

$('previous-record').onclick = () => browse(focused - 1);
$('next-record').onclick = () => browse(focused + 1);
$('pull-record').onclick = () => toggleTrack(focused);
$('sleeves').addEventListener('click', event => {
  // ja: キーボードによるクリック（detail が 0）は、直前のポインタ操作の抑制を受けない。
  if (event.detail !== 0 && performance.now() < ignoreClickUntil) return;
  const sleeve = event.target.closest('[data-sleeve]');
  if (!sleeve) return;
  const index = Number(sleeve.dataset.sleeve);
  if (index === focused) toggleTrack(index);
  else browse(index);
});
$('record-grid').addEventListener('click', event => {
  const tile = event.target.closest('[data-track]');
  if (tile) toggleTrack(Number(tile.dataset.track));
});
$('crate-stage').addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    browse(focused + (event.key === 'ArrowLeft' ? -1 : 1));
    $('sleeves').querySelector('.is-focus').focus({ preventScroll: true });
  } else if (event.key === 'ArrowUp') toggleTrack(focused);
  else browse(focused);
});
$('crate-stage').addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  wake();
  drag = { x: event.clientX, y: event.clientY, index: focused, step: 0, moved: false, pointer: event.pointerId };
  $('crate-stage').setPointerCapture(event.pointerId);
  $('crate-stage').classList.add('dragging');
});
$('crate-stage').addEventListener('pointermove', event => {
  if (!drag || drag.pointer !== event.pointerId) return;
  const x = event.clientX - drag.x;
  const y = event.clientY - drag.y;
  if (Math.abs(x) + Math.abs(y) > 9) drag.moved = true;
  if (Math.abs(x) > Math.abs(y)) {
    const step = Math.round(-x / 48);
    if (step !== drag.step) {
      drag.step = step;
      browse(((drag.index + step) % CRATE_SIZE + CRATE_SIZE) % CRATE_SIZE);
    }
  } else if (y < 0 && current < 0) {
    $('crate-scene').style.setProperty('--pull', `${Math.max(-52, y * .65)}px`);
  }
});
function releaseShelf(event, cancelled = false) {
  if (!drag || drag.pointer !== event.pointerId) return;
  const x = event.clientX - drag.x;
  const y = event.clientY - drag.y;
  $('crate-stage').classList.remove('dragging');
  $('crate-scene').style.setProperty('--pull', '0px');
  if (drag.moved) ignoreClickUntil = performance.now() + 400;
  if (!cancelled && y < -42 && Math.abs(y) > Math.abs(x)) startTrack(focused);
  // ja: ポインタを捕まえているとクリックが棚に届くため、動かさずに離したときは離した位置のスリーブを選ぶ。
  else if (!cancelled && !drag.moved) {
    const sleeve = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-sleeve]');
    if (sleeve) {
      ignoreClickUntil = performance.now() + 400;
      const index = Number(sleeve.dataset.sleeve);
      if (index === focused) toggleTrack(index);
      else browse(index);
    }
  }
  if ($('crate-stage').hasPointerCapture(event.pointerId)) $('crate-stage').releasePointerCapture(event.pointerId);
  drag = null;
}
$('crate-stage').addEventListener('pointerup', event => releaseShelf(event));
$('crate-stage').addEventListener('pointercancel', event => releaseShelf(event, true));
$('play-all').onclick = () => {
  wake();
  if (playing) setPlaying(false);
  // ja: 途中で止めた曲があれば、1曲だけの再生でも、そこから通し再生として続ける。
  else if (current >= 0 && elapsed < CLIP_LENGTH) {
    if (!continuous) playStart = current;
    continuous = true;
    setPlaying(true);
  } else {
    playStart = focused;
    startTrack(focused, true);
  }
};

function resetAudition() {
  auditionPlaying = false;
  auditionElapsed = 0;
  player.pause();
}

function showShare() {
  wake();
  resetAudition();
  view = 'share';
  forget(['sessionStorage', OPEN_KEY]);
  $('share-view').hidden = false;
  $('create-view').hidden = true;
  $('create-open').hidden = false;
  $('back-share').hidden = true;
  updateShelf();
  updatePlayback();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function readStorage(storage, key) {
  try {
    return JSON.parse(window[storage].getItem(key));
  } catch {
    return null;
  }
}

// ja: 保存した下書きは利用者の手元で書き換えられるため、形と URL を確かめてから使う。不正なら捨てる。
const https = value => typeof value === 'string' && value.startsWith('https://');
// ja: 保存するのは曲の情報だけ。色はジャケットから取り直す。
const stored = song => song && { id: song.id, title: song.title, artist: song.artist, art: song.art, preview: song.preview, url: song.url };
function validDraft(state) {
  const songs = state?.draft;
  if (!Array.isArray(songs) || songs.length !== CRATE_SIZE || !Number.isInteger(state.selectedSlot) || state.selectedSlot < 0 || state.selectedSlot >= CRATE_SIZE || typeof state.owner !== 'string') return null;
  if (!songs.every(song => song === null || (Number.isSafeInteger(song?.id) && song.id > 0 && typeof song.title === 'string' && typeof song.artist === 'string' && [song.art, song.preview, song.url].every(https)))) return null;
  const ids = songs.filter(Boolean).map(song => song.id);
  if (new Set(ids).size !== ids.length) return null;
  return {
    draft: songs.map(song => song && withTint(stored(song))),
    selectedSlot: state.selectedSlot,
    owner: state.owner.slice(0, 20),
    publish: state.publish === true,
  };
}

function saveDraft() {
  const state = { draft: draft.map(stored), selectedSlot, owner: $('owner-name').value, publish: $('publish').checked };
  try {
    if (!editing) localStorage.setItem(DRAFT_KEY, JSON.stringify(state));
    sessionStorage.setItem(OPEN_KEY, JSON.stringify({ url: location.href, edit: editing ? state : null }));
  } catch {
    if (!saveFailed) notify('このブラウザでは、選んだ曲を保存できません。再読み込みすると消えます');
    saveFailed = true;
  }
}

function ownCrates() {
  const own = readStorage('localStorage', OWN_KEY);
  return Array.isArray(own) ? own : [];
}

function publishedCrates() {
  const published = readStorage('localStorage', PUBLISHED_KEY);
  return published && typeof published === 'object' ? published : {};
}

function rememberPublished(query, entry) {
  const published = publishedCrates();
  if (entry) published[query] = entry;
  else delete published[query];
  try {
    localStorage.setItem(PUBLISHED_KEY, JSON.stringify(published));
  } catch {}
}

const currentQuery = () => crateQuery({ ids: collection.map(song => song.id), owner });
const urlQuery = () => {
  const crate = crateFromParams(new URLSearchParams(location.search));
  return crate && crateQuery(crate);
};

function updateUnpublish() {
  $('unpublish').hidden = !collection.length || !publishedCrates()[currentQuery()];
}

const JSON_HEADERS = { 'content-type': 'application/json' };
const PUBLISH_ERRORS = {
  name: 'この名前では、みんなの箱に載せられません',
  limit: '今日はこれ以上、みんなの箱に載せられません',
  duplicate: '同じ箱がもう、みんなの箱に載っています',
};

async function unpublish(query) {
  const entry = publishedCrates()[query];
  if (!entry) return;
  const response = await fetch(`/api/boxes/${entry.id}`, { method: 'DELETE', headers: JSON_HEADERS, body: JSON.stringify({ token: entry.token }) });
  // ja: 404 は、すでに一覧から消えている箱。手元の記録だけ消す。
  if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
  rememberPublished(query, null);
}

// ja: 編集でおひろめし直したときは、元の箱の載り方を新しい箱に引き継ぐ。チェックを外していたら元の箱も下ろす。
async function publish(crate, publishing, before) {
  const query = crateQuery(crate);
  const replace = before && before !== query ? publishedCrates()[before] : null;
  try {
    if (publishing && !publishedCrates()[query]) {
      const response = await fetch('/api/boxes', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ...crate, replace }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        notify(PUBLISH_ERRORS[body.error] ?? 'みんなの箱に載せられませんでした');
        return;
      }
      rememberPublished(query, { id: body.id, token: body.token });
      if (replace) rememberPublished(before, null);
      notify(replace ? 'みんなの箱の中身を入れ替えました' : 'みんなの箱に載せました');
    } else if (before && (before !== query || !publishing)) await unpublish(before);
  } catch {
    notify('みんなの箱を更新できませんでした');
  }
  updateUnpublish();
}

function forget(...keys) {
  try {
    keys.forEach(([storage, key]) => window[storage].removeItem(key));
  } catch {}
}

function showCreate(edit = false, saved = edit ? null : validDraft(readStorage('localStorage', DRAFT_KEY))) {
  wake();
  player.pause();
  playing = false;
  current = -1;
  elapsed = 0;
  view = 'create';
  editing = edit;
  draft = saved?.draft ?? (edit ? [...collection] : Array(CRATE_SIZE).fill(null));
  selectedSlot = saved?.selectedSlot ?? 0;
  candidate = draft[selectedSlot];
  $('owner-name').value = saved?.owner ?? (edit ? owner : 'you');
  $('publish').checked = saved?.publish ?? (edit && Boolean(publishedCrates()[urlQuery()]));
  $('track-search').value = '';
  clearTimeout(searchTimer);
  searchSeq++;
  results = [];
  searchFailed = '';
  resetAudition();
  $('share-view').hidden = true;
  $('create-view').hidden = false;
  $('create-open').hidden = true;
  $('back-share').hidden = false;
  colorRoom(candidate, false);
  renderDraft();
  renderSearch();
  renderAudition();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderDraft() {
  const count = draft.filter(Boolean).length;
  const focusedSlot = document.activeElement?.dataset?.slot;
  $('draft-slots').innerHTML = draft.map((song, index) => `<button class="draft-slot ${song ? 'filled' : ''} ${index === selectedSlot ? 'active' : ''}" data-slot="${index}" aria-label="${pad(index + 1)} ${song ? esc(song.title) : '空き枠'} を選択" aria-pressed="${index === selectedSlot}"><span class="slot-number">${pad(index + 1)}${index === selectedSlot ? ' / SELECTED' : ''}</span><span class="slot-art">${song ? cover(song, 300) : '<span>＋</span>'}</span></button>`).join('');
  if (focusedSlot) $('draft-slots').querySelector(`[data-slot="${focusedSlot}"]`)?.focus({ preventScroll: true });
  $('count-ticket').textContent = pad(count);
  $('slot-count').textContent = `${pad(count)} / 09`;
  $('target-slot').textContent = `FOR SLOT ${pad(selectedSlot + 1)}`;
  $('draft-time').textContent = `${time(count * CLIP_LENGTH)} / 4:30`;
  $('remove-track').disabled = !draft[selectedSlot];
  $('finish').disabled = count !== CRATE_SIZE;
  $('finish-hint').textContent = count === CRATE_SIZE ? '9枚 × 30秒。あなたの箱ができました。' : `あと${CRATE_SIZE - count}枚で、あなたの箱ができあがり。`;
  updateAddButton();
  saveDraft();
}

function renderSearch() {
  const searched = $('track-search').value.trim();
  const focusedPreview = document.activeElement?.dataset?.preview;
  $('search-count').textContent = `${pad(results.length)} RECORDS`;
  const failed = searchFailed ? `<p class="empty-search">いま、検索できませんでした（${esc(searchFailed)}）。<br>少し待つと、自動でもう一度探します。</p>` : '';
  $('search-results').innerHTML = failed + (results.length ? results.map(song => {
    const added = draft.some(item => item?.id === song.id);
    return `<div class="search-result ${candidate?.id === song.id ? 'selected' : ''}"><button class="result-listen" data-preview="${song.id}" aria-label="${esc(song.title)} / ${esc(song.artist)} ${candidate?.id === song.id && auditionPlaying ? 'の試聴を一時停止' : 'を試聴'}"><span class="result-art">${cover(song, 100)}</span><span class="result-info"><b>${esc(song.title)}</b><small>${esc(song.artist)}</small></span><span class="result-try">${added ? '✓ 箱の中' : candidate?.id === song.id && auditionPlaying ? 'Ⅱ 試聴中' : '▶ 30秒'}</span></button></div>`;
  }).join('') : failed ? '' : searched
    ? '<p class="empty-search">まだ見つかりませんでした。<br>別の曲名やアーティストでも、掘ってみて。</p>'
    : '<p class="empty-search">曲名やアーティストで、<br>棚を掘ってみて。</p>');
  if (focusedPreview) $('search-results').querySelector(`[data-preview="${focusedPreview}"]`)?.focus({ preventScroll: true });
}

// ja: 画面が裏に回っている間は検索し直さず、表に戻ってから探す。
function retrySearch() {
  if (document.hidden) document.addEventListener('visibilitychange', retrySearch, { once: true });
  else search();
}

async function search() {
  const term = $('track-search').value.trim();
  const seq = ++searchSeq;
  let found = [];
  const key = term.normalize('NFKC').toLowerCase();
  if (term && searchCache.has(key)) found = searchCache.get(key);
  else if (term) {
    const wait = searchPausedUntil - Date.now();
    if (wait > 0) {
      searchTimer = setTimeout(retrySearch, wait);
      return;
    }
    try {
      // ja: media=music を付けると、iPhone と iPad の Safari には Apple Music アプリを開く musics:// への 301 が返り、fetch も script も失敗する。entity=song だけで同じ結果が返る。
      found = await itunes('/search', { term, entity: 'song', limit: '15' });
      // ja: iTunes の並びは検索語との一致を重視しないため、曲名かアーティスト名に含まれる検索語が多い結果を上へ寄せる。
      // ja: 曲名だけで数えると、曲名にアーティスト名を含むカラオケ版が原曲より上に来る。同点は API の順を保つ。
      const normalize = value => value.normalize('NFKC').toLowerCase();
      const tokens = normalize(term).split(/\s+/).filter(Boolean);
      const score = song => tokens.filter(token => normalize(`${song.title} ${song.artist}`).includes(token)).length;
      found.sort((a, b) => score(b) - score(a));
      searchCache.set(key, found);
      searchBackoff = 15000;
    } catch (error) {
      // ja: 制限に達すると iTunes は 403 を返し、しばらく続く。前の結果は残し、間をおいて自動で検索し直す。
      const wait = searchBackoff;
      searchBackoff = Math.min(searchBackoff * 2, 120000);
      searchPausedUntil = Date.now() + wait;
      if (seq !== searchSeq) return;
      searchFailed = error.reason ?? `${error.name}: ${error.message}`.slice(0, 80);
      renderSearch();
      searchTimer = setTimeout(retrySearch, wait);
      return;
    }
  }
  if (seq !== searchSeq) return;
  searchFailed = '';
  results = found;
  renderSearch();
}

function updateAddButton() {
  const duplicate = candidate && draft.some(item => item?.id === candidate.id);
  $('add-to-crate').disabled = !candidate || duplicate;
  $('add-label').textContent = duplicate ? 'この一枚は、もう箱の中' : draft[selectedSlot] ? `${pad(selectedSlot + 1)} の一枚と入れ替える` : `${pad(selectedSlot + 1)} の枠へ、この一枚を`;
}

function renderAudition() {
  $('empty-audition').hidden = !!candidate;
  $('audition-wrap').hidden = !candidate;
  if (!candidate) return;
  $('audition-sleeve').innerHTML = `${record(candidate)}${cover(candidate)}`;
  $('audition-title').textContent = candidate.title;
  $('audition-artist').textContent = candidate.artist;
  $('audition-link').href = candidate.url;
  updateAddButton();
  updateAudition();
}

function updateAudition() {
  $('audition').classList.toggle('playing', auditionPlaying);
  $('audition-status').textContent = auditionPlaying ? 'NOW AT THE LISTENING COUNTER' : 'AT THE LISTENING COUNTER';
  $('audition-remaining').textContent = pad(Math.ceil(CLIP_LENGTH - auditionElapsed));
  $('audition-bar').style.width = `${auditionElapsed / CLIP_LENGTH * 100}%`;
  $('audition-progress').setAttribute('aria-valuenow', Math.floor(auditionElapsed));
  $('audition-play').textContent = auditionPlaying ? 'Ⅱ ひと休みする' : auditionElapsed >= CLIP_LENGTH ? '↻ もう一度聴く' : auditionElapsed > 0 ? '▶ 続きから聴く' : '▶ 30秒聴いてみる';
  if (view === 'create') colorRoom(candidate, auditionPlaying);
}

function previewSong(song) {
  wake();
  if (candidate?.id === song.id && auditionElapsed > 0 && auditionElapsed < CLIP_LENGTH) {
    auditionPlaying = !auditionPlaying;
    if (auditionPlaying) resume();
    else player.pause();
  } else {
    candidate = song;
    auditionElapsed = 0;
    auditionPlaying = true;
    playPreview(song);
    tint(song).then(() => { if (candidate === song) renderAudition(); });
  }
  renderSearch();
  renderAudition();
}

$('create-open').onclick = () => showCreate(false);
$('edit-crate').onclick = () => { if (collection.length) showCreate(true); };
$('back-share').onclick = $('home').onclick = showShare;
$('owner-name').addEventListener('input', saveDraft);
$('publish').addEventListener('change', saveDraft);
$('track-search').addEventListener('input', event => {
  wake();
  clearTimeout(searchTimer);
  searchSeq++;
  // ja: 日本語の変換中は検索せず、確定（compositionend）してから送る。
  if (event.isComposing) return;
  searchTimer = setTimeout(search, SEARCH_DELAY);
});
$('track-search').addEventListener('compositionend', () => {
  clearTimeout(searchTimer);
  searchSeq++;
  searchTimer = setTimeout(search, SEARCH_DELAY);
});
// ja: スマホでは、キーボードが開くと Safari が入力欄を持ち上げ、画面が中途半端な位置で止まる。
// ja: キーボードが開き終わるのを待ってから「02 / DIG & LISTEN」の見出しを画面の上端へ寄せ、検索欄と結果が見えるようにする。
$('track-search').addEventListener('focus', () => {
  if (!matchMedia('(max-width: 760px)').matches) return;
  setTimeout(() => {
    if (document.activeElement !== $('track-search')) return;
    const top = $('target-slot').parentElement.getBoundingClientRect().top - (visualViewport?.offsetTop ?? 0);
    window.scrollBy({ top: top - 12 });
  }, 300);
});
$('search-results').addEventListener('click', event => {
  const result = event.target.closest('[data-preview]');
  const song = result && results.find(item => item.id === Number(result.dataset.preview));
  if (song) previewSong(song);
});
$('draft-slots').addEventListener('click', event => {
  const slot = event.target.closest('[data-slot]');
  if (!slot) return;
  wake();
  selectedSlot = Number(slot.dataset.slot);
  resetAudition();
  candidate = draft[selectedSlot];
  renderDraft();
  renderSearch();
  renderAudition();
  colorRoom(candidate, false);
});
$('audition-play').onclick = () => { if (candidate) previewSong(candidate); };
$('add-to-crate').onclick = () => {
  wake();
  if (!candidate || draft.some(item => item?.id === candidate.id)) return;
  draft[selectedSlot] = candidate;
  notify(`${pad(selectedSlot + 1)} に「${candidate.title}」を入れました`);
  const next = draft.findIndex((song, index) => !song && index > selectedSlot);
  const firstEmpty = draft.findIndex(song => !song);
  selectedSlot = next >= 0 ? next : firstEmpty >= 0 ? firstEmpty : selectedSlot;
  renderDraft();
  renderSearch();
};
$('remove-track').onclick = () => {
  wake();
  draft[selectedSlot] = null;
  resetAudition();
  candidate = null;
  renderDraft();
  renderSearch();
  renderAudition();
  colorRoom(null, false);
};
$('finish').onclick = () => {
  if (draft.some(song => !song)) return;
  collection = [...draft];
  owner = $('owner-name').value.trim() || 'you';
  current = -1;
  focused = 0;
  elapsed = 0;
  playing = false;
  continuous = false;
  unreadUrl = null;
  if (!editing) forget(['localStorage', DRAFT_KEY]);
  const before = editing ? urlQuery() : null;
  const query = currentQuery();
  try {
    localStorage.setItem(OWN_KEY, JSON.stringify([...new Set([...ownCrates(), query])]));
  } catch {}
  history.replaceState(null, '', shareUrl());
  document.title = `${owner} の 430 — your430`;
  renderCollection();
  showShare();
  notify('あなたの箱ができました。さっそく、一枚。');
  $('edit-crate').hidden = false;
  updateUnpublish();
  publish({ ids: collection.map(song => song.id), owner }, $('publish').checked, before);
  const songs = collection;
  Promise.all(songs.map(tint)).then(() => recolor(songs));
};
$('unpublish').onclick = async () => {
  wake();
  try {
    await unpublish(currentQuery());
    notify('みんなの箱から下ろしました');
  } catch {
    notify('みんなの箱から下ろせませんでした');
  }
  updateUnpublish();
};
$('copy-link').onclick = async () => {
  wake();
  try {
    await navigator.clipboard.writeText(shareUrl());
    notify('この箱のリンクをコピーしました');
  } catch {
    notify('このブラウザではリンクをコピーできませんでした');
  }
};

async function loadCrate() {
  const params = new URLSearchParams(location.search);
  const crate = crateFromParams(params);
  if (crate) {
    try {
      return { songs: await lookup(crate.ids), owner: crate.owner, own: ownCrates().includes(crateQuery(crate)) };
    } catch {}
  }
  return { songs: await lookup(SAMPLE.ids), owner: SAMPLE.owner, unread: params.has('t') };
}

function tick() {
  if (!playing && !auditionPlaying) return;
  const position = Math.min(CLIP_LENGTH, player.currentTime);
  const ended = player.ended || player.currentTime >= CLIP_LENGTH;
  if (playing && view === 'share') {
    elapsed = position;
    const next = (current + 1) % CRATE_SIZE;
    if (ended && continuous && next !== playStart) startTrack(next, true);
    else if (ended) {
      player.pause();
      elapsed = CLIP_LENGTH;
      playing = false;
      updateShelf();
    }
    updatePlayback();
  }
  if (auditionPlaying && view === 'create') {
    auditionElapsed = ended ? CLIP_LENGTH : position;
    if (ended) {
      player.pause();
      auditionPlaying = false;
      renderSearch();
    }
    updateAudition();
  }
}

// ja: 再読み込みの前に作成画面にいたら、共有の箱の読み込みを待たずに作成画面へ戻す。
const reopened = readStorage('sessionStorage', OPEN_KEY);
if (reopened?.url === location.href) {
  const saved = validDraft(reopened.edit);
  if (saved) showCreate(true, saved);
  else showCreate(false);
} else if (location.hash === '#create') {
  // ja: みんなの箱のページの「自分の箱をつくる」から来たら、作成画面から始める。
  history.replaceState(null, '', location.pathname + location.search);
  showCreate(false);
}
try {
  const loaded = await loadCrate();
  // ja: 読み込み中に箱をおひろめしていたら、その箱を上書きしない。
  if (!collection.length) {
    ({ songs: collection, owner } = loaded);
    // ja: このブラウザでおひろめした箱のリンクにだけ編集ボタンを出す。他人の箱や見本の箱には出さない。
    $('edit-crate').hidden = !loaded.own;
    updateUnpublish();
    if (loaded.unread) {
      unreadUrl = location.href;
      notify('箱を読み込めなかったため、見本を表示しています。再読み込みしてみてください');
    }
    renderCollection();
    const songs = collection;
    Promise.all(songs.map(tint)).then(() => recolor(songs));
  }
} catch {
  // ja: 読み込み中にすでに箱づくりを始めていたら、その入力を消さない。おひろめ済みなら、その箱を見せたままにする。
  if (!collection.length) {
    notify('iTunes に接続できませんでした。自分の箱づくりから始めてみて。');
    if (view === 'share') showCreate(false);
  }
}
setTimeout(wake, 2300);
setInterval(tick, 100);
