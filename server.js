const express = require('express');
const cors = require('cors');
const ytSearch = require('yt-search');
const ytdl = require('@distube/ytdl-core');
const YoutubeMusicApi = require('youtube-music-api');

const app = express();
app.use(cors());

const responseCache = new Map();

const getCachedValue = (cache, key) => {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value;
};

const setCachedValue = (cache, key, value, ttlMs) => {
  cache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
  return value;
};

const ytMusic = new YoutubeMusicApi();
let ytMusicInit = false;
const initYt = async () => {
  if (!ytMusicInit) {
    await ytMusic.initalize();
    ytMusicInit = true;
  }
};

const formatOutput = (results) => {
  if (!results) return [];
  return results.map(item => ({
    id: item.videoId,
    title: item.title,
    thumbnail: item.thumbnail || item.image || '',
    channelName: item.author?.name || 'YouTube',
    channelAvatar: `https://i.pravatar.cc/150?u=${item.videoId}`,
    views: item.views ? `${(item.views / 1000).toFixed(1)}K views` : 'N/A',
    timestamp: item.ago || 'Recently',
    duration: item.timestamp || '0:00',
    videoUrl: item.url || `https://www.youtube.com/watch?v=${item.videoId}`
  }));
};

const formatShortsOutput = (results) => {
  if (!results) return [];
  return results
    .filter(item => item && item.videoId)
    .filter(item => {
      if (!item.seconds) return true;
      return Number(item.seconds) <= 90; // Filter shorts by duration
    })
    .map(item => ({
      id: item.videoId,
      title: item.title,
      thumbnail: item.thumbnail || item.image || '',
      videoUrl: `https://www.youtube.com/shorts/${item.videoId}`,
      channelName: item.author?.name || 'YouTube Shorts',
      channelAvatar: `https://i.pravatar.cc/150?u=short-${item.videoId}`,
      likes: item.views ? `${Math.round(item.views / 1000)}K` : '12K',
      comments: '1.2K',
    }));
};

app.get('/search', async (req, res) => {
  const query = req.query.q;
  if (!query) return res.status(400).json({ error: 'Missing query' });

  try {
    const cacheKey = `search:${query}`;
    const cached = getCachedValue(responseCache, cacheKey);
    if (cached) return res.json(cached);

    const r = await ytSearch(query);
    const videos = (r.videos || []).slice(0, 15);
    res.json(setCachedValue(responseCache, cacheKey, formatOutput(videos), 1000 * 60 * 5));
  } catch (err) {
    console.error('Search error:', err);
    res.status(500).json({ error: 'Search failed' });
  }
});

app.get('/trending', async (req, res) => {
  try {
    const cacheKey = 'trending';
    const cached = getCachedValue(responseCache, cacheKey);
    if (cached) return res.json(cached);

    const r = await ytSearch('trending viral videos today');
    const videos = (r.videos || []).slice(0, 15);
    res.json(setCachedValue(responseCache, cacheKey, formatOutput(videos), 1000 * 60 * 5));
  } catch (err) {
    console.error('Trending error:', err);
    res.status(500).json({ error: 'Trending failed' });
  }
});

app.get('/shorts', async (req, res) => {
  try {
    const page = Number(req.query.page || 0);
    const cacheKey = `shorts:${page}`;
    const cached = getCachedValue(responseCache, cacheKey);
    if (cached) return res.json(cached);

    const rotatedBuckets = [
      ['viral youtube shorts trending now', 'india trending youtube shorts'],
      ['funny viral youtube shorts', 'gaming youtube shorts trending'],
      ['motivation shorts trending', 'dance shorts youtube viral']
    ];
    const searchBuckets = rotatedBuckets[page % rotatedBuckets.length];

    const outputs = await Promise.all(
      searchBuckets.map(query => ytSearch(query).catch(() => ({ videos: [] })))
    );

    const results = outputs.flatMap(output => output.videos || []);
    const shorts = formatShortsOutput(results)
      .filter((item, index, array) => array.findIndex(entry => entry.id === item.id) === index)
      .slice(0, 18);

    res.json(setCachedValue(responseCache, cacheKey, shorts, 1000 * 60 * 3));
  } catch (err) {
    console.error('Shorts error:', err);
    res.status(500).json({ error: 'Shorts fetch failed' });
  }
});

app.get('/music-search', async (req, res) => {
  const query = req.query.q || 'latest hit songs';
  try {
    const cacheKey = `music-search:${query}`;
    const cached = getCachedValue(responseCache, cacheKey);
    if (cached) return res.json(cached);

    await initYt();
    const result = await ytMusic.search(query, 'song');
    const songs = result.content.map(song => {
       const artistName = Array.isArray(song.artist) ? song.artist.map(a => a.name).join(', ') : (song.artist?.name || 'Unknown Artist');
       return {
         id: song.videoId,
         title: song.name,
         artist: artistName,
         albumArt: song.thumbnails && song.thumbnails.length > 0 ? song.thumbnails[song.thumbnails.length - 1].url : `https://i.pravatar.cc/300?u=${song.videoId}`,
         duration: song.duration ? `${Math.floor(song.duration / 1000 / 60)}:${Math.floor((song.duration / 1000) % 60).toString().padStart(2, '0')}` : '3:00',
         videoUrl: `https://www.youtube.com/watch?v=${song.videoId}`
       };
    });
    res.json(setCachedValue(responseCache, cacheKey, songs, 1000 * 60 * 10));
  } catch (e) {
    console.error('YT Music search failed:', e);
    res.status(500).json({ error: 'YT Music search failed' });
  }
});

