try { process.loadEnvFile(); } catch {}
require('dns').setServers(['8.8.8.8', '1.1.1.1']);

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { MongoClient } = require('mongodb');

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY;
if (!ADMIN_KEY) {
  console.error('❌ Missing ADMIN_KEY environment variable. Set ADMIN_KEY in .env or hosting settings.');
  process.exit(1);
}
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017';
const MONGO_DB = process.env.MONGO_DB || 'hackle';
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const TURNSTILE_SECRET_KEY = process.env.TURNSTILE_SECRET_KEY || '';
const IS_PROD = process.env.NODE_ENV === 'production';

// --- SECURITY: IP-based Rate Limiter & Admin Brute-Force Protection ---
const rateBuckets = new Map(); // key -> { count, resetAt }
const adminFailures = new Map(); // ip -> { count, lockedUntil }
const lbCache = new Map(); // mode -> { data, expiresAt }
const LB_CACHE_MS = 2000;

function invalidateLbCache() {
  lbCache.clear();
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(key, limit, windowMs) {
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (rateBuckets.size > 10000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (now > v.resetAt) rateBuckets.delete(k);
    }
  }
  return bucket.count <= limit;
}

function isAdminLocked(ip) {
  const rec = adminFailures.get(ip);
  if (!rec) return false;
  if (rec.lockedUntil && Date.now() < rec.lockedUntil) return true;
  if (rec.lockedUntil && Date.now() >= rec.lockedUntil) adminFailures.delete(ip);
  return false;
}

function recordAdminFailure(ip) {
  const rec = adminFailures.get(ip) || { count: 0, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= 5) {
    rec.lockedUntil = Date.now() + 15 * 60 * 1000; // 15 min lockout
    console.warn(`[SECURITY] Admin login locked for IP ${ip} after ${rec.count} failed attempts`);
  }
  adminFailures.set(ip, rec);
}

function clearAdminFailures(ip) {
  adminFailures.delete(ip);
}

async function verifyTurnstile(token, ip) {
  if (!TURNSTILE_SECRET_KEY) return true;
  if (!token) return false;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        secret: TURNSTILE_SECRET_KEY,
        response: String(token),
        remoteip: ip,
      }),
    });
    const data = await res.json();
    return Boolean(data.success);
  } catch {
    return false;
  }
}

let scoresCollection = null;
let roundsCollection = null;
let roundTimer = null;

async function initDb() {
  const client = new MongoClient(MONGO_URI, {
    tls: true,
    tlsAllowInvalidCertificates: true,
  });
  await client.connect();
  const db = client.db(MONGO_DB);
  scoresCollection = db.collection('scores');
  roundsCollection = db.collection('rounds');
  await scoresCollection.createIndex({ playerId: 1 }, { unique: true });
  await scoresCollection.createIndex({ score: -1, attempts: 1 });
  const existingRound = await roundsCollection.findOne({ _id: 'current' });
  if (!existingRound) {
    await roundsCollection.insertOne({
      _id: 'current',
      roundId: 1,
      status: 'waiting',
      startedAt: null,
      roundEndsAt: null,
    });
  }
  console.log(`🗄️  MongoDB connected (${MONGO_DB}.scores & ${MONGO_DB}.rounds)`);
}

// Hackathon / Tech 5-letter words
const HACKATHON_WORDS = [
  'DEBUG', 'STACK', 'REACT', 'CLOUD', 'LINUX', 'MERGE', 'ASYNC', 'PROXY',
  'TOKEN', 'CACHE', 'QUERY', 'FETCH', 'BUILD', 'NODES', 'PIXEL', 'LOGIC',
  'BYTES', 'ARRAY', 'SHELL', 'SWIFT', 'FLASK', 'KAFKA', 'NGINX', 'PORTS',
  'HOSTS', 'PATCH', 'CLONE', 'SCOPE', 'ROUTE', 'STATE', 'HOOKS', 'TYPES',
  'MODEL', 'TRAIN', 'GRAPH', 'QUEUE', 'MUTEX', 'SHARD', 'INDEX', 'PARSE',
  'REGEX', 'STYLE', 'FRAME', 'CYBER', 'HACKS', 'CODES', 'VIRUS'
].filter((w) => w.length === 5);

