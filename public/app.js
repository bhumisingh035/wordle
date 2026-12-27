const ROWS = 6;
const COLS = 5;
const KB_ROWS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['ENTER', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACK'],
];

let playerId = null;
let currentRoundId = null;
let currentRow = 0;
let currentCol = 0;
let gameOver = false;
let grid = Array.from({ length: ROWS }, () => Array(COLS).fill(''));
let keyStates = {};

const boardEl = document.getElementById('board');
let roundStatus = 'waiting';
let revealShown = false;
const waitingBanner = document.getElementById('waiting-banner');
const keyboardEl = document.getElementById('keyboard');
const joinScreen = document.getElementById('join-screen');
const joinForm = document.getElementById('join-form');
const toastEl = document.getElementById('toast');
const lbBody = document.getElementById('lb-body');
const roundNumEl = document.getElementById('round-num');
const playersCountEl = document.getElementById('players-count');

function showToast(msg, duration = 2200) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.add('hidden'), duration);
}

function buildBoard() {
  boardEl.innerHTML = '';
  for (let r = 0; r < ROWS; r++) {
    const rowEl = document.createElement('div');
    rowEl.className = 'row';
    for (let c = 0; c < COLS; c++) {
      const tile = document.createElement('div');
      tile.className = 'tile';
      tile.id = `tile-${r}-${c}`;
      rowEl.appendChild(tile);
    }
    boardEl.appendChild(rowEl);
  }
}

function buildKeyboard() {
  keyboardEl.innerHTML = '';
  KB_ROWS.forEach((row) => {
    const rowEl = document.createElement('div');
    rowEl.className = 'kb-row';
    row.forEach((key) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key' + (key.length > 1 ? ' wide' : '');
      btn.textContent = key === 'BACK' ? '⌫' : key;
      btn.dataset.key = key;
      btn.addEventListener('click', () => handleInput(key));
      rowEl.appendChild(btn);
    });
    keyboardEl.appendChild(rowEl);
  });
}

function updateKeyColor(letter, state) {
  const priority = { correct: 3, present: 2, absent: 1 };
  const prev = keyStates[letter];
  if (!prev || priority[state] > priority[prev]) {
    keyStates[letter] = state;
    const btn = keyboardEl.querySelector(`[data-key="${letter}"]`);
    if (btn) {
      btn.classList.remove('correct', 'present', 'absent');
      btn.classList.add(state);
    }
  }
}

function applyRowEvaluation(rowIdx, guess, evaluation, animate = false) {
  for (let c = 0; c < COLS; c++) {
    const tile = document.getElementById(`tile-${rowIdx}-${c}`);
    tile.textContent = guess[c];
    tile.classList.remove('filled');
    if (animate) {
      setTimeout(() => {
        tile.classList.add('flip', evaluation[c]);
        updateKeyColor(guess[c], evaluation[c]);
      }, c * 90);
    } else {
      tile.classList.add(evaluation[c]);
      updateKeyColor(guess[c], evaluation[c]);
    }
  }
}

async function handleInput(key) {
  if (gameOver || !joinScreen.classList.contains('hidden')) return;
  if (roundStatus !== 'active') {
    if (waitingBanner && !waitingBanner.classList.contains('hidden')) {
      waitingBanner.animate(
        [
          { transform: 'scale(1)' },
          { transform: 'scale(1.05)' },
          { transform: 'scale(1)' },
        ],
        { duration: 220, easing: 'ease-out' }
      );
    } else {
      showToast('⏳ Waiting for Admin to start the game!');
    }
    return;
  }

  if (key === 'BACK' || key === 'BACKSPACE') {
    if (currentCol > 0) {
      currentCol--;
      grid[currentRow][currentCol] = '';
      const tile = document.getElementById(`tile-${currentRow}-${currentCol}`);
      tile.textContent = '';
      tile.classList.remove('filled');
    }
    return;
  }

  if (key === 'ENTER') {
    if (currentCol < COLS) {
      showToast('Enter all 5 letters!');
      return;
    }
    const guess = grid[currentRow].join('');
    try {
      const res = await fetch('/api/guess', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId, guess }),
      });
      const data = await res.json();
      if (!res.ok) {
        const rowEl = boardEl.children[currentRow];
        if (rowEl) {
          rowEl.classList.remove('shake');
          void rowEl.offsetWidth;
          rowEl.classList.add('shake');
        }
        showToast(data.error || 'Invalid guess');
        setTimeout(() => {
          for (let c = 0; c < COLS; c++) {
            grid[currentRow][c] = '';
            const tile = document.getElementById(`tile-${currentRow}-${c}`);
            if (tile) {
              tile.textContent = '';
              tile.classList.remove('filled');
            }
          }
          currentCol = 0;
        }, 350);
        return;
      }

      applyRowEvaluation(currentRow, guess, data.evaluation, true);
      currentRow++;
      currentCol = 0;

      if (data.solved) {
        gameOver = true;
        localStorage.setItem('hackle_solved', '1');
        setTimeout(() => {
          const winModal = document.getElementById('win-modal');
          if (winModal) {
            winModal.style.opacity = '1';
            winModal.classList.remove('hidden');
            startCatChromaKey();
            setTimeout(() => {
              winModal.style.opacity = '0';
              setTimeout(() => {
                winModal.classList.add('hidden');
                const v = document.getElementById('win-cat-video');
                if (v) v.pause();
                setTimeout(() => {
                  showResultScreen({
                    title: '🎉 Congratulations!',
                    score: data.score,
                    timeSec: data.timeSec,
                  });
                }, 1000);
              }, 300);
            }, 7003);
          }
        }, 910);
        fetchLeaderboard();
      } else if (data.gameOver) {
        gameOver = true;
        setTimeout(() => {
          showResultScreen({
            title: 'Game Over!',
            word: data.secretWord,
            score: data.score,
          });
        }, 910);
        fetchLeaderboard();
      }
    } catch {
      showToast('Network error — retrying...');
    }
    return;
  }

  if (/^[A-Z]$/.test(key) && currentCol < COLS) {
    grid[currentRow][currentCol] = key;
    const tile = document.getElementById(`tile-${currentRow}-${currentCol}`);
    tile.textContent = key;
    tile.classList.add('filled');
    currentCol++;
  }
}

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toUpperCase();
  if (key === 'ENTER' || key === 'BACKSPACE' || /^[A-Z]$/.test(key)) {
    handleInput(key);
  }
});

