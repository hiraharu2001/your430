import { itunes } from '../lib/crate.js';

// ja: iTunes の lookup は1回で多くの ID を引けるため、ページ全体を数回に分けて取る。呼び出し回数の制限（約20回/分）に余裕を残すため。
const LOOKUP_SIZE = 150;
const board = document.getElementById('board');
const toast = document.getElementById('toast');
let toastTimeout;

function notify(message) {
  clearTimeout(toastTimeout);
  toast.textContent = message;
  toast.classList.add('show');
  toastTimeout = setTimeout(() => toast.classList.remove('show'), 2800);
}

async function fillCovers() {
  const crates = [...board.querySelectorAll('[data-ids]')];
  const ids = [...new Set(crates.flatMap(crate => crate.dataset.ids.split(',')))];
  const songs = new Map();
  try {
    for (let start = 0; start < ids.length; start += LOOKUP_SIZE) {
      (await itunes('/lookup', { id: ids.slice(start, start + LOOKUP_SIZE).join(',') })).forEach(song => songs.set(String(song.id), song));
    }
  } catch {
    notify('iTunes に接続できず、ジャケットを表示できませんでした');
    return;
  }
  for (const crate of crates) {
    const found = crate.dataset.ids.split(',').map(id => songs.get(id));
    // ja: 曲 ID はサーバーで実在を確かめられないため、読み込めない曲を含む箱はここで外す。
    if (found.some(song => !song)) {
      crate.remove();
      continue;
    }
    crate.querySelectorAll('.artwork').forEach((cover, index) => {
      const image = new Image();
      image.src = found[index].art.replace('600x600bb', '200x200bb');
      image.alt = '';
      image.loading = 'lazy';
      cover.append(image);
    });
  }
  document.getElementById('board-count').textContent = String(board.children.length).padStart(2, '0');
}

// ja: 押し間違いで通報しないよう、1回目は確認の文言に変え、2回目で送る。
board?.addEventListener('click', async event => {
  const button = event.target.closest('[data-report]');
  if (!button || button.disabled) return;
  if (!button.dataset.armed) {
    button.dataset.armed = '1';
    button.textContent = 'もう一度押すと通報します';
    return;
  }
  button.disabled = true;
  try {
    const response = await fetch(`/api/boxes/${button.dataset.report}/report`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (!response.ok) throw new Error(String(response.status));
    button.textContent = '通報しました';
  } catch {
    button.disabled = false;
    notify('通報を送れませんでした');
  }
});

if (board) fillCovers();