const COMMON_ENGLISH_WORDS = [
  'ABOUT', 'ABOVE', 'ABUSE', 'ACTOR', 'ACUTE', 'ADMIT', 'ADOPT', 'ADULT', 'AFTER', 'AGAIN',
  'AGENT', 'AGREE', 'AHEAD', 'ALARM', 'ALBUM', 'ALERT', 'ALIKE', 'ALIVE', 'ALLOW', 'ALONE',
  'ALONG', 'ALTER', 'AMONG', 'ANGER', 'ANGLE', 'ANGRY', 'APART', 'APPLE', 'APPLY', 'ARENA',
  'ARGUE', 'ARISE', 'ASIDE', 'ASSET', 'AUDIO', 'AUDIT', 'AVOID', 'AWARD', 'AWARE', 'BADLY',
  'BAKER', 'BASES', 'BASIC', 'BASIS', 'BEACH', 'BEGAN', 'BEGIN', 'BEGUN', 'BEING', 'BELOW',
  'BENCH', 'BIRTH', 'BLACK', 'BLAME', 'BLIND', 'BLOCK', 'BLOOD', 'BOARD', 'BOOST', 'BOOTH',
  'BOUND', 'BRAIN', 'BRAND', 'BREAD', 'BREAK', 'BREED', 'BRIEF', 'BRING', 'BROAD', 'BROKE',
  'BROWN', 'BUILT', 'BUYER', 'CABLE', 'CARRY', 'CATCH', 'CAUSE', 'CHAIN', 'CHAIR', 'CHART',
  'CHASE', 'CHEAP', 'CHECK', 'CHEST', 'CHIEF', 'CHILD', 'CHOSE', 'CIVIL', 'CLAIM', 'CLASS',
  'CLEAN', 'CLEAR', 'CLICK', 'CLOCK', 'CLOSE', 'COACH', 'COAST', 'COULD', 'COUNT', 'COURT',
  'COVER', 'CRAFT', 'CRASH', 'CREAM', 'CRIME', 'CROSS', 'CROWD', 'CROWN', 'CURVE', 'CYCLE',
  'DAILY', 'DANCE', 'DATED', 'DEALT', 'DEATH', 'DEBUT', 'DELAY', 'DEPTH', 'DOING', 'DOUBT',
  'DOZEN', 'DRAFT', 'DRAMA', 'DRAWN', 'DREAM', 'DRESS', 'DRINK', 'DRIVE', 'DROVE', 'DYING',
  'EAGER', 'EARLY', 'EARTH', 'EIGHT', 'ELITE', 'EMPTY', 'ENEMY', 'ENJOY', 'ENTER', 'ENTRY',
  'EQUAL', 'ERROR', 'EVENT', 'EVERY', 'EXACT', 'EXIST', 'EXTRA', 'FAITH', 'FALSE', 'FAULT',
  'FIBER', 'FIELD', 'FIFTH', 'FIFTY', 'FIGHT', 'FINAL', 'FIRST', 'FIXED', 'FLASH', 'FLEET',
  'FLOOR', 'FLUID', 'FOCUS', 'FORCE', 'FORTH', 'FORTY', 'FORUM', 'FOUND', 'FRAUD', 'FRESH',
  'FRONT', 'FRUIT', 'FULLY', 'FUNNY', 'GIANT', 'GIVEN', 'GLASS', 'GLOBE', 'GOING', 'GRACE',
  'GRADE', 'GRAND', 'GRANT', 'GRASS', 'GREAT', 'GREEN', 'GROSS', 'GROUP', 'GROWN', 'GUARD',
  'GUESS', 'GUEST', 'GUIDE', 'HAPPY', 'HEART', 'HEAVY', 'HENCE', 'HORSE', 'HOTEL', 'HOUSE',
  'HUMAN', 'IDEAL', 'IMAGE', 'INNER', 'INPUT', 'ISSUE', 'JOINT', 'JUDGE', 'KNOWN', 'LABEL',
  'LARGE', 'LASER', 'LATER', 'LAUGH', 'LAYER', 'LEARN', 'LEASE', 'LEAST', 'LEAVE', 'LEGAL',
  'LEVEL', 'LIGHT', 'LIMIT', 'LINKS', 'LIVES', 'LOCAL', 'LOOSE', 'LOWER', 'LUCKY', 'LUNCH',
  'LYING', 'MAGIC', 'MAJOR', 'MAKER', 'MARCH', 'MATCH', 'MAYBE', 'MAYOR', 'MEANT', 'MEDIA',
  'METAL', 'MIGHT', 'MINOR', 'MINUS', 'MIXED', 'MONEY', 'MONTH', 'MORAL', 'MOTOR', 'MOUNT',
  'MOUSE', 'MOUTH', 'MOVIE', 'MUSIC', 'NEEDS', 'NEVER', 'NEWLY', 'NIGHT', 'NOISE', 'NORTH',
  'NOTED', 'NOVEL', 'NURSE', 'OCCUR', 'OCEAN', 'OFFER', 'OFTEN', 'ORDER', 'OTHER', 'OUGHT',
  'PAINT', 'PANEL', 'PAPER', 'PARTY', 'PEACE', 'PHASE', 'PHONE', 'PHOTO', 'PIECE', 'PILOT',
  'PITCH', 'PLACE', 'PLAIN', 'PLANE', 'PLANT', 'PLATE', 'POINT', 'POUND', 'POWER', 'PRESS',
  'PRICE', 'PRIDE', 'PRIME', 'PRINT', 'PRIOR', 'PRIZE', 'PROOF', 'PROUD', 'PROVE', 'QUEEN',
  'QUICK', 'QUIET', 'QUITE', 'RADIO', 'RAISE', 'RANGE', 'RAPID', 'RATIO', 'REACH', 'READY',
  'REFER', 'RIGHT', 'RIVAL', 'RIVER', 'ROUGH', 'ROUND', 'ROYAL', 'RURAL', 'SCALE', 'SCENE',
  'SCORE', 'SENSE', 'SERVE', 'SEVEN', 'SHALL', 'SHAPE', 'SHARE', 'SHARP', 'SHEET', 'SHELF',
  'SHIFT', 'SHIRT', 'SHOCK', 'SHOOT', 'SHORT', 'SHOWN', 'SIGHT', 'SINCE', 'SIXTH', 'SIXTY',
  'SIZED', 'SKILL', 'SLEEP', 'SLIDE', 'SMALL', 'SMART', 'SMILE', 'SMOKE', 'SOLID', 'SOLVE',
  'SORRY', 'SOUND', 'SOUTH', 'SPACE', 'SPARE', 'SPEAK', 'SPEED', 'SPEND', 'SPENT', 'SPLIT',
  'SPOKE', 'SPORT', 'STAFF', 'STAGE', 'STAKE', 'STAND', 'START', 'STEAM', 'STEEL', 'STICK',
  'STILL', 'STOCK', 'STONE', 'STOOD', 'STORE', 'STORM', 'STORY', 'STRIP', 'STUCK', 'STUDY',
  'STUFF', 'SUGAR', 'SUITE', 'SUPER', 'SWEET', 'TABLE', 'TAKEN', 'TASTE', 'TAXES', 'TEACH',
  'TEETH', 'THANK', 'THEFT', 'THEIR', 'THEME', 'THERE', 'THESE', 'THICK', 'THING', 'THINK',
  'THIRD', 'THOSE', 'THREE', 'THREW', 'THROW', 'TIGHT', 'TIMES', 'TIRED', 'TITLE', 'TODAY',
  'TOPIC', 'TOTAL', 'TOUCH', 'TOUGH', 'TOWER', 'TRACK', 'TRADE', 'TREAT', 'TREND', 'TRIAL',
  'TRIED', 'TRIES', 'TRUCK', 'TRULY', 'TRUST', 'TRUTH', 'TWICE', 'UNDER', 'UNDUE', 'UNION',
  'UNITY', 'UNTIL', 'UPPER', 'UPSET', 'URBAN', 'USAGE', 'USUAL', 'VALID', 'VALUE', 'VIDEO',
  'VISIT', 'VITAL', 'VOICE', 'WASTE', 'WATCH', 'WATER', 'WHEEL', 'WHERE', 'WHICH', 'WHILE',
  'WHITE', 'WHOLE', 'WHOSE', 'WOMAN', 'WOMEN', 'WORLD', 'WORRY', 'WORSE', 'WORST', 'WORTH',
  'WOULD', 'WOUND', 'WRITE', 'WRONG', 'WROTE', 'YIELD', 'YOUNG', 'YOUTH'
];

