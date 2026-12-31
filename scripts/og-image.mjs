// ja: 全員共通の OGP 画像 public/og.png（1200×630）を SVG から描く。実行: nix develop -c node scripts/og-image.mjs
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@cf-wasm/resvg/node';

const destination = new URL('../public/og.png', import.meta.url);
const fontDirectory = new URL('../node_modules/.cache/og-fonts/', import.meta.url);
const P = '#e9e3d4';
const I = '#292e28';
const M = '#686b5e';
const L = '#bdb9a8';
const R = '#b7442d';
const W = '#82735b';
// ja: 本物のジャケットの代わりに、紙の色に馴染む9色のスリーブを並べる。
const jackets = ['#567c77', '#b89581', '#7a7e57', '#697987', '#ab704f', '#9a8898', '#bdad7d', '#64857c', '#77748b'];
const rotations = [-3, 1, -2, 2, -5, 3, -2, 2, -1];
// ja: Google Fonts（OFL-1.1）の固定 URL から取得し、ハッシュで中身を確かめてからキャッシュする。
const fonts = [
  ['space-500.ttf', 'https://fonts.gstatic.com/s/spacegrotesk/v22/V8mQoQDjQSkFtoMM3T6r8E7mF71Q-gOoraIAEj7aUUsj.ttf', '3e699ead1876244fa392243054ddefe7cf631b488438828a8a100731a22ab995'],
  ['space-700.ttf', 'https://fonts.gstatic.com/s/spacegrotesk/v22/V8mQoQDjQSkFtoMM3T6r8E7mF71Q-gOoraIAEj4PVksj.ttf', '3e756954468ff1cb302dae0414262e72f76a67d87bef3fa1f3226cd0fb9b2d85'],
  ['dm-serif-italic.ttf', 'https://fonts.gstatic.com/l/font?kit=-nFhOHM81r4j6k0gjAW3mujVU2B2G_Vx1-L3wQyWtQ&skey=9b354e2f4705b58c&v=v17', '9359ed465c59e1cd69b2762084c38099b2951cd90262e86f43b345fc23e02a34'],
  ['noto-serif-jp-500.ttf', 'https://fonts.gstatic.com/l/font?kit=xn71YHs72GKoTvER4Gn3b5eMRtWGkp6o7MjQ2bwDOubAOJmIIogURPTmCoqeGAYojtH-gzeYcoMPDtZJD7DbthXVvv-pTk5Do5HnMZCbEt-7&skey=311bf6d07cd0b6c8&v=v33', '521088acf707f2b12fa92a914a2319c6be0ff699afabd24b0a099260e617a168'],
];

