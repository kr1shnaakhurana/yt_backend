const express = require('express');
const cors = require('cors');
const ytDlp = require('yt-dlp-exec');
const YoutubeMusicApi = require('youtube-music-api');

const app = express();
app.use(cors());

const responseCache = new Map();
const streamInfoCache = new Map();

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
  return results.map(item => ({
    id: item.id,
    title: item.title,
    thumbnail: item.thumbnail || (item.thumbnails && item.thumbnails.length > 0 ? item.thumbnails[item.thumbnails.length - 1].url : ''),
    channelName: item.uploader || item.channel || item.uploader_id || 'YouTube',
    channelAvatar: `https://i.pravatar.cc/150?u=${item.id}`,
    views: item.view_count ? `${(item.view_count / 1000).toFixed(1)}K views` : 'N/A',
    timestamp: item.upload_date || 'Recently',
    duration: item.duration_string || (item.duration ? `${Math.floor(item.duration / 60)}:${(item.duration % 60).toString().padStart(2, '0')}` : '0:00'),
    videoUrl: item.webpage_url || `https://www.youtube.com/watch?v=${item.id}`
  }));
};

const formatShortsOutput = (results) => {
  return results
    .filter(item => item && item.id)
    .filter(item => {
      if (!item.duration) return true;
      return Number(item.duration) <= 90;
    })
    .map(item => ({
      id: item.id,
      title: item.title,
      thumbnail:
        item.thumbnail ||
        (item.thumbnails && item.thumbnails.length > 0
          ? item.thumbnails[item.thumbnails.length - 1].url
          : ''),
      videoUrl: `https://www.youtube.com/shorts/${item.id}`,
      channelName: item.uploader || item.channel || item.uploader_id || 'YouTube Shorts',
      channelAvatar: `https://i.pravatar.cc/150?u=short-${item.id}`,
      likes: item.like_count ? `${Math.round(item.like_count / 1000)}K` : '12K',
      comments: item.comment_count ? `${Math.round(item.comment_count / 1000)}K` : '1.2K',
    }));
};

const getVideoFormats = (output) => {
  return (output.formats || [])
    .filter((format) =>
      format &&
      format.url &&
      format.vcodec !== 'none' &&
      format.height,
    )
    .sort((left, right) => (left.height || 0) - (right.height || 0));
};

const getProgressiveVideoFormats = (output) => {
  return (output.formats || [])
    .filter((format) =>
      format &&
      format.url &&
      format.vcodec !== 'none' &&
      format.acodec !== 'none' &&
      format.height &&
      (format.ext === 'mp4' || format.ext === 'webm'),
    )
    .sort((left, right) => (left.height || 0) - (right.height || 0));
};