const VALID_WORDS = new Set([...HACKATHON_WORDS, ...COMMON_ENGLISH_WORDS]);

async function getCurrentRound() {
  let round = await roundsCollection.findOne({ _id: 'current' });
  if (!round) {
    round = { _id: 'current', roundId: 1, status: 'waiting', locked: false, startedAt: null, roundEndsAt: null };
    await roundsCollection.insertOne(round);
  }
  return round;
}

async function getLeaderboard(roundId, mode = 'round') {
  if (mode === 'final') {
    const agg = await scoresCollection
      .aggregate([
        {
          $group: {
            _id: '$teamName',
            totalScore: { $sum: '$score' },
            attempts: { $sum: '$attempts' },
            solvedCount: { $sum: { $cond: ['$solved', 1, 0] } },
          },
        },
        { $sort: { totalScore: -1, solvedCount: -1, attempts: 1 } },
        { $limit: 100 },
      ])
      .toArray();

    return agg.map((t) => ({
      id: t._id,
      name: t._id,
      team: '',
      solved: t.solvedCount > 0,
      attempts: t.attempts,
      score: t.totalScore,
      timeSec: null,
    }));
  }

  const list = await scoresCollection
    .find(
      { roundId },
      { projection: { _id: 0, playerId: 1, teamName: 1, solved: 1, attempts: 1, score: 1, startedAt: 1, finishedAt: 1 } }
    )
    .toArray();

  list.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.solved !== b.solved) return a.solved ? -1 : 1;
    if (a.attempts !== b.attempts) return a.attempts - b.attempts;
    const aMs = a.finishedAt && a.startedAt ? a.finishedAt - a.startedAt : 999999999;
    const bMs = b.finishedAt && b.startedAt ? b.finishedAt - b.startedAt : 999999999;
    return aMs - bMs;
  });

  return list.slice(0, 100).map((p) => ({
    id: p.playerId,
    name: p.teamName,
    team: '',
    solved: p.solved,
    attempts: p.attempts,
    score: p.score,
    timeSec: p.finishedAt && p.startedAt ? ((p.finishedAt - p.startedAt) / 1000).toFixed(2) : null,
  }));
}