const rect = (x, y, width, height, fill, attrs = '') => `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}" ${attrs}/>`;
const circle = (cx, cy, r, fill, attrs = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" ${attrs}/>`;
const line = (x1, y1, x2, y2) => `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${L}"/>`;
const text = (value, x, y, size, attrs = '') => `<text x="${x}" y="${y}" font-family="Space Grotesk" font-size="${size}" fill="${I}" ${attrs}>${value}</text>`;
const label = (value, x, y, color, size) => text(value, x, y, size, `style="fill:${color}" letter-spacing="1.6"`);

function vinyl(cx, cy, radius) {
  return circle(cx, cy, radius, I)
    + [0.91, 0.85, 0.79, 0.73, 0.67, 0.61].map(scale => circle(cx, cy, radius * scale, 'none', `stroke="${L}" stroke-opacity=".19" stroke-width=".7"`)).join('')
    + circle(cx, cy, radius * .27, R) + circle(cx, cy, 2, P);
}

// ja: スリーブごとに、丸・帯・斜めの3種類の簡単な図柄を順に重ねる。
function motif(index, size) {
  const center = size / 2;
  switch (index % 3) {
    case 0: return circle(center, center, size * .29, P, 'opacity=".18"') + circle(center, center, size * .15, jackets[index]);
    case 1: return rect(size * .21, size * .17, size * .12, size * .66, P, 'opacity=".23"') + rect(size * .41, size * .17, size * .38, size * .66, I, 'opacity=".12"');
    default: return `<path d="M0 ${size}L${size} 0V${size}Z" fill="${P}" opacity=".16"/>`;
  }
}

function grid() {
  const x = 66, y = 89, size = 138, gap = 28;
  return jackets.map((color, index) => {
    const px = x + index % 3 * (size + gap);
    const py = y + Math.floor(index / 3) * (size + gap);
    // ja: 中央の1枚だけ、スリーブからレコード盤を覗かせる。
    const disc = index === 4 ? vinyl(size * .69, size * .5, size * .48) : '';
    return `<g transform="translate(${px} ${py}) rotate(${rotations[index]} ${size / 2} ${size / 2})">`
      + disc + rect(-3, -2, size + 11, size + 11, W, 'opacity=".14"')
      + rect(-5, -5, size + 10, size + 10, P, `stroke="${L}" stroke-width=".7"`)
      + rect(0, 0, size, size, color) + motif(index, size)
      + rect(0, 0, size, size, 'url(#sleeve)')
      + rect(.5, .5, size - 1, size - 1, 'none', `stroke="${I}" stroke-opacity=".12"`)
      + '</g>';
  }).join('');
}

function copy(x) {
  return circle(x + 15, 93, 15, R) + circle(x + 15, 93, 11, 'none', `stroke="${I}" stroke-opacity=".18"`) + circle(x + 15, 93, 3, P)
    + text('your430', x + 41, 105, 36, 'font-weight="700" letter-spacing="-2"')
    + label('PULL A RECORD. MEET A PERSON.', x + 1, 169, R, 12)
    + `<text x="${x - 4}" y="326" font-family="DM Serif Display" font-style="italic" font-size="208" letter-spacing="-12" fill="${R}">dig.</text>`
    + `<text x="${x}" y="416" font-family="Noto Serif JP" font-weight="500" font-size="34" fill="${I}" letter-spacing=".4">この9枚が、<tspan x="${x}" dy="48">だいたい、わたし。</tspan></text>`
    + line(x, 501, 1146, 501)
    + text('4:30', x - 2, 566, 60, 'letter-spacing="-4"')
    + label('09 RECORDS', x + 167, 543, M, 12)
    + label('ONE PERSON.', x + 167, 563, M, 10);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-weight="500">
  <defs>
    <linearGradient id="sleeve" x1="0" y1="0" x2="1" y2="1">
      <stop stop-color="${P}" stop-opacity=".12"/>
      <stop offset=".45" stop-color="${P}" stop-opacity="0"/>
      <stop offset="1" stop-color="${I}" stop-opacity=".10"/>
    </linearGradient>
    <pattern id="paper" width="7" height="9" patternUnits="userSpaceOnUse">
      <path d="M1 2h1M5 6h1" stroke="${W}" stroke-width=".5" opacity=".055"/>
    </pattern>
  </defs>
  ${rect(0, 0, 1200, 630, P)}
  ${rect(0, 0, 1200, 630, 'url(#paper)')}
  ${label('NINE GOOD FINDS.', 61, 50, M, 11)}
  ${grid()}
  ${line(61, 584, 553, 584)}${label('HANDPICKED, NOT SHUFFLED.', 61, 603, M, 9)}
  ${copy(652)}
</svg>`;

async function loadFont([name, url, expectedHash]) {
  const cached = new URL(name, fontDirectory);
  const bytes = await readFile(cached).catch(async error => {
    if (error.code !== 'ENOENT') throw error;
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Font download failed (${response.status}): ${name}`);
    return Buffer.from(await response.arrayBuffer());
  });
  if (createHash('sha256').update(bytes).digest('hex') !== expectedHash) throw new Error(`Font checksum mismatch: ${name}`);
  await writeFile(cached, bytes);
  return bytes;
}

await mkdir(fontDirectory, { recursive: true });
const renderer = await Resvg.async(svg, { font: { fontBuffers: await Promise.all(fonts.map(loadFont)) } });
const rendered = renderer.render();
const png = rendered.asPng();
if (rendered.width !== 1200 || rendered.height !== 630 || png.length >= 300_000) throw new Error(`og.png must be 1200×630 and under 300 KB (${png.length} bytes)`);
await writeFile(destination, png);
console.log(`${fileURLToPath(destination)}: ${png.length} bytes, sha256 ${createHash('sha256').update(png).digest('hex')}`);