async function joinGame(name, team, existingId = null) {
  try {
    let turnstileToken;
    try {
      turnstileToken = window.turnstile ? window.turnstile.getResponse() : undefined;
    } catch {
      turnstileToken = undefined;
    }
    const res = await fetch('/api/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        team,
        playerId: existingId,
        turnstileToken,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Could not join');
      return;
    }

    playerId = data.playerId;
    currentRoundId = data.roundId;
    localStorage.setItem('hackle_player_id', playerId);
    localStorage.setItem('hackle_name', data.player.name);
    localStorage.setItem('hackle_team', data.player.team);
    localStorage.setItem('hackle_round_id', String(data.roundId));

    joinScreen.classList.add('hidden');
    const matrixEl = document.getElementById('matrix-bg');
    if (matrixEl) matrixEl.classList.add('hidden');
    if (roundNumEl) roundNumEl.textContent = `#${data.roundId}`;

    // Restore previous guesses if reconnecting
    data.player.guesses.forEach((g, idx) => {
      applyRowEvaluation(idx, g, data.player.evaluations[idx]);
    });
    currentRow = data.player.attempts;
    gameOver = data.player.solved || data.player.attempts >= ROWS;
    if (data.player.solved) {
      localStorage.setItem('hackle_solved', '1');
      if (!localStorage.getItem('hackle_result')) {
        showResultScreen({
          title: '🎉 Congratulations!',
          score: data.player.score,
        });
      }
    } else if (data.status === 'ended' || data.player.attempts >= ROWS) {
      gameOver = true;
      revealShown = true;
      fetch('/api/reveal?playerId=' + encodeURIComponent(playerId))
        .then((r) => r.json())
        .then((d) => {
          if (d.secretWord) {
            showResultScreen({
              title: data.status === 'ended' ? "🔔 Time's Up!" : 'Game Over!',
              word: d.secretWord,
              score: d.score ?? data.player.score ?? 0,
            });
          }
        })
        .catch(() => {});
    }

    fetchLeaderboard();
  } catch (err) {
    showToast('Server se connect nahi ho raha! Check karein server chal raha hai.');
  }
}

let pendingTeamName = '';
const rulesStep = document.getElementById('rules-step');
const acceptRulesBtn = document.getElementById('accept-rules-btn');

const playerTeamInput = document.getElementById('player-team');
if (playerTeamInput) {
  playerTeamInput.addEventListener('input', () => {
    playerTeamInput.value = playerTeamInput.value.replace(/[^A-Za-z ]/g, '');
  });
}

joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const team = document.getElementById('player-team').value.trim();
  if (!team) return;
  pendingTeamName = team;
  joinForm.classList.add('hidden');
  rulesStep.classList.remove('hidden');
});

const backToTeamBtn = document.getElementById('back-to-team-btn');
if (backToTeamBtn) {
  backToTeamBtn.addEventListener('click', () => {
    rulesStep.classList.add('hidden');
    joinForm.classList.remove('hidden');
  });
}

acceptRulesBtn.addEventListener('click', () => {
  if (pendingTeamName) joinGame(pendingTeamName, '');
});