const buildVideoQualities = (formats) => {
  const seen = new Set();

  return formats
    .filter((format) => {
      const key = String(format.height || format.format_id || '');
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((format) => ({
      id: String(format.height),
      label: format.height ? `${format.height}p` : String(format.format_note || 'Auto'),
      height: format.height || undefined,
    }));
};

const selectVideoFormat = (formats, requestedQuality) => {
  if (!formats.length) {
    return null;
  }

  if (requestedQuality && requestedQuality !== 'auto') {
    const requestedHeight = Number(requestedQuality);
    if (!Number.isNaN(requestedHeight) && requestedHeight > 0) {
      const exactOrNearest = [...formats]
        .filter((format) => (format.height || 0) <= requestedHeight)
        .sort((left, right) => (right.height || 0) - (left.height || 0))[0];

      if (exactOrNearest) {
        return exactOrNearest;
      }
    }

    return (
      formats.find((format) => String(format.format_id) === String(requestedQuality)) ||
      null
    );
  }

  return (
    formats.find((format) => (format.height || 0) >= 480 && (format.height || 0) <= 720) ||
    formats[Math.min(formats.length - 1, Math.floor(formats.length / 2))] ||
    formats[formats.length - 1]
  );
};

const selectAudioFormat = (output) => {
  return (
    (output.formats || [])
      .filter((format) => format && format.url && format.acodec !== 'none')
      .sort((left, right) => (right.abr || 0) - (left.abr || 0))[0] || null
  );
};

const getStreamInfo = async (url) => {
  const cached = getCachedValue(streamInfoCache, url);
  if (cached) {
    return cached;
  }

  const output = await ytDlp(url, {
    dumpJson: true,
    noCheckCertificates: true,
    noWarnings: true,
    cacheDir: '/tmp',
  });

  return setCachedValue(streamInfoCache, url, output, 1000 * 60 * 20);
};

app.get('/search', async (req, res) => {
  const query = req.query.q;
  if (!query) return res.status(400).json({ error: 'Missing query' });

  try {
    const cacheKey = `search:${query}`;
    const cached = getCachedValue(responseCache, cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const output = await ytDlp(`ytsearch15:${query}`, {
      dumpSingleJson: true,
      flatPlaylist: true,
      noCheckCertificates: true,
      noWarnings: true,
      ignoreErrors: true,
      cacheDir: '/tmp',
    });

    const results = output.entries || [];
    res.json(setCachedValue(responseCache, cacheKey, formatOutput(results), 1000 * 60 * 5));
  } catch (err) {
    console.error('Search error:', err);
    res.status(500).json({ error: 'Search failed' });
  }
});

app.get('/trending', async (req, res) => {
  try {
    const cacheKey = 'trending';
    const cached = getCachedValue(responseCache, cacheKey);
    if (cached) {
      return res.json(cached);
    }

    // Direct feed scraping often gets redirected/blocked by YouTube. 
    // We use a high-volume search query to simulate trending feeds consistently.
    const output = await ytDlp('ytsearch15:trending viral videos today', {
      dumpSingleJson: true,
      flatPlaylist: true,
      noCheckCertificates: true,
      noWarnings: true,
      ignoreErrors: true,
      cacheDir: '/tmp',
    });

    const results = output.entries || [];
    res.json(setCachedValue(responseCache, cacheKey, formatOutput(results), 1000 * 60 * 5));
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
    if (cached) {
      return res.json(cached);
    }

    const rotatedBuckets = [
      [
        'ytsearch8:viral youtube shorts trending now',
        'ytsearch8:india trending youtube shorts',
        'ytsearch8:music remix shorts viral',
      ],
      [
        'ytsearch8:funny viral youtube shorts',
        'ytsearch8:gaming youtube shorts trending',
        'ytsearch8:bollywood shorts viral',
      ],
      [
        'ytsearch8:motivation shorts trending',
        'ytsearch8:dance shorts youtube viral',
        'ytsearch8:tech shorts youtube trending',
      ],
    ];

    const searchBuckets = rotatedBuckets[page % rotatedBuckets.length];

    const outputs = await Promise.all(
      searchBuckets.map((query) =>
        ytDlp(query, {
          dumpSingleJson: true,
          flatPlaylist: true,
          noCheckCertificates: true,
          noWarnings: true,
          ignoreErrors: true,
          cacheDir: '/tmp',
        }).catch(() => ({ entries: [] })),
      ),
    );

    const results = outputs.flatMap((output) => output.entries || []);
    const shorts = formatShortsOutput(results)
      .filter((item, index, array) => array.findIndex((entry) => entry.id === item.id) === index)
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
    if (cached) {
      return res.json(cached);
    }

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
     if (cached) {
       return res.json(cached);
     }

     await initYt();
     // 'browse' with high-level charts typically acts as trending. We fallback to default popular search.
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
  const quality = req.query.quality || 'auto';

  if (!url) return res.status(400).json({ error: 'Missing url' });

  try {
    const cacheKey = `stream:${url}:${mode}:${quality}`;
    const cached = getCachedValue(responseCache, cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const output = await getStreamInfo(url);
    const allVideoFormats = getVideoFormats(output);
    const progressiveFormats = getProgressiveVideoFormats(output);
    const selectedVideoFormat = selectVideoFormat(progressiveFormats, quality);
    const selectedAudioFormat = selectAudioFormat(output);
    const payload = {
      videoUrl: mode === 'music'
        ? null
        : selectedVideoFormat?.url || output.url,
      audioUrl: selectedAudioFormat?.url || output.url,
      title: output.title,
      thumbnail: output.thumbnail,
      artist: output.uploader || output.channel,
      duration: output.duration_string || output.duration,
      qualities: buildVideoQualities(allVideoFormats),
      selectedQuality:
        mode === 'music'
          ? 'audio'
          : String(quality || 'auto'),
      resolvedQuality:
        mode === 'music'
          ? 'audio'
          : selectedVideoFormat?.height
            ? `${selectedVideoFormat.height}p`
            : 'auto',
    };

    res.json(setCachedValue(responseCache, cacheKey, payload, 1000 * 60 * 15));

  } catch (err) {
    console.error(`[Stream extraction failed for URL]: ${url}`);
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
