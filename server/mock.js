'use strict';
/**
 * 离线降级数据层（mock）
 * 响应结构刻意与 NeteaseCloudMusicApi 保持一致，渲染层无需感知在线/离线差异。
 * 封面图留空 (picUrl='')，由前端按 id/标题生成渐变封面，从而完全离线可用。
 * 音频地址指向 SoundHelix 公开示例曲（需联网）；离线场景可由"本地音乐"功能覆盖。
 */

const ARTISTS = [
  'Buradarrr', '索尼音乐国际', '远程大坝', '洛米Gemini', 'Lelow',
  '小浣熊爱吃小鱼仔', '泽泽不爱吃糖', '丨IIIIIIIIII丨', '霓虹海', '夜航星',
  '陈鸿宇', '房东的猫', '棱镜', '回春丹', '夏日入侵企画',
];
const SONG_NAMES = [
  '开口沦陷', '大梦一场', '秋风拂面', '破碎感深夜', '通勤路上',
  '心灵复苏', '舞力全开', '清新宁静', '治愈磁场', '明亮自然',
  '顶级旋律', '松弛感', '扩次元神曲', '摇滚灵魂', '轻音乐',
  '月光边境', '霓虹城市', '凌晨三点', '海岸线', '余温',
  '像风一样', '晚安', '南方姑娘', '少年', '我记得',
  '夜曲', '稻香', '晴天', '七里香', '告白气球',
  '起风了', '平凡之路', '光年之外', '演员', '成都',
  '斑马斑马', '理想三旬', '海阔天空', '光辉岁月', '突然好想你',
  '温柔', '倔强', '后来', '童话', '遇见',
  '十年', '江南', '一千年以后', '夜空中最亮的星', '追光者',
  '体面', '说散就散', '慢慢喜欢你', '小幸运', '水星记',
];
const PLAYLISTS = [
  { id: 18271967084, name: '欧美R&B｜“顶级旋律 开口沦陷”', playCount: 70000, desc: '开口即沦陷的旋律线，适合深夜独处。', tags: ['R&B', '欧美'], cat: '欧美' },
  { id: 18180542999, name: '美式欧美说唱 | 慵懒旋律松弛感', playCount: 20000, desc: '慵懒的 flows，松弛又带感。', tags: ['说唱', '欧美'], cat: '欧美' },
  { id: 18374591158, name: '【中式美学】大梦一场，醒来归零', playCount: 80000, desc: '一盏茶，一场梦。', tags: ['国风', '民谣'], cat: '华语' },
  { id: 18428485896, name: '扩次元日语潮流神曲 点开就停不下来', playCount: 60000, desc: '日系潮流，循环上头。', tags: ['日语', '流行'], cat: '日语' },
  { id: 18309787841, name: '【高能量轻音】清新宁静 治愈磁场', playCount: 10000, desc: '明亮自然，给电量不足的你。', tags: ['轻音乐', '治愈'], cat: '轻音乐' },
  { id: 18170330057, name: '欧美R&B天花板 | 流行旋律氛围感沦陷', playCount: 5114, desc: '氛围感拉满。', tags: ['R&B', '流行'], cat: '欧美' },
  { id: 18359211192, name: '欧美emo独享｜破碎感深夜伤感旋律', playCount: 1099, desc: '只属于深夜的破碎。', tags: ['emo', '欧美'], cat: '欧美' },
  { id: 26467411, name: '那些你熟悉却又不知道名字的轻音乐', playCount: 130000000, desc: '耳熟，却叫不出名字。', tags: ['轻音乐', '纯音乐'], cat: '轻音乐' },
  { id: 18194128578, name: 'Queen皇后乐队｜摇滚灵魂不朽', playCount: 40000, desc: 'We will rock you. 永远的摇滚。', tags: ['摇滚', '经典'], cat: '欧美' },
  { id: 18339554377, name: '韩流KPOP｜通勤路上｜心灵复苏', playCount: 100000, desc: '一秒回血的通勤歌单。', tags: ['KPOP', '韩语'], cat: '韩语' },
  { id: 18173414425, name: 'KPOP 舞力全开 | 跟着元气节拍一键嗨跳', playCount: 10000, desc: '别坐着了，动起来。', tags: ['KPOP', '舞曲'], cat: '韩语' },
  { id: 18392644351, name: '散步听这首｜秋风拂面的欧美氛围感歌单', playCount: 20000, desc: '配一杯热茶刚刚好。', tags: ['欧美', '氛围'], cat: '欧美' },
  { id: 18290000101, name: '深夜电台｜夜曲与失眠', playCount: 66000, desc: '夜曲、晴天、稻香，把深夜调成单曲循环。', tags: ['深夜', '华语'], cat: '华语' },
  { id: 18290000102, name: '通勤回血｜元气摇滚与节奏', playCount: 88000, desc: '地铁到公司的十五分钟，也要有鼓点。', tags: ['通勤', '摇滚'], cat: '摇滚' },
  { id: 18290000103, name: '治愈电台｜温柔指弹轻音乐', playCount: 42000, desc: '把音量调低一点，世界就温柔一点。', tags: ['治愈', '轻音乐'], cat: '轻音乐' },
  { id: 18290000104, name: '华语金曲收藏夹｜晴天与少年', playCount: 210000, desc: '从稻香到晴天，耳机里的一整个青春。', tags: ['华语', '流行'], cat: '华语' },
  { id: 18290000105, name: '摇滚现场｜把音量开到最大', playCount: 33000, desc: '鼓点、失真与嘶吼，今晚不睡了。', tags: ['摇滚', '现场'], cat: '摇滚' },
];