function computeScore(solved, attempts, timeMs, lastEvaluation = []) {
  if (!solved) {
    // Partial points for unsolved: 20 per green, 10 per yellow (max 90)
    let partial = 0;
    for (const ev of lastEvaluation) {
      if (ev === 'correct') partial += 20;
      else if (ev === 'present') partial += 10;
    }
    return partial;
  }
  const base = (8 - attempts) * 100; // Row 1: 700, Row 2: 600 ... Row 6: 200
  const seconds = Math.floor(timeMs / 1000);
  const timeBonus = Math.max(0, 300 - seconds); // Up to 300 bonus -> Max 1000
  return base + timeBonus;
}

function evaluateGuess(guess, target) {
  const result = Array(5).fill('absent');
  const targetArr = target.split('');
  const guessArr = guess.split('');

  // First pass: exact matches
  for (let i = 0; i < 5; i++) {
    if (guessArr[i] === targetArr[i]) {
      result[i] = 'correct';
      targetArr[i] = null;
      guessArr[i] = null;
    }
  }

  // Second pass: present in wrong position
  for (let i = 0; i < 5; i++) {
    if (guessArr[i] !== null) {
      const idx = targetArr.indexOf(guessArr[i]);
      if (idx !== -1) {
        result[i] = 'present';
        targetArr[idx] = null;
      }
    }
  }

  return result;
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-admin-key',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  res.end(body);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e5) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
  });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
};

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, x-admin-key',
    });
    return res.end();
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;
  const clientIp = getClientIp(req);

  try {
    // --- RATE LIMITING (Auditorium-safe per-IP caps + per-playerId bot limits below) ---
    if (pathname === '/api/join' && !checkRateLimit(`join:${clientIp}`, 600, 60000)) {
      console.warn(`[SECURITY] 429 rate limit on /api/join from ${clientIp}`);
      return sendJson(res, 429, { error: 'Too many join requests. Please wait a minute.' });
    }
    if ((pathname === '/api/guess' || pathname === '/api/hint') && !checkRateLimit(`play:${clientIp}`, 3000, 60000)) {
      console.warn(`[SECURITY] 429 rate limit on ${pathname} from ${clientIp}`);
      return sendJson(res, 429, { error: 'Too many requests. Slow down!' });
    }
    if (pathname.startsWith('/api/admin') && !checkRateLimit(`admin:${clientIp}`, 120, 60000)) {
      console.warn(`[SECURITY] 429 rate limit on ${pathname} from ${clientIp}`);
      return sendJson(res, 429, { error: 'Too many admin requests.' });
    }
    if (pathname === '/api/leaderboard' && !checkRateLimit(`lb:${clientIp}`, 10000, 60000)) {
      return sendJson(res, 429, { error: 'Too many leaderboard requests.' });
    }
    // --- API ROUTES ---
    if (pathname === '/api/health' && req.method === 'GET') {
      const round = await getCurrentRound();
      const playersCount = await scoresCollection.countDocuments();
      return sendJson(res, 200, {
        ok: true,
        roundId: round.roundId,
        status: round.status,
        playersCount,
      });
    }

    if (pathname === '/api/join' && req.method === 'POST') {
      const { name, playerId, turnstileToken } = await parseBody(req);
      const cleanName = String(name || '').trim().slice(0, 24);
      if (!cleanName) {
        return sendJson(res, 400, { error: 'Name is required' });
      }
      if (!/^[A-Za-z ]+$/.test(cleanName)) {
        return sendJson(res, 400, { error: 'Only alphabets allowed in name' });
      }
      if (!playerId && TURNSTILE_SECRET_KEY) {
        const ok = await verifyTurnstile(turnstileToken, clientIp);
        if (!ok) {
          console.warn(`[SECURITY] Failed Turnstile verification from ${clientIp}`);
          return sendJson(res, 403, { error: 'CAPTCHA verification failed. Please try again.' });
        }
      }

      const round = await getCurrentRound();

      if (playerId) {
        const existing = await scoresCollection.findOne({ playerId });
        if (existing) {
          return sendJson(res, 200, {
            playerId: existing.playerId,
            roundId: round.roundId,
            status: round.status,
            player: {
              name: existing.teamName,
              team: '',
              guesses: existing.guesses || [],
              evaluations: existing.evaluations || [],
              solved: existing.solved,
              attempts: existing.attempts,
              score: existing.score,
            },
          });
        }
      }

      if (round.locked) {
        return sendJson(res, 403, { error: 'Lobby is locked by Admin!' });
      }

      const newId = crypto.randomUUID();
      const randomWord = HACKATHON_WORDS[Math.floor(Math.random() * HACKATHON_WORDS.length)];
      const now = Date.now();

      await scoresCollection.insertOne({
        roundId: round.roundId,
        playerId: newId,
        teamName: cleanName,
        assignedWord: randomWord,
        score: 0,
        guesses: [],
        evaluations: [],
        attempts: 0,
        solved: false,
        startedAt: now,
      });

      return sendJson(res, 200, {
        playerId: newId,
        roundId: round.roundId,
        status: round.status,
        player: {
          name: cleanName,
          team: '',
          guesses: [],
          evaluations: [],
          solved: false,
          attempts: 0,
          score: 0,
        },
      });
    }

    if (pathname === '/api/guess' && req.method === 'POST') {
      const round = await getCurrentRound();
      if (round.status === 'active' && round.roundEndsAt && Date.now() >= round.roundEndsAt) {
        await roundsCollection.updateOne({ _id: 'current' }, { $set: { status: 'ended' } });
        round.status = 'ended';
      }
      if (round.status !== 'active') {
        return sendJson(res, 400, { error: 'Time is up! Round has ended.' });
      }

      const { playerId, guess } = await parseBody(req);
      if (playerId && !checkRateLimit(`guess:player:${playerId}`, 25, 60000)) {
        return sendJson(res, 429, { error: 'Too many guesses too quickly. Slow down!' });
      }
      const player = await scoresCollection.findOne({ playerId });
      if (!player) {
        return sendJson(res, 404, { error: 'Team not found. Please rejoin.' });
      }

      if (player.solved || player.attempts >= 6) {
        return sendJson(res, 400, { error: 'Game already finished for this round' });
      }

      const cleanGuess = String(guess || '').trim().toUpperCase();
      if (!/^[A-Z]{5}$/.test(cleanGuess)) {
        return sendJson(res, 400, { error: 'Guess must be 5 letters (A-Z)' });
      }
      if (!VALID_WORDS.has(cleanGuess)) {
        return sendJson(res, 400, { error: 'Not in word list' });
      }

      const evaluation = evaluateGuess(cleanGuess, player.assignedWord);
      const nextAttempts = player.attempts + 1;
      const isWin = cleanGuess === player.assignedWord;
      const now = Date.now();
      const nextScore = isWin
        ? Math.max(0, computeScore(true, nextAttempts, now - player.startedAt) - (player.hintUsed ? 50 : 0))
        : Math.max(0, computeScore(false, nextAttempts, 0, evaluation) - (player.hintUsed ? 50 : 0));

      const upd = await scoresCollection.updateOne(
        { playerId, solved: false, attempts: player.attempts },
        {
          $push: { guesses: cleanGuess, evaluations: evaluation },
          $set: {
            attempts: nextAttempts,
            solved: isWin,
            score: nextScore,
            ...(isWin || nextAttempts >= 6 ? { finishedAt: now } : {}),
          },
        }
      );
      if (upd.matchedCount === 0) {
        return sendJson(res, 409, { error: 'Duplicate or concurrent guess rejected' });
      }

      const revealWord = isWin || nextAttempts >= 6 ? player.assignedWord : null;

      return sendJson(res, 200, {
        evaluation,
        solved: isWin,
        attempts: nextAttempts,
        score: nextScore,
        timeSec: isWin ? ((now - player.startedAt) / 1000).toFixed(2) : null,
        gameOver: isWin || nextAttempts >= 6,
        secretWord: revealWord,
      });
    }

    if (pathname === '/api/hint' && req.method === 'POST') {
      const round = await getCurrentRound();
      if (round.status !== 'active') {
        return sendJson(res, 400, { error: 'Round is not active right now' });
      }
      const { playerId } = await parseBody(req);
      if (playerId && !checkRateLimit(`hint:player:${playerId}`, 10, 60000)) {
        return sendJson(res, 429, { error: 'Too many hint requests. Slow down!' });
      }
      const player = await scoresCollection.findOne({ playerId });
      if (!player) {
        return sendJson(res, 404, { error: 'Team not found' });
      }
      if (player.hintUsed && player.hint) {
        return sendJson(res, 200, { hint: player.hint, alreadyUsed: true });
      }
      const letters = player.assignedWord.split('');
      const vowels = letters.filter((c) => 'AEIOU'.includes(c));
      const consonants = letters.filter((c) => !'AEIOU'.includes(c));
      const v = vowels.length ? vowels[Math.floor(Math.random() * vowels.length)] : null;
      const c = consonants.length ? consonants[Math.floor(Math.random() * consonants.length)] : null;
      const hint = { vowel: v, consonant: c };

      await scoresCollection.updateOne({ playerId }, { $set: { hintUsed: true, hint } });
      return sendJson(res, 200, { hint, alreadyUsed: false });
    }

    if (pathname === '/api/reveal' && req.method === 'GET') {
      const round = await getCurrentRound();
      if (round.status === 'active' && round.roundEndsAt && Date.now() >= round.roundEndsAt) {
        await roundsCollection.updateOne({ _id: 'current' }, { $set: { status: 'ended' } });
        round.status = 'ended';
      }
      if (round.status !== 'ended') {
        return sendJson(res, 403, { error: 'Round is still active' });
      }
      const pid = url.searchParams.get('playerId');
      const player = await scoresCollection.findOne({ playerId: pid });
      if (!player) return sendJson(res, 404, { error: 'Player not found' });
      return sendJson(res, 200, { secretWord: player.assignedWord, score: player.score || 0 });
    }

    if (pathname === '/api/leaderboard' && req.method === 'GET') {
      const mode = url.searchParams.get('mode') === 'final' ? 'final' : 'round';
      const now = Date.now();
      const cached = lbCache.get(mode);
      if (cached && now < cached.expiresAt) {
        return sendJson(res, 200, cached.data);
      }
      const round = await getCurrentRound();
      if (round.status === 'active' && round.roundEndsAt && now >= round.roundEndsAt) {
        await roundsCollection.updateOne({ _id: 'current' }, { $set: { status: 'ended' } });
        round.status = 'ended';
        invalidateLbCache();
      }
      const [totalPlayers, leaderboard] = await Promise.all([
        scoresCollection.countDocuments({ roundId: round.roundId }),
        getLeaderboard(round.roundId, mode),
      ]);
      const payload = {
        roundId: round.roundId,
        status: round.status,
        locked: Boolean(round.locked),
        roundEndsAt: round.roundEndsAt,
        mode,
        totalPlayers,
        leaderboard,
      };
      lbCache.set(mode, { data: payload, expiresAt: now + LB_CACHE_MS });
      return sendJson(res, 200, payload);
    }

    // --- ADMIN ROUTES ---
    if (pathname === '/api/admin/verify' && req.method === 'POST') {
      if (isAdminLocked(clientIp)) {
        return sendJson(res, 429, { error: 'Too many failed attempts. Try again in 15 minutes.' });
      }
      const adminKey = req.headers['x-admin-key'];
      if (adminKey !== ADMIN_KEY) {
        recordAdminFailure(clientIp);
        return sendJson(res, 403, { error: 'Invalid admin key' });
      }
      clearAdminFailures(clientIp);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/admin/rounds' && req.method === 'GET') {
      const adminKey = req.headers['x-admin-key'];
      if (adminKey !== ADMIN_KEY) {
        return sendJson(res, 403, { error: 'Invalid admin key' });
      }
      const rounds = await scoresCollection
        .aggregate([
          { $group: { _id: '$roundId', count: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ])
        .toArray();
      return sendJson(res, 200, { rounds: rounds.map((r) => ({ roundId: r._id, count: r.count })) });
    }

    if (pathname === '/api/admin/round' && req.method === 'POST') {
      const adminKey = req.headers['x-admin-key'];
      if (adminKey !== ADMIN_KEY) {
        return sendJson(res, 403, { error: 'Invalid admin key' });
      }

      const { action, durationMinutes, roundIds } = await parseBody(req);
      const round = await getCurrentRound();

      if (action === 'new_round') {
        if (roundTimer) clearTimeout(roundTimer);
        const nextRoundId = round.roundId + 1;
        await roundsCollection.updateOne(
          { _id: 'current' },
          { $set: { roundId: nextRoundId, status: 'waiting', startedAt: null, roundEndsAt: null } }
        );
        return sendJson(res, 200, { ok: true, roundId: nextRoundId, status: 'waiting' });
      }

      if (action === 'start_game') {
        if (roundTimer) clearTimeout(roundTimer);
        const mins = Number(durationMinutes);
        const hasDuration = Number.isFinite(mins) && mins > 0;
        const now = Date.now();
        const roundEndsAt = hasDuration ? now + mins * 60 * 1000 : null;
        const targetRoundId = round.roundId;

        await scoresCollection.updateMany({}, { $set: { startedAt: now } });
        await roundsCollection.updateOne(
          { _id: 'current' },
          { $set: { status: 'active', startedAt: now, roundEndsAt } }
        );

        if (hasDuration) {
          roundTimer = setTimeout(async () => {
            const r = await getCurrentRound();
            if (r && r.roundId === targetRoundId && r.status === 'active') {
              await roundsCollection.updateOne({ _id: 'current' }, { $set: { status: 'ended' } });
            }
          }, mins * 60 * 1000);
        } else {
          roundTimer = null;
        }

        return sendJson(res, 200, {
          ok: true,
          roundId: targetRoundId,
          status: 'active',
          durationMinutes: hasDuration ? mins : null,
        });
      }

      if (action === 'end_round') {
        if (roundTimer) {
          clearTimeout(roundTimer);
          roundTimer = null;
        }
        await roundsCollection.updateOne(
          { _id: 'current' },
          { $set: { status: 'ended', roundEndsAt: null } }
        );
        return sendJson(res, 200, { ok: true, status: 'ended' });
      }

      if (action === 'lock_lobby' || action === 'unlock_lobby' || action === 'toggle_lock') {
        const nextLocked = action === 'lock_lobby' ? true : action === 'unlock_lobby' ? false : !Boolean(round.locked);
        await roundsCollection.updateOne({ _id: 'current' }, { $set: { locked: nextLocked } });
        return sendJson(res, 200, { ok: true, locked: nextLocked, status: round.status });
      }

      if (action === 'delete_rounds') {
        const raw = Array.isArray(roundIds) ? roundIds : [];
        if (!raw.length) return sendJson(res, 400, { error: 'No rounds selected' });
        const hasNull = raw.some((v) => v === null || v === 'null' || Number.isNaN(Number(v)));
        const numIds = raw.map(Number).filter(Number.isFinite);
        const query = hasNull && numIds.length
          ? { $or: [{ roundId: { $in: numIds } }, { roundId: null }, { roundId: { $exists: false } }] }
          : hasNull
            ? { $or: [{ roundId: null }, { roundId: { $exists: false } }] }
            : { roundId: { $in: numIds } };
        const result = await scoresCollection.deleteMany(query);
        const remaining = await scoresCollection.countDocuments();
        if (remaining === 0) {
          await roundsCollection.updateOne(
            { _id: 'current' },
            { $set: { roundId: 0, status: 'waiting', locked: false, startedAt: null, roundEndsAt: null } }
          );
        }
        return sendJson(res, 200, { ok: true, deletedCount: result.deletedCount, status: round.status });
      }

      return sendJson(res, 400, { error: 'Unknown action' });
    }

    // --- STATIC FILES ---
    let filePath = pathname === '/' ? '/index.html' : pathname;
    if (pathname === '/admin') filePath = '/admin.html';

    const fullPath = path.join(__dirname, 'public', filePath);
    if (!fullPath.startsWith(path.join(__dirname, 'public'))) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return fs.createReadStream(fullPath).pipe(res);
    }

    res.writeHead(404);
    res.end('Not Found');
  } catch (err) {
    console.error('[ERROR]', err.message);
    sendJson(res, 500, { error: IS_PROD ? 'Internal Server Error' : (err.message || 'Internal Server Error') });
  }
});

initDb()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`🚀 Hackathon Wordle Server running at http://localhost:${PORT}`);
      console.log(`🔐 Admin panel: http://localhost:${PORT}/admin`);
    });
  })
  .catch((err) => {
    console.error('❌ MongoDB connection failed:', err.message);
    process.exit(1);
  });