app.get('/music-trending', async (req, res) => {
  try {
     const cacheKey = 'music-trending';
     const cached = getCachedValue(responseCache, cacheKey);
     if (cached) return res.json(cached);

     await initYt();
     const result = await ytMusic.search('Global Top 50', 'song');
     const songs = result.content.map(song => {
       const artistName = Array.isArray(song.artist) ? song.artist.map(a => a.name).join(', ') : (song.artist?.name || 'Unknown Artist');
       return {
         id: song.videoId,
         title: song.name,
         artist: artistName,
         albumArt: song.thumbnails && song.thumbnails.length > 0 ? song.thumbnails[song.thumbnails.length - 1].url : `https://i.pravatar.cc/300?u=${song.videoId}`,
         duration: song.duration ? `${Math.floor(song.duration / 1000 / 60)}:${Math.floor((song.duration / 1000) % 60).toString().padStart(2, '0')}` : '3:00',
         videoUrl: `https://www.youtube.com/watch?v=${song.videoId}`
       };
    });
    res.json(setCachedValue(responseCache, cacheKey, songs, 1000 * 60 * 10));
  } catch(e) {
    console.error('YT Music trending failed:', e);
    res.status(500).json({ error: 'YT Music trending failed' });
  }
});

app.get('/stream', async (req, res) => {
  const url = req.query.url;
  const mode = req.query.mode || 'video';
  const requestedQuality = req.query.quality || 'auto';

  if (!url) return res.status(400).json({ error: 'Missing url' });

  try {
    const cacheKey = `stream:${url}:${mode}:${requestedQuality}`;
    const cached = getCachedValue(responseCache, cacheKey);
    if (cached) return res.json(cached);

    // Completely bypass non-YouTube direct MP4 links (such as when testing with mock data)
    const isYouTube = url.includes('youtube.com') || url.includes('youtu.be');
    if (!isYouTube) {
      const payload = {
        videoUrl: mode === 'music' ? null : url,
        audioUrl: url,
        title: 'Direct Video Stream',
        thumbnail: 'https://i.pravatar.cc/150?u=fallback',
        artist: 'System',
        duration: 'Unknown',
        qualities: [{ id: 'auto', label: 'Auto' }],
        selectedQuality: 'auto',
        resolvedQuality: 'auto',
      };
      return res.json(setCachedValue(responseCache, cacheKey, payload, 1000 * 60 * 15));
    }

    // Standard YouTube URL handling via ytdl-core
    const info = await ytdl.getInfo(url);
    const videoFormats = ytdl.filterFormats(info.formats, 'videoandaudio');
    const audioFormats = ytdl.filterFormats(info.formats, 'audioonly');

    const qualitiesMap = new Map();
    videoFormats.forEach(f => {
      if (f.height) {
        qualitiesMap.set(String(f.height), { id: String(f.height), label: `${f.height}p` });
      }
    });
    
    // Sort high to low
    const qualities = Array.from(qualitiesMap.values()).sort((a,b) => parseInt(b.id) - parseInt(a.id));

    let selectedVideoFormat = videoFormats.sort((a,b) => (b.height||0) - (a.height||0))[0]; 
    if (requestedQuality !== 'auto' && mode !== 'video') {
      const reqHeight = parseInt(requestedQuality);
      if (!isNaN(reqHeight)) {
        selectedVideoFormat = videoFormats.find(f => f.height === reqHeight) || selectedVideoFormat;
      }
    }

    const bestAudio = ytdl.chooseFormat(audioFormats, { quality: 'highestaudio' }) || selectedVideoFormat;

    let lengthStr = '0:00';
    if (info.videoDetails.lengthSeconds) {
       const totalSeconds = parseInt(info.videoDetails.lengthSeconds, 10);
       lengthStr = `${Math.floor(totalSeconds / 60)}:${(totalSeconds % 60).toString().padStart(2,'0')}`;
    }

    const payload = {
      videoUrl: mode === 'music' ? null : (selectedVideoFormat?.url || ''),
      audioUrl: bestAudio?.url || '',
      title: info.videoDetails.title,
      thumbnail: info.videoDetails.thumbnails.length > 0 ? info.videoDetails.thumbnails[info.videoDetails.thumbnails.length - 1].url : '',
      artist: info.videoDetails.author.name,
      duration: lengthStr,
      qualities: qualities.length > 0 ? qualities : [{ id: 'auto', label: 'Auto' }],
      selectedQuality: mode === 'music' ? 'audio' : String(requestedQuality),
      resolvedQuality: mode === 'music' ? 'audio' : (selectedVideoFormat?.height ? `${selectedVideoFormat.height}p` : 'auto'),
    };

    res.json(setCachedValue(responseCache, cacheKey, payload, 1000 * 60 * 15));

  } catch (err) {
    console.error(`[Stream extraction failed]: ${err.message}`);
    res.status(500).json({ error: 'Stream extraction failed' });
  }
});

if (process.env.NODE_ENV !== 'production') {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Streamix Backend running on port ${PORT}`);
  });
}

// Required for Vercel
module.exports = app;