async function fetchLeaderboard() {
  try {
    const res = await fetch('/api/leaderboard');
    const data = await res.json();

    // Detect if admin started a new round
    if (currentRoundId === null) {
      currentRoundId = data.roundId;
    } else if (data.roundId !== currentRoundId) {
      localStorage.removeItem('hackle_player_id');
      localStorage.removeItem('hackle_name');
      localStorage.removeItem('hackle_team');
      localStorage.removeItem('hackle_round_id');
      localStorage.removeItem('hackle_solved');
      localStorage.removeItem('hackle_result');
      location.reload();
      return;
    }

    if (roundNumEl) roundNumEl.textContent = `#${data.roundId}`;
    if (playersCountEl) playersCountEl.textContent = data.totalPlayers;
    roundStatus = data.status;
    roundEndsAt = data.roundEndsAt || null;
    if (roundEndsAt) localStorage.setItem('hackle_round_ends_at', String(roundEndsAt));
    else localStorage.removeItem('hackle_round_ends_at');
    if (roundStatus === 'waiting' && joinScreen.classList.contains('hidden')) {
      waitingBanner.textContent = '⏳ Waiting for Admin to start the game...';
      waitingBanner.classList.remove('hidden');
    } else if (roundStatus === 'active') {
      waitingBanner.classList.add('hidden');
    }
    if (roundStatus === 'ended' && playerId && !revealShown && !gameOver) {
      revealShown = true;
      gameOver = true;
      fetch('/api/reveal?playerId=' + encodeURIComponent(playerId))
        .then((r) => r.json())
        .then((d) => {
          if (d.secretWord) {
            showResultScreen({
              title: "🔔 Time's Up!",
              word: d.secretWord,
              score: d.score ?? 0,
            });
          }
        })
        .catch(() => { });
    }

    if (!data.leaderboard.length) {
      lbBody.innerHTML = '<tr><td colspan="4" class="empty">Waiting for solves...</td></tr>';
      return;
    }

    lbBody.innerHTML = data.leaderboard
      .map((p, idx) => {
        const isMe = p.id === playerId ? 'me' : '';
        const tries = p.solved ? `${p.attempts}/6` : `${p.attempts}/6`;
        const score = p.solved ? p.score : '—';
        return `
          <tr class="${isMe}">
            <td><strong>${idx + 1}</strong></td>
            <td>
              ${escapeHtml(p.name)}
              <span class="team-sub">${escapeHtml(p.team)}</span>
            </td>
            <td>${tries}</td>
            <td><strong>${score}</strong></td>
          </tr>
        `;
      })
      .join('');
  } catch {
    // Silent retry on next poll
  }
}

function startCatChromaKey() {
  const video = document.getElementById('win-cat-video');
  const canvas = document.getElementById('win-cat-canvas');
  if (!video || !canvas) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  video.currentTime = 0;
  video.play().catch(() => { });

  function renderFrame() {
    if (document.getElementById('win-modal').classList.contains('hidden')) return;
    if (video.readyState >= 2) {
      if (canvas.width !== video.videoWidth) {
        canvas.width = video.videoWidth || 320;
        canvas.height = video.videoHeight || 320;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = frame.data;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (g > 100 && g > r * 1.25 && g > b * 1.25) {
          d[i + 3] = 0;
        }
      }
      ctx.putImageData(frame, 0, 0);
    }
    requestAnimationFrame(renderFrame);
  }
  requestAnimationFrame(renderFrame);
}

function showResultScreen({ title, word = null, score = 0, timeSec = null }) {
  localStorage.setItem('hackle_result', JSON.stringify({ title, word, score, timeSec }));
  const screen = document.getElementById('result-screen');
  if (!screen) return;
  document.getElementById('res-title').textContent = title;
  document.getElementById('res-score').textContent = score;
  const wordBox = document.getElementById('res-word-box');
  if (word) {
    document.getElementById('res-word').textContent = word;
    wordBox.classList.remove('hidden');
  } else {
    wordBox.classList.add('hidden');
  }
  const timeBox = document.getElementById('res-time-box');
  if (timeSec !== null) {
    document.getElementById('res-time').textContent = `${timeSec}s`;
    timeBox.classList.remove('hidden');
  } else {
    timeBox.classList.add('hidden');
  }
  screen.classList.remove('hidden');
}

const savedResultOnLoad = localStorage.getItem('hackle_result');
if (savedResultOnLoad) {
  try { showResultScreen(JSON.parse(savedResultOnLoad)); } catch {}
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[m]);
}

// Init
buildBoard();
buildKeyboard();

// Auto-rejoin ONLY if the same round is currently active; otherwise ask for team name again
(async () => {
  const savedPlayerId = localStorage.getItem('hackle_player_id');
  const savedName = localStorage.getItem('hackle_name');
  const savedTeam = localStorage.getItem('hackle_team');
  const savedRoundId = localStorage.getItem('hackle_round_id');

  if (!savedPlayerId || !savedName) return;

  try {
    const res = await fetch('/api/leaderboard');
    const data = await res.json();
    const sameRound = savedRoundId !== null && String(data.roundId) === String(savedRoundId);
    if ((data.status === 'active' || data.status === 'waiting') && sameRound) {
      playerId = savedPlayerId;
      joinScreen.classList.add('hidden');
      const matrixEl = document.getElementById('matrix-bg');
      if (matrixEl) matrixEl.classList.add('hidden');
      await joinGame(savedName, savedTeam || '', savedPlayerId);
      return;
    }
  } catch {
    // If check fails, fall through and ask for team name
  }

  localStorage.removeItem('hackle_player_id');
  localStorage.removeItem('hackle_name');
  localStorage.removeItem('hackle_team');
  localStorage.removeItem('hackle_round_id');
})();

