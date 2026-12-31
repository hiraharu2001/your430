const ITUNES = 'https://itunes.apple.com';
// ja: 曲 ID はストアごとに異なるため、検索も取得も日本のストアに固定する。
const COUNTRY = 'jp';
export const CRATE_SIZE = 9;
export const SAMPLE = { owner: 'あなた', ids: [1860778017, 1095881176, 1416932988, 1639023912, 1440746483, 1541673399, 1097863108, 1146195714, 158796603] };

const toSong = result => ({
  id: result.trackId,
  title: result.trackName,
  artist: result.artistName,
  art: result.artworkUrl100.replace('100x100bb', '600x600bb'),
  preview: result.previewUrl,
  url: result.trackViewUrl?.startsWith('https://') ? result.trackViewUrl : 'https://music.apple.com/',
});

// ja: 失敗の理由を画面に出せるよう、reason に「時間切れ」「通信エラー」「HTTP の状態コード」「応答の形式」を入れて投げる。
const fail = reason => Object.assign(new Error(`iTunes ${reason}`), { reason });

// ja: iTunes の応答は、読み取りを許すサイトの欄（CORS）が無かったり食い違ったりして、fetch では読めないことがある。
// ja: <script> での読み込み（iTunes が対応している callback 引数）は CORS の判定を受けないため、fetch が通信エラーのときに使う。
let jsonpCount = 0;
// ja: script でも失敗したら、次に成功するまでは script での取り直しをしない。止められている間に送る回数を増やさないため。
let jsonpFailed = false;
function jsonp(url) {
  return new Promise((resolve, reject) => {
    const name = `your430Itunes${++jsonpCount}`;
    const script = document.createElement('script');
    const finish = () => {
      clearTimeout(timer);
      window[name] = () => {};
      script.remove();
    };
    const timer = setTimeout(() => { finish(); reject(fail('時間切れ')); }, 8000);
    window[name] = body => { finish(); resolve(body); };
    script.onerror = () => { finish(); reject(fail('通信エラー')); };
    url.searchParams.set('callback', name);
    script.src = url.href;
    document.head.append(script);
  });
}

export async function itunes(path, params) {
  const url = new URL(path, ITUNES);
  url.search = new URLSearchParams({ country: COUNTRY, ...params });
  let body;
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  } catch (error) {
    if (error.name === 'TimeoutError') throw fail('時間切れ');
    if (jsonpFailed) throw fail('通信エラー');
    try {
      body = await jsonp(url);
    } catch (fallback) {
      jsonpFailed = true;
      throw fail(`通信エラー、script でも${fallback.reason}`);
    }
  }
  if (response && !response.ok) throw fail(`HTTP ${response.status}`);
  if (response) {
    try {
      body = await response.json();
    } catch {
      throw fail('応答の形式');
    }
  }
  jsonpFailed = false;
  // ja: ジャケットの URL が無い結果があると toSong で止まるため、試聴とジャケットの両方がある曲だけを使う。
  return (body.results ?? []).filter(result => result.wrapperType === 'track' && result.previewUrl && result.artworkUrl100).map(toSong);
}

export async function lookup(ids) {
  const byId = new Map((await itunes('/lookup', { id: ids.join(',') })).map(song => [song.id, song]));
  const songs = ids.map(id => byId.get(id));
  if (songs.some(song => !song)) throw new Error('Missing record');
  return songs;
}

// ja: シェア URL の `t`（曲 ID 9個）と `n`（選者名）を読む。`t` が無いか不正なら null を返す。
export function crateFromParams(params) {
  if (!params.has('t')) return null;
  const ids = params.get('t').split(',').map(Number);
  if (ids.length !== CRATE_SIZE || !ids.every(id => Number.isSafeInteger(id) && id > 0) || new Set(ids).size !== CRATE_SIZE) return null;
  return { ids, owner: params.get('n')?.trim().slice(0, 20) || 'you' };
}

export function crateQuery({ ids, owner }) {
  return new URLSearchParams({ t: ids.join(','), n: owner }).toString();
}

// ja: 見本の箱は「あなた'S CRATE」だと不自然なため、英語の YOUR CRATE にする。
export const crateLabel = owner => owner === SAMPLE.owner ? 'YOUR CRATE' : `${owner.length > 11 ? owner.slice(0, 10) + '…' : owner.toUpperCase()}'S CRATE`;
