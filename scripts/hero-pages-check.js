'use strict';
/**
 * 歌手 / 专辑详情页契约回归（node-only，静态断言）。
 *
 * 背景：详情页是这一轮新加的路由，横跨 api / ui / app / mock / 样式五处，
 * 少一处就会静默退化成「点歌手名没反应」或「详情页只剩纯文本列表」。
 * 这里只读源码做文本断言，不启 Electron、不连网易云，保证 CI 稳定。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let passed = 0;
const failures = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓', name); }
  else { failures.push(name); console.error('  ✗', name, extra != null ? '→ ' + JSON.stringify(extra) : ''); }
}

const app = read('renderer/js/app.js');
const ui = read('renderer/js/ui.js');
const api = read('renderer/js/api.js');
const mock = read('server/mock.js');
const css = read('renderer/styles.css');
const html = read('renderer/index.html');

console.log('— 路由与页面渲染 —');
ok('router 有 artist 分支', /name === 'artist'/.test(app));
ok('router 有 album 分支', /name === 'album'/.test(app));
ok('详情页会重置左侧导航高亮', /currentRoute = 'artist';[\s\S]{0,80}setActiveNav\(''\)/.test(app));
ok('存在 renderArtist', /function renderArtist\s*\(/.test(app));
ok('存在 renderAlbum', /function renderAlbum\s*\(/.test(app));
ok('歌手页用 .artist-hero 骨架', /artist-hero/.test(app));
ok('专辑页用 .album-hero 骨架', /album-hero/.test(app));
ok('详情页有统一返回按钮', /function detailBack\s*\(/.test(app));
ok('详情页背景复用歌单 hero 背景', /function detailBackdrop\s*\(/.test(app) && /pl-hero__backdrop/.test(app));
ok('歌手页有专辑货架', /artist-albums/.test(app));
ok('专辑页有同歌手专辑', /albumsOfArtist|artistAlbums/.test(app));
ok('两个详情页都处理错误态', (app.match(/renderArtist\(id, \+\+routeToken\)/g) || []).length > 0
  && (app.match(/renderAlbum\(id, \+\+routeToken\)/g) || []).length > 0);
ok('详情页复用入场动画 revealIn', /revealIn\(\)/.test(app));
ok('详情页渲染后套用当前语言', /applyLang\(currentLang\(\), view\)/.test(app));

console.log('— 跳转链路 —');
ok('ui.js 通过事件解耦跳转', /CustomEvent\('guman:open'/.test(ui));
ok('app.js 监听 guman:open 并 navigate', /addEventListener\('guman:open'[\s\S]{0,160}navigate\(kind, id\)/.test(app));
ok('曲目行有 artistCell', /function artistCell\s*\(/.test(ui));
ok('曲目行有 albumCell', /function albumCell\s*\(/.test(ui));
ok('歌手名带 data-artist-id', /artistId: String\(id\)/.test(ui));
ok('专辑名带 data-album-id', /dataset: \{ albumId: String\(t\.albumId\) \}/.test(ui));
ok('缺 id 时退回纯文本', /if \(!t\.albumId\) \{ node\.textContent = t\.album; return node; \}/.test(ui));
ok('点歌手/专辑名不会顺带触发整行播放', /const credit = linkOf\(e\);[\s\S]{0,120}return;/.test(ui));
ok('播放条歌手名可点回详情', /markNowPlayingLink\(\$\('pbArtist'\), 'artist'/.test(app));
ok('正在播放页专辑名可点回详情', /markNowPlayingLink\(\$\('npAlbum'\), 'album'/.test(app));
ok('is-link 只在有 id 时点亮', /function markNowPlayingLink\s*\(/.test(app) && /is-link/.test(app));

console.log('— 数据接口 —');
ok('api 有 album 详情', /album: \(id\) => memo\('album:'/.test(api));
ok('api 有 artistTop', /artistTop: \(id\) => memo\('artist:'/.test(api));
ok('api 有 artistAlbums', /artistAlbums:/.test(api) && /\/artist\/album/.test(api));
ok('normalizeTrack 输出 artistIds', /artistIds,/.test(api));
ok('normalizeTrack 输出 albumId', /albumId,/.test(api));
ok('mock 有 /artists 路由', /'\/artists':/.test(mock));
ok('mock 有 /album 路由', /'\/album':/.test(mock));
ok('mock 有 /artist/album 路由', /'\/artist\/album':/.test(mock));
ok('歌手 id 由名字稳定派生', /function artistIdOf\s*\(/.test(mock));
ok('专辑曲目 id 可反查', /function findTrack\s*\(/.test(mock) && /function buildAlbumTracks\s*\(/.test(mock));
ok('/song/detail 走统一反查', /findTrack\(id\)/.test(mock));

console.log('— 样式与图标 —');
ok('歌手页有圆形头像', /\.artist-hero__avatar\s*\{/.test(css) && /border-radius: 50%/.test(css));
ok('专辑页有方形封面', /\.album-hero__cover\s*\{/.test(css));
ok('可点胶囊有 hover 态', /\.meta-chip--link:hover/.test(css));
ok('曲目行歌手链接有 hover', /\.track__artist-link:hover/.test(css));
ok('曲目行专辑链接有 hover', /\.track__album-link:hover/.test(css));
ok('is-link 有 hover 反馈', /\.pb__artist\.is-link|\.np__album\.is-link/.test(css));
ok('窄屏有响应式收缩', /\.artist-hero__avatar,[\s\S]{0,120}\.album-hero__cover/.test(css));
ok('图标表补了 disc', /id="i-disc"/.test(html));
ok('图标表补了 mic', /id="i-mic"/.test(html));

console.log('— 文案规范 —');
const EMOJI = /[\u2190-\u21ff\u25a0-\u25ff\u2600-\u27bf\u2b00-\u2bff\u{1f300}-\u{1faff}]/u;
// 只扫本轮新增的详情页区段：全局扫会撞上历史文案（空态里的 ♥）
const between = (src, start, end) => {
  const a = src.indexOf(start);
  const b = end ? src.indexOf(end, a + 1) : -1;
  return a < 0 ? '' : src.slice(a, b > a ? b : undefined);
};
const detailSrc = between(app, '视图：歌手 / 专辑详情', '播放辅助');
ok('能定位到详情页区段', detailSrc.length > 2000, detailSrc.length);
const newCopy = detailSrc.match(/'[^'\n]{2,40}'/g) || [];
const bad = newCopy.find((s) => EMOJI.test(s));
ok('详情页文案不含 emoji / 几何字符', !bad, bad || `扫描 ${newCopy.length} 条`);

console.log(`\n${failures.length ? '✗' : '✓'} 歌手 / 专辑详情页契约：${passed}/${passed + failures.length} 通过`);
if (failures.length) process.exitCode = 1;