// 简单的确定性伪随机，保证每次启动数据一致
function rng(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// 歌手 / 专辑详情页要求「曲目 → 歌手 / 专辑」能跳回去，因此这些 id 必须稳定。
// 早先 ar[].id 用 rand() 现算，每首歌点进去都可能落到另一个「歌手」上，
// 这里改成按名字表下标固定派生：名字 → id 永远一致。
const ARTIST_ID_BASE = 3001;
function artistIdOf(name) {
  const i = ARTISTS.indexOf(name);
  return ARTIST_ID_BASE + (i < 0 ? 0 : i);
}
function artistNameOf(id) {
  const i = Number(id) - ARTIST_ID_BASE;
  return ARTISTS[i] || ARTISTS[0];
}

// 每位歌手两张专辑，id 与「名字 → 下标」同样是确定性的。
const ALBUM_TITLES = [
  '夜航', '潮汐', '回声', '北方以北', '静默的海', '午夜电车',
  '旧日烟火', '顺时针', '无人剧场', '光年外的信', '单向街', '雨天限定',
  '逆流', '风的形状', '晚风收集者',
];
const ALBUM_ID_BASE = 5001;
const ALBUMS = [];
ARTISTS.forEach((name, i) => {
  for (let k = 0; k < 2; k++) {
    const idx = i * 2 + k;
    ALBUMS.push({
      id: ALBUM_ID_BASE + idx,
      name: ALBUM_TITLES[idx % ALBUM_TITLES.length],
      artist: name,
      artistId: artistIdOf(name),
      publishTime: Date.UTC(2019 + (idx % 6), idx % 12, 1 + (idx % 27)),
      size: 8 + (idx % 4),
    });
  }
});
const albumById = (id) => ALBUMS.find((a) => a.id === Number(id)) || ALBUMS[0];
const albumsOfArtist = (artistId) => ALBUMS.filter((a) => a.artistId === Number(artistId));

// 专辑曲目：id = 专辑 id * 100 + 序号，与歌单曲目（playlistId*1000）不冲突
function buildAlbumTracks(album) {
  const rand = rng(album.id);
  const out = [];
  for (let i = 0; i < album.size; i++) {
    out.push({
      id: album.id * 100 + i + 1,
      name: SONG_NAMES[Math.floor(rand() * SONG_NAMES.length)],
      ar: [{ id: album.artistId, name: album.artist }],
      al: { id: album.id, name: album.name, picUrl: '' },
      dt: Math.floor(180000 + rand() * 140000),
      fee: 0,
    });
  }
  return out;
}

function buildTracks(playlistId, count) {
  const rand = rng(playlistId);
  const tracks = [];
  for (let i = 0; i < count; i++) {
    const id = playlistId * 1000 + i + 1;
    const name = SONG_NAMES[Math.floor(rand() * SONG_NAMES.length)] + (rand() > 0.6 ? ` (${i + 1})` : '');
    const arCount = rand() > 0.7 ? 2 : 1;
    const ar = [];
    for (let a = 0; a < arCount; a++) {
      const an = ARTISTS[Math.floor(rand() * ARTISTS.length)];
      ar.push({ id: artistIdOf(an), name: an });
    }
    // 专辑跟着主歌手走：点曲目里的专辑名能落到真实存在的专辑详情
    const own = albumsOfArtist(ar[0].id);
    const al = own[rand() > 0.5 && own.length > 1 ? 1 : 0] || ALBUMS[0];
    const dt = Math.floor(180000 + rand() * 140000);
    tracks.push({
      id,
      name,
      ar,
      al: { id: al.id, name: al.name, picUrl: '' },
      dt,
      // 仅 mock 使用；在线模式由网易云返回
      fee: 0,
    });
  }
  return tracks;
}

// 曲目 id 现在的来源有两种：歌单曲目（playlistId*1000 + n）与专辑曲目（albumId*100 + n）。
// /song/detail 需要按 id 反查，这里统一兜住两条来源。
function findTrack(id) {
  const plId = Math.floor(id / 1000);
  const p = PLAYLISTS.find(x => x.id === plId);
  if (p) {
    const t = buildTracks(p.id, 30).find(x => x.id === id);
    if (t) return t;
  }
  const alId = Math.floor(id / 100);
  const al = ALBUMS.find(x => x.id === alId);
  if (al) return buildAlbumTracks(al).find(x => x.id === id) || null;
  return buildTracks(PLAYLISTS[0].id, 30).find(x => x.id === id) || null;
}

function songUrl(id) {
  const n = (id % 16) + 1;
  return `https://www.soundhelix.com/examples/mp3/SoundHelix-Song-${n}.mp3`;
}

const LYRIC_POOL = [
  ['夜色像潮水漫过窗台', 'Night floods the windowsill like tide'],
  ['我把心事折成纸船', 'I fold my thoughts into paper boats'],
  ['路灯把影子拉得很长', 'Streetlights stretch the shadows long'],
  ['风穿过空荡的走廊', 'Wind walks the empty corridor'],
  ['你说过的话还在回响', 'Your words still echo here'],
  ['时间停在某个瞬间', 'Time stops at a single moment'],
  ['我们就这样慢慢走远', 'We drift apart so slowly'],
  ['耳机里循环着那首歌', 'That song loops inside my headphones'],
  ['城市的灯一盏盏熄灭', 'The city lights go out one by one'],
  ['而我还在等一个答案', 'And I am still waiting for an answer'],
];

// 网易云的 tlyric 常常只翻译其中几行，这里也保留缺口以便验证降级显示
function buildLyric(id) {
  const rand = rng(id + 7);
  const picks = LYRIC_POOL.slice().sort(() => rand() - 0.5).slice(0, 8);
  let t = 4;
  const lrc = [];
  const tlyric = [];
  const timed = [];
  picks.forEach((pair, i) => {
    const mm = String(Math.floor(t / 60)).padStart(2, '0');
    const ss = String(Math.floor(t % 60)).padStart(2, '0');
    const stamp = `[${mm}:${ss}.00]`;
    timed.push({ start: t, text: pair[0] });
    t += 4 + Math.floor(rand() * 3);
    lrc.push(stamp + pair[0]);
    if (i % 4 !== 2) tlyric.push(stamp + pair[1]);
  });
  // 逐字歌词（yrc 形状）：离线也演示卡拉OK高亮。网易云 yrc 的词时间是绝对毫秒，
  // 按字数均分整行时长即可，末字多占一拍避免在高亮结束前闪烁。
  const yrc = timed.map((ln, i) => {
    const next = timed[i + 1];
    const durMs = ((next ? next.start : ln.start + 5) - ln.start) * 1000;
    const chars = Array.from(ln.text);
    const step = Math.max(80, Math.floor(durMs / Math.max(1, chars.length)));
    const parts = chars.map((ch, j) => `(${ln.start * 1000 + j * step},${step},0)${ch}`);
    return `[${ln.start * 1000},${durMs}]${parts.join('')}`;
  }).join('\n');
  const head = `[ti:示例歌曲 ${id}]\n[ar:孤男音乐]\n[al:离线示例]\n`;
  return { lrc: head + lrc.join('\n'), tlyric: tlyric.join('\n'), yrc };
}

function playlistToList(p) {
  return {
    id: p.id,
    name: p.name,
    picUrl: '',
    playCount: p.playCount,
    copywriter: p.desc,
    trackCount: 30,
    tags: p.tags,
    creator: { nickname: p.tags?.[0] || '孤男音乐' },
  };
}

function fullPlaylist(p) {
  const tracks = buildTracks(p.id, 30);
  return {
    playlist: {
      id: p.id,
      name: p.name,
      description: p.desc,
      coverImgUrl: '',
      tags: p.tags,
      playCount: p.playCount,
      trackCount: tracks.length,
      creator: { nickname: p.tags?.[0] || '孤男音乐', userId: 1 },
      trackIds: tracks.map(t => ({ id: t.id })),
      tracks,
    },
    privileges: tracks.map(() => ({ id: 0, fee: 0 })),
  };
}

const routes = {
  '/personalized': async () => ({ result: PLAYLISTS.slice(0, 9).map(playlistToList) }),

  '/top/playlist': async (q) => {
    let list = PLAYLISTS;
    if (q.cat && q.cat !== '全部') list = list.filter(p => (p.cat || '').includes(q.cat) || (p.tags || []).includes(q.cat));
    const limit = parseInt(q.limit || '30', 10);
    return { playlists: list.slice(0, limit).map(playlistToList), total: list.length, more: false, cat: q.cat || '全部' };
  },

  '/playlist/detail': async (q) => {
    const p = PLAYLISTS.find(x => x.id === Number(q.id)) || PLAYLISTS[0];
    return fullPlaylist(p);
  },

  '/playlist/track/all': async (q) => {
    const p = PLAYLISTS.find(x => x.id === Number(q.id)) || PLAYLISTS[0];
    return { songs: buildTracks(p.id, 30) };
  },

  '/song/detail': async (q) => {
    const ids = String(q.id).split(',').map(Number);
    const songs = [];
    for (const id of ids) {
      const t = findTrack(id);
      if (t) songs.push(t);
    }
    return { songs };
  },

  '/search': async (q) => {
    const kw = (q.keywords || '').toLowerCase();
    const type = Number(q.type || '1');
    if (type === 1000) {
      const playlists = PLAYLISTS.filter(p => !kw
        || p.name.toLowerCase().includes(kw)
        || (p.desc || '').toLowerCase().includes(kw)
        || (p.tags || []).join(',').toLowerCase().includes(kw)
      ).map(playlistToList);
      return { result: { playlists, playlistCount: playlists.length, more: false } };
    }
    // 默认按歌曲搜
    const songs = [];
    for (const p of PLAYLISTS) {
      const tracks = buildTracks(p.id, 30);
      for (const t of tracks) {
        if (!kw || t.name.toLowerCase().includes(kw) || t.ar.some(a => a.name.toLowerCase().includes(kw))) songs.push(t);
      }
    }
    const limit = parseInt(q.limit || '30', 10);
    return { result: { songs: songs.slice(0, limit), songCount: songs.length, more: songs.length > limit } };
  },

  '/song/url': async (q) => {
    const ids = String(q.id).split(',').map(Number);
    const data = ids.map(id => ({ id, url: songUrl(id), br: 320000, size: 5242880, type: 'mp3', md5: '' }));
    return { data };
  },

  '/lyric': async (q) => {
    const id = Number(q.id) || 1;
    const l = buildLyric(id);
    // 三分之一的示例歌曲没有译文，用来验证「翻译这首歌」的兜底入口
    const t = id % 3 === 0 ? '' : l.tlyric;
    return {
      lrc: { version: 0, lyric: l.lrc },
      tlyric: { version: 0, lyric: t },
      yrc: { version: 1, lyric: l.yrc },
      code: 200,
    };
  },

  // 私人 FM：离线模式从内置曲库挑一批歌，结构对齐网易云 /personal_fm
  '/personal_fm': async () => {
    const data = [];
    for (const p of PLAYLISTS.slice(0, 5)) {
      for (const t of buildTracks(p.id, 6)) data.push(t);
    }
    return { code: 200, data };
  },

  // 每日推荐（离线用示例曲库凑一份，保证首屏在断网时也不空）
  // 键名与上游一致：/recommend/songs 与 /recommend/resource 都返回 recommend 数组
  '/recommend/songs': async () => {
    const songs = buildTracks(PLAYLISTS[0].id, 10).concat(buildTracks(PLAYLISTS[2].id, 6));
    return { code: 200, recommend: songs, explain: '离线示例：按内置曲库生成' };
  },

  '/recommend/resource': async () => ({
    code: 200,
    recommend: [PLAYLISTS[12], PLAYLISTS[13], PLAYLISTS[14], PLAYLISTS[15]].map(playlistToList),
  }),

  '/personalized/newsong': async () => {
    const out = [];
    for (const p of PLAYLISTS.slice(0, 4)) {
      for (const t of buildTracks(p.id, 30).slice(0, 3)) {
        out.push({
          id: t.id, name: t.name, artists: t.ar, duration: t.dt,
          album: { id: t.al.id, name: t.al.name, picUrl: '' },
        });
      }
    }
    return { code: 200, result: out };
  },

  // 歌单订阅：离线模式只回状态，不落库（收藏仍会写进本地命名歌单）
  '/playlist/subscribe': async (q) => ({ code: 200, msg: '离线模式：订阅未同步到网易云', t: Number(q.t || 1) }),

  // 账号下的歌单：subscribed=false 自建，true 收藏自他人（与网易云 /user/playlist 字段一致）
  '/user/playlist': async (q) => {
    const limit = parseInt(q.limit || '100', 10);
    const list = PLAYLISTS.slice(0, limit).map((p, i) => ({
      ...playlistToList(p),
      subscribed: i % 3 === 2,
      creator: { userId: 1, nickname: p.tags?.[0] || '孤男音乐' },
    }));
    return { code: 200, playlist: list, more: false };
  },

  // 听歌记录回写：离线没有云端可写，只回成功让本地逻辑走通
  '/scrobble': async () => ({ code: 200, token: 0, failedShares: [] }),

  // ---------- 歌手 / 专辑详情 ----------
  // 结构对齐 NeteaseCloudMusicApi：/artists 回 artist + hotSongs，
  // /album 回 album + songs，/artist/album 回 artist + hotAlbums。
  '/artists': async (q) => {
    const id = Number(q.id) || ARTIST_ID_BASE;
    const name = artistNameOf(id);
    const albums = albumsOfArtist(id);
    const hotSongs = [];
    for (const al of albums) hotSongs.push(...buildAlbumTracks(al));
    // 再补几首歌单里的同名作品，让「热门歌曲」看起来像全站数据而不是单专辑
    for (const p of PLAYLISTS) {
      for (const t of buildTracks(p.id, 30)) {
        if (hotSongs.length >= 30) break;
        if (t.ar.some(a => a.id === id)) hotSongs.push(t);
      }
    }
    return {
      code: 200,
      artist: {
        id,
        name,
        picUrl: '',
        img1v1Url: '',
        briefDesc: `${name}，离线示例曲库中的艺人条目。`,
        albumSize: albums.length,
        musicSize: hotSongs.length,
        fansCount: 1000 + id * 7,
      },
      hotSongs: hotSongs.slice(0, 50),
    };
  },

  '/album': async (q) => {
    const al = albumById(q.id);
    const songs = buildAlbumTracks(al);
    const artist = { id: al.artistId, name: al.artist, picUrl: '', img1v1Url: '' };
    return {
      code: 200,
      album: {
        id: al.id,
        name: al.name,
        picUrl: '',
        description: `《${al.name}》—— ${al.artist} 的离线示例专辑，共 ${songs.length} 首。`,
        publishTime: al.publishTime,
        company: '孤男音乐 · 离线示例',
        size: songs.length,
        artist,
        artists: [artist],
      },
      songs,
    };
  },

  '/artist/album': async (q) => {
    const id = Number(q.id) || ARTIST_ID_BASE;
    const limit = parseInt(q.limit || '30', 10);
    const offset = parseInt(q.offset || '0', 10);
    const list = albumsOfArtist(id);
    const hotAlbums = list.slice(offset, offset + limit).map(al => ({
      id: al.id,
      name: al.name,
      picUrl: '',
      publishTime: al.publishTime,
      size: al.size,
      artist: { id: al.artistId, name: al.artist },
      artists: [{ id: al.artistId, name: al.artist }],
    }));
    return {
      code: 200,
      artist: { id, name: artistNameOf(id), picUrl: '', img1v1Url: '', albumSize: list.length },
      hotAlbums,
      more: offset + hotAlbums.length < list.length,
    };
  },
};

async function handle(pathname, query) {
  const fn = routes[pathname];
  if (!fn) return null;
  return fn(query);
}

module.exports = { handle, songUrl, PLAYLISTS, ARTISTS };