const hintBtn = document.getElementById('hint-btn');
const hintPopover = document.getElementById('hint-popover');
const revealVowelBtn = document.getElementById('reveal-vowel-btn');
const revealConsBtn = document.getElementById('reveal-cons-btn');
let cachedHint = null;

async function ensureHintLoaded() {
  if (cachedHint) return cachedHint;
  const res = await fetch('/api/hint', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId }),
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(data.error || 'Could not get hint');
    return null;
  }
  cachedHint = data.hint;
  return cachedHint;
}

if (hintBtn && hintPopover) {
  hintBtn.addEventListener('click', () => {
    if (gameOver || roundStatus !== 'active') {
      showToast('Game is not active!');
      return;
    }
    hintPopover.classList.toggle('hidden');
  });

  revealVowelBtn.addEventListener('click', async () => {
    const h = await ensureHintLoaded();
    if (!h) return;
    revealVowelBtn.textContent = h.vowel ? `Vowel: ${h.vowel}` : 'No Vowel';
    revealVowelBtn.disabled = true;
  });

  revealConsBtn.addEventListener('click', async () => {
    const h = await ensureHintLoaded();
    if (!h) return;
    revealConsBtn.textContent = h.consonant ? `Consonant: ${h.consonant}` : 'No Consonant';
    revealConsBtn.disabled = true;
  });
}

// Falling snow + dynamic snow pile + randomized rolling snowman + falling Santa hat
// Stays safely below the keyboard on mobile & desktop screens
(() => {
  const canvas = document.getElementById('snow-bg');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const keyboardEl = document.getElementById('keyboard');
  let w = 0, h = 0;

  const flakes = Array.from({ length: 65 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 1.2 + Math.random() * 2.4,
    s: 0.0009 + Math.random() * 0.0018,
    d: (Math.random() - 0.5) * 0.0006,
    wobble: Math.random() * Math.PI * 2,
  }));

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const nw = Math.round(rect.width || window.innerWidth);
    const nh = Math.round(rect.height || window.visualViewport?.height || window.innerHeight);
    if (nw > 0 && nh > 0 && (nw !== w || nh !== h)) {
      w = canvas.width = nw;
      h = canvas.height = nh;
    }
  }
  resize();
  window.addEventListener('resize', resize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', resize);
  }

  // Safe rounded-rect helper for older iOS Safari (< 16) that lacks ctx.roundRect
  function roundRectPath(x, y, rw, rh, r) {
    const rr = Math.min(r, rw / 2, rh / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + rw - rr, y);
    ctx.quadraticCurveTo(x + rw, y, x + rw, y + rr);
    ctx.lineTo(x + rw, y + rh - rr);
    ctx.quadraticCurveTo(x + rw, y + rh, x + rw - rr, y + rh);
    ctx.lineTo(x + rr, y + rh);
    ctx.quadraticCurveTo(x, y + rh, x, y + rh - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  const cycleMs = 17000;
  let start = Date.now();
  let lastRawCycle = 0;
  let dir = Math.random() < 0.5 ? 1 : -1; // 1 = left -> right, -1 = right -> left
  let targetXFrac = pickTargetX(dir);
  const burst = [];
  let brokeThisCycle = false;

  function pickTargetX(direction) {
    // On desktop/laptop with side margins, pick strictly inside the open left or right margin
    if (keyboardEl && !keyboardEl.classList.contains('hidden')) {
      const rect = keyboardEl.getBoundingClientRect();
      const leftSpace = rect.left;
      const rightSpace = w - rect.right;
      if (rect.width > 0 && leftSpace >= 120 && rightSpace >= 120) {
        if (direction === 1) {
          const minX = 56;
          const maxX = Math.max(minX + 10, leftSpace - 54);
          return (minX + Math.random() * (maxX - minX)) / Math.max(1, w);
        }
        const minX = rect.right + 54;
        const maxX = Math.max(minX + 10, w - 56);
        return (minX + Math.random() * (maxX - minX)) / Math.max(1, w);
      }
    }
    // Phone / narrow screens: roll across the free strip below the keyboard
    if (direction === 1) {
      return 0.45 + Math.random() * 0.4; // 0.45 .. 0.85
    }
    return 0.15 + Math.random() * 0.4; // 0.15 .. 0.55
  }

  function startNewCycle() {
    brokeThisCycle = false;
    dir = Math.random() < 0.5 ? 1 : -1;
    targetXFrac = pickTargetX(dir);
  }

  // Returns layout mode:
  // - sideMode (laptop/desktop): snowman sits in the open left/right margin beside the keyboard
  // - bottomMode (phone/narrow): snowman & snow stay clipped below the keyboard bottom
  function getSafeBottomInfo() {
    let kbBottom = 0;
    let kbLeft = 0;
    let kbRight = w;
    let kbVisible = false;
    if (keyboardEl && !keyboardEl.classList.contains('hidden')) {
      const rect = keyboardEl.getBoundingClientRect();
      if (rect.height > 0 && rect.width > 0) {
        kbBottom = rect.bottom;
        kbLeft = rect.left;
        kbRight = rect.right;
        kbVisible = true;
      }
    }

    const leftSpace = kbVisible ? kbLeft : w * 0.3;
    const rightSpace = kbVisible ? w - kbRight : w * 0.3;
    const sideMode = kbVisible && leftSpace >= 120 && rightSpace >= 120;

    if (sideMode) {
      const sideSpace = Math.min(leftSpace, rightSpace);
      const scale = Math.min(1.05, Math.max(0.75, sideSpace / 155));
      return {
        sideMode: true,
        kbBottom: 0, // no bottom clipping needed on laptop; canvas is z-index: 1 behind .arena (z-index: 2)
        kbLeft,
        kbRight,
        freeSpace: h,
        maxSnowDepth: 34,
        scale,
        hideSnowman: false,
      };
    }

    const freeSpace = kbVisible ? Math.max(0, h - kbBottom) : h * 0.35;
    const maxSnowDepth = kbVisible ? Math.max(6, Math.min(30, freeSpace * 0.24)) : 34;
    const isPhone = w <= 640;
    const baseMaxScale = isPhone ? 0.72 : 1.0;
    // Allow snowman to render nicely even on shorter iOS Safari viewports
    const heightScale = kbVisible ? Math.max(0, (freeSpace - maxSnowDepth - 2) / 96) : 1.0;
    const scale = Math.min(baseMaxScale, Math.max(0.32, heightScale));
    const hideSnowman = kbVisible && freeSpace < 30;
    return { sideMode: false, kbBottom, kbLeft, kbRight, freeSpace, maxSnowDepth, scale, hideSnowman };
  }

  // Dynamic snow height at x for current time (sometimes shallow, sometimes deep, capped below keyboard)
  function getSnowY(x, nowSec, maxSnowDepth, carveX = null, carveRadius = 0) {
    const rawBase = 20 + Math.sin(nowSec * 0.23) * 7 + Math.sin(nowSec * 0.11 + 1.4) * 5;
    const drift =
      Math.sin(x * 0.007 + nowSec * 0.12) * 8 +
      Math.cos(x * 0.017 - nowSec * 0.08) * 4.5 +
      Math.sin(x * 0.031 + nowSec * 0.05) * 2.5;
    const rawDepth = Math.max(6, rawBase + drift);
    const depthRatio = Math.min(1, maxSnowDepth / 34);
    let depth = Math.max(4, Math.min(maxSnowDepth, rawDepth * depthRatio));

    // Subtle carved track behind the rolling snowball (works for both directions)
    if (carveX !== null) {
      const behind = dir === 1 ? x <= carveX : x >= carveX;
      if (behind) {
        const dist = Math.abs(carveX - x);
        const trailFade = Math.max(0, 1 - dist / Math.max(100, w * 0.45));
        depth = Math.max(3, depth - carveRadius * 0.28 * trailFade);
      }
    }
    return h - depth;
  }

  function easeOutCubic(p) {
    return 1 - Math.pow(1 - p, 3);
  }

  function easeOutBounce(p) {
    const n1 = 7.5625;
    const d1 = 2.75;
    if (p < 1 / d1) return n1 * p * p;
    if (p < 2 / d1) return n1 * (p -= 1.5 / d1) * p + 0.75;
    if (p < 2.5 / d1) return n1 * (p -= 2.25 / d1) * p + 0.9375;
    return n1 * (p -= 2.625 / d1) * p + 0.984375;
  }

  function drawRollingBall(cx, cy, r, angle, alpha = 1) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    const grad = ctx.createRadialGradient(-r * 0.28, -r * 0.28, r * 0.1, 0, 0, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.75, '#f1f5f9');
    grad.addColorStop(1, '#cbd5e1');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Subtle snow dots so rolling direction is clearly visible
    ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5, Math.max(1, r * 0.1), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawSantaHat(x, y, scale, tilt, flipDir = 1, alpha = 1) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.scale(scale * flipDir, scale);

    // Red curved cone
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.moveTo(-13, 0);
    ctx.quadraticCurveTo(-8, -22, 10, -25);
    ctx.quadraticCurveTo(18, -26, 20, -14);
    ctx.quadraticCurveTo(12, -14, 13, 0);
    ctx.closePath();
    ctx.fill();

    // Darker red fold shadow
    ctx.fillStyle = '#991b1b';
    ctx.beginPath();
    ctx.moveTo(4, -2);
    ctx.quadraticCurveTo(8, -14, 18, -14);
    ctx.lineTo(13, 0);
    ctx.closePath();
    ctx.fill();

    // White fluffy brim
    ctx.fillStyle = '#ffffff';
    roundRectPath(-15, -4, 30, 8, 4);
    ctx.fill();

    // White pom-pom at the tip
    ctx.beginPath();
    ctx.arc(20, -13, 4.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function spawnSnowBurst(x, y, count, speedScale = 1, includeRed = false) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (1.1 + Math.random() * 2.8) * speedScale;
      burst.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.5,
        r: 1.6 + Math.random() * 2.8,
        life: 1,
        color: includeRed && i % 6 === 0 ? '#dc2626' : '#f8fafc',
      });
    }
  }

  document.addEventListener('click', (e) => {
    const safe = getSafeBottomInfo();
    if (safe.hideSnowman || safe.scale < 0.25) return;
    const nowSec = Date.now() / 1000;
    const sx = w * targetXFrac;
    const sy = getSnowY(sx, nowSec, safe.maxSnowDepth);
    const hitY = sy - 40 * safe.scale;
    const hitR = 54 * safe.scale;
    const clientYInCanvas = e.clientY - (window.innerHeight - h);
    if (Math.hypot(e.clientX - sx, clientYInCanvas - hitY) < Math.max(26, hitR)) {
      spawnSnowBurst(sx, hitY, 34, Math.max(0.7, safe.scale * 1.15), true);
      start = Date.now();
      startNewCycle();
    }
  });

  function drawSnowGround(nowSec, maxSnowDepth, carveX, carveRadius) {
    ctx.save();
    const grad = ctx.createLinearGradient(0, h - maxSnowDepth - 8, 0, h);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    grad.addColorStop(1, 'rgba(203, 213, 225, 0.92)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 16) {
      ctx.lineTo(x, getSnowY(x, nowSec, maxSnowDepth, carveX, carveRadius));
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawScene(t, nowSec, safe) {
    if (safe.hideSnowman || safe.scale < 0.22) {
      return { carveX: null, carveRadius: 0 };
    }

    const s = safe.scale;
    const margin = Math.max(36, 80 * s);
    let sx = Math.max(margin, Math.min(w - margin, w * targetXFrac));
    // Keep snowman strictly in the open left or right margin on laptop/desktop
    if (safe.sideMode) {
      if (dir === 1) {
        const maxLeft = Math.max(52, safe.kbLeft - 48 * s);
        sx = Math.max(48, Math.min(maxLeft, sx));
      } else {
        const minRight = Math.min(w - 52, safe.kbRight + 48 * s);
        sx = Math.max(minRight, Math.min(w - 48, sx));
      }
    }
    const groundAtS = getSnowY(sx, nowSec, safe.maxSnowDepth);

    const baseR = 22 * s;
    const midR = 16 * s;
    const headR = 11.5 * s;

    const baseY = groundAtS - baseR + 4 * s;
    const midY = baseY - baseR - midR + 6 * s;
    const headY = midY - midR - headR + 5 * s;

    const entryX = dir === 1 ? -24 * s : w + 24 * s;
    let carveX = null;
    let carveRadius = 0;

    if (t < 0.18) {
      const p = t / 0.18;
      const ep = easeOutCubic(p);
      const r = (6 + 16 * ep) * s;
      const x = entryX + (sx - entryX) * ep;
      const gy = getSnowY(x, nowSec, safe.maxSnowDepth);
      const angle = ((x - entryX) / Math.max(8, r)) * 0.9;
      carveX = x;
      carveRadius = r;
      if (Math.random() < 0.42) {
        burst.push({
          x: x - dir * r * 0.5,
          y: gy - 2,
          vx: -dir * (0.5 + Math.random() * 1.1),
          vy: -0.5 - Math.random() * 1.2,
          r: (1.3 + Math.random() * 1.8) * Math.max(0.65, s),
          life: 0.72,
          color: '#f8fafc',
        });
      }
      drawRollingBall(x, gy - r + 4 * s, r, angle);
      return { carveX, carveRadius };
    }

    // Break apart phase
    if (t >= 0.86) {
      if (t < 0.91 && !brokeThisCycle) {
        const wp = (t - 0.86) / 0.05;
        const wob = Math.sin(wp * Math.PI * 6) * 5 * wp * s;
        drawRollingBall(sx + wob * 0.4, baseY, baseR, 0);
        drawRollingBall(sx + wob * 0.7, midY, midR, 0);
        drawRollingBall(sx + wob, headY, headR, 0);
        drawSantaHat(sx + wob + dir * 2 * s, headY - headR + 2 * s, s, -0.15 * dir + wob * 0.02, dir);
        return { carveX: null, carveRadius: 0 };
      }
      if (!brokeThisCycle) {
        brokeThisCycle = true;
        spawnSnowBurst(sx, baseY, 16, Math.max(0.6, s));
        spawnSnowBurst(sx, midY, 14, Math.max(0.65, s * 1.1));
        spawnSnowBurst(sx, headY, 12, Math.max(0.7, s * 1.15), true);
      }
      if (t < 0.97) {
        const dp = (t - 0.91) / 0.06;
        const hy = headY - headR + 2 * s + dp * 48 * s;
        drawSantaHat(sx + dir * (2 + dp * 24) * s, hy, s, -0.15 * dir + dir * dp * 2.2, dir, Math.max(0, 1 - dp));
      }
      return { carveX: null, carveRadius: 0 };
    }

    // Base ball seated
    drawRollingBall(sx, baseY, baseR, 0);

    // Middle ball rolling & hopping onto base
    if (t < 0.34) {
      const p = (t - 0.18) / 0.16;
      const stopX = sx - dir * (baseR + midR + 8 * s);
      if (p < 0.72) {
        const rp = easeOutCubic(p / 0.72);
        const r = (5 + 11 * rp) * s;
        const x = entryX + (stopX - entryX) * rp;
        const gy = getSnowY(x, nowSec, safe.maxSnowDepth);
        carveX = x;
        carveRadius = r;
        if (Math.random() < 0.35) {
          burst.push({
            x: x - dir * r * 0.4,
            y: gy - 2,
            vx: -dir * (0.4 + Math.random() * 1.0),
            vy: -0.4 - Math.random() * 1.1,
            r: (1.2 + Math.random() * 1.6) * Math.max(0.65, s),
            life: 0.68,
            color: '#f8fafc',
          });
        }
        drawRollingBall(x, gy - r + 4 * s, r, (x - entryX) / Math.max(6, r));
      } else {
        const hp = (p - 0.72) / 0.28;
        const startY = getSnowY(stopX, nowSec, safe.maxSnowDepth) - midR + 4 * s;
        const x = stopX + (sx - stopX) * hp;
        const arcY = Math.sin(hp * Math.PI) * -38 * s;
        const y = startY + (midY - startY) * hp + arcY;
        drawRollingBall(x, y, midR, dir * hp * Math.PI);
      }
      return { carveX, carveRadius };
    }

    // Middle ball seated
    drawRollingBall(sx, midY, midR, 0);

    // Head ball rolling & hopping onto middle
    if (t < 0.48) {
      const p = (t - 0.34) / 0.14;
      const stopX = sx - dir * (baseR + headR + 10 * s);
      if (p < 0.7) {
        const rp = easeOutCubic(p / 0.7);
        const r = (4.5 + 7 * rp) * s;
        const x = entryX + (stopX - entryX) * rp;
        const gy = getSnowY(x, nowSec, safe.maxSnowDepth);
        carveX = x;
        carveRadius = r;
        drawRollingBall(x, gy - r + 4 * s, r, (x - entryX) / Math.max(5, r));
      } else {
        const hp = (p - 0.7) / 0.3;
        const startY = getSnowY(stopX, nowSec, safe.maxSnowDepth) - headR + 4 * s;
        const x = stopX + (sx - stopX) * hp;
        const arcY = Math.sin(hp * Math.PI) * -52 * s;
        const y = startY + (headY - startY) * hp + arcY;
        drawRollingBall(x, y, headR, dir * hp * Math.PI * 1.2);
      }
      return { carveX, carveRadius };
    }

    // Head ball seated
    drawRollingBall(sx, headY, headR, 0);

    // Face, buttons, scarf, and stick arms
    if (t >= 0.48) {
      const fp = Math.min(1, (t - 0.48) / 0.06);
      ctx.save();
      ctx.globalAlpha = fp;

      // Stick arms
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = Math.max(1.4, 2.2 * s);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sx - midR + 2 * s, midY - 2 * s);
      ctx.lineTo(sx - midR - 14 * s, midY - 12 * s);
      ctx.moveTo(sx + midR - 2 * s, midY - 2 * s);
      ctx.lineTo(sx + midR + 14 * s, midY - 13 * s);
      ctx.stroke();

      // Coal buttons
      ctx.fillStyle = '#1e293b';
      for (const by of [midY - 5 * s, midY + 2 * s, baseY - 6 * s]) {
        ctx.beginPath();
        ctx.arc(sx, by, Math.max(1, 1.8 * s), 0, Math.PI * 2);
        ctx.fill();
      }

      // Eyes
      ctx.beginPath();
      ctx.arc(sx - 3.8 * s, headY - 2.5 * s, Math.max(1, 1.5 * s), 0, Math.PI * 2);
      ctx.arc(sx + 3.8 * s, headY - 2.5 * s, Math.max(1, 1.5 * s), 0, Math.PI * 2);
      ctx.fill();

      // Carrot nose (points toward rolling direction)
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.moveTo(sx, headY);
      ctx.lineTo(sx + dir * 9 * s, headY + 1.8 * s);
      ctx.lineTo(sx, headY + 3.4 * s);
      ctx.closePath();
      ctx.fill();

      // Tiny red scarf
      ctx.fillStyle = '#dc2626';
      roundRectPath(sx - 10 * s, headY + headR - 3 * s, 20 * s, 4.5 * s, 2 * s);
      ctx.fill();
      ctx.fillRect(sx + dir * 3 * s, headY + headR, 4 * s, 9 * s);

      ctx.restore();
    }

    // Falling red Santa hat from above the keyboard line (never crossing over keys)
    if (t >= 0.56) {
      const hp = Math.min(1, (t - 0.56) / 0.12);
      const dropStartY = Math.max(-40, safe.kbBottom + 6);
      const landY = headY - headR + 2 * s;
      const startY = Math.min(dropStartY, landY - 36 * s);
      const hatY = hp < 1 ? startY + (landY - startY) * easeOutBounce(hp) : landY;
      const sway = hp < 1 ? Math.sin(hp * Math.PI * 3) * 0.32 * (1 - hp) : 0;
      const tilt = -0.15 * dir + sway;
      drawSantaHat(sx + dir * 1 * s, hatY, s, tilt, dir, 1);
    }

    return { carveX: null, carveRadius: 0 };
  }

  function frame() {
    ctx.clearRect(0, 0, w, h);
    const now = Date.now();
    const nowSec = now / 1000;
    const elapsed = now - start;
    const rawCycle = Math.floor(elapsed / cycleMs);
    if (rawCycle !== lastRawCycle) {
      lastRawCycle = rawCycle;
      startNewCycle();
    }
    const t = (elapsed % cycleMs) / cycleMs;
    const safe = getSafeBottomInfo();

    // Draw falling snowflakes (keep snow lighter behind keys)
    ctx.fillStyle = 'rgba(248, 250, 252, 0.5)';
    for (const f of flakes) {
      f.y += f.s;
      f.wobble += 0.025;
      f.x += f.d + Math.sin(f.wobble) * 0.00025;
      if (f.y > 1) { f.y = -0.02; f.x = Math.random(); }
      if (f.x > 1) f.x = 0;
      if (f.x < 0) f.x = 1;
      ctx.beginPath();
      ctx.arc(f.x * w, f.y * h, f.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Clip ground, snowman, and bursts strictly below keyboard bottom so keys are never overlapped
    ctx.save();
    if (safe.kbBottom > 0) {
      ctx.beginPath();
      ctx.rect(0, safe.kbBottom + 2, w, Math.max(0, h - safe.kbBottom));
      ctx.clip();
    }

    const { carveX, carveRadius } = drawScene(t, nowSec, safe);
    drawSnowGround(nowSec, safe.maxSnowDepth, carveX, carveRadius);

    for (let i = burst.length - 1; i >= 0; i--) {
      const p = burst[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.11;
      p.life -= 0.02;
      if (p.life <= 0) {
        burst.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = p.life;
      ctx.fillStyle = p.color || '#f8fafc';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();

// Poll leaderboard every 3 seconds (lightweight for 300+ users)
setInterval(fetchLeaderboard, 3000);

let roundEndsAt = Number(localStorage.getItem('hackle_round_ends_at')) || null;
const gameTimerEl = document.getElementById('game-timer');
function updateGameTimer() {
  if (!gameTimerEl || gameOver) return;
  if (roundStatus !== 'active' || !roundEndsAt) {
    gameTimerEl.textContent = roundStatus === 'ended' ? 'ENDED' : '';
    return;
  }
  const diff = Math.max(0, Math.floor((roundEndsAt - Date.now()) / 1000));
  const m = String(Math.floor(diff / 60)).padStart(2, '0');
  const s = String(diff % 60).padStart(2, '0');
  gameTimerEl.textContent = `⏱ ${m}:${s}`;
  if (diff === 0 && !gameOver) {
    setTimeout(fetchLeaderboard, 1200);
  }
}
if (roundEndsAt && roundEndsAt > Date.now()) {
  roundStatus = 'active';
  updateGameTimer();
}
setInterval(updateGameTimer, 1000);

// Matrix falling letters background
(() => {
  const canvas = document.getElementById('matrix-bg');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const chars = 'ZEROHOUR0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const fontSize = 15;
  let columns = 0;
  let drops = [];

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    columns = Math.floor(canvas.width / fontSize);
    drops = Array.from({ length: columns }, () => Math.floor(Math.random() * -40));
  }
  resize();
  window.addEventListener('resize', resize);

  setInterval(() => {
    ctx.fillStyle = 'rgba(4, 2, 8, 0.08)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(103, 232, 249, 0.7)';
    ctx.font = fontSize + 'px monospace';
    for (let i = 0; i < drops.length; i++) {
      const text = chars[Math.floor(Math.random() * chars.length)];
      ctx.fillText(text, i * fontSize, drops[i] * fontSize);
      if (drops[i] * fontSize > canvas.height && Math.random() > 0.975) {
        drops[i] = 0;
      }
      drops[i]++;
    }
  }, 60);
})();
