const ROWS = 6;
const COLS = 5;
const KB_ROWS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['ENTER', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACK'],
];

let playerId = localStorage.getItem('hackle_player_id') || null;
let currentRoundId = null;
let currentRow = 0;
let currentCol = 0;
let gameOver = false;
let grid = Array.from({ length: ROWS }, () => Array(COLS).fill(''));
let keyStates = {};

const boardEl = document.getElementById('board');
let roundStatus = 'waiting';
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
    showToast('⏳ Waiting for Admin to start the game!');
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
              }, 800);
            }, 7003);
          }
        }, 910);
        fetchLeaderboard();
      } else if (data.gameOver) {
        gameOver = true;
        showToast(`Game Over! Word was ${data.secretWord}`, 4000);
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
    const res = await fetch('/api/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, team, playerId: existingId }),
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

    fetchLeaderboard();
  } catch (err) {
    showToast('Server se connect nahi ho raha! Check karein server chal raha hai.');
  }
}

let pendingTeamName = '';
const rulesStep = document.getElementById('rules-step');
const acceptRulesBtn = document.getElementById('accept-rules-btn');

joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const team = document.getElementById('player-team').value.trim();
  if (!team) return;
  pendingTeamName = team;
  joinForm.classList.add('hidden');
  rulesStep.classList.remove('hidden');
});

acceptRulesBtn.addEventListener('click', () => {
  if (pendingTeamName) joinGame(pendingTeamName, '');
});

async function fetchLeaderboard() {
  try {
    const res = await fetch('/api/leaderboard');
    const data = await res.json();

    // Detect if admin started a new round
    if (currentRoundId !== null && data.roundId !== currentRoundId) {
      localStorage.removeItem('hackle_player_id');
      location.reload();
      return;
    }

    if (roundNumEl) roundNumEl.textContent = `#${data.roundId}`;
    if (playersCountEl) playersCountEl.textContent = data.totalPlayers;
    roundStatus = data.status;
    roundEndsAt = data.roundEndsAt || null;
    if (roundStatus === 'waiting' && joinScreen.classList.contains('hidden')) {
      waitingBanner.classList.remove('hidden');
    } else {
      waitingBanner.classList.add('hidden');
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

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[m]);
}

// Init
buildBoard();
buildKeyboard();

// Auto-rejoin if already in session
const savedName = localStorage.getItem('hackle_name');
const savedTeam = localStorage.getItem('hackle_team');
if (playerId && savedName) {
  joinScreen.classList.add('hidden');
  const matrixEl = document.getElementById('matrix-bg');
  if (matrixEl) matrixEl.classList.add('hidden');
  joinGame(savedName, savedTeam || '', playerId);
}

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

// Gentle falling snow + auto-building & melting snowman
(() => {
  const canvas = document.getElementById('snow-bg');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0;
  const flakes = Array.from({ length: 45 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 1.2 + Math.random() * 2.2,
    s: 0.0008 + Math.random() * 0.0015,
    d: (Math.random() - 0.5) * 0.0005,
  }));

  function resize() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  const cycleMs = 14000;
  let start = Date.now();
  const burst = [];

  document.addEventListener('click', (e) => {
    const sx = Math.max(60, w * 0.08);
    const sy = h - 22;
    const clientYInCanvas = e.clientY - (window.innerHeight - h);
    if (Math.hypot(e.clientX - sx, clientYInCanvas - (sy - 36)) < 48) {
      for (let i = 0; i < 32; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 1.5 + Math.random() * 3.5;
        burst.push({
          x: sx,
          y: sy - 36,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.5,
          r: 2 + Math.random() * 3,
          life: 1,
        });
      }
      start = Date.now();
    }
  });

  function drawSnowman(t) {
    // t in [0, 1]: 0..0.35 build, 0.35..0.75 stay, 0.75..0.95 fade/melt, 0.95..1 hidden
    if (t > 0.95) return;
    const alpha = t < 0.75 ? 0.85 : Math.max(0, 0.85 * (1 - (t - 0.75) / 0.2));
    const sx = Math.max(60, w * 0.08);
    const sy = h - 22;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#f8fafc';

    // Base snowball
    if (t > 0.05) {
      const p = Math.min(1, (t - 0.05) / 0.1);
      ctx.beginPath();
      ctx.arc(sx, sy - 18 * p, 18 * p, 0, Math.PI * 2);
      ctx.fill();
    }
    // Middle snowball
    if (t > 0.15) {
      const p = Math.min(1, (t - 0.15) / 0.1);
      ctx.beginPath();
      ctx.arc(sx, sy - 46 * p, 13 * p, 0, Math.PI * 2);
      ctx.fill();
    }
    // Head + face
    if (t > 0.25) {
      const p = Math.min(1, (t - 0.25) / 0.1);
      const hy = sy - 66 * p;
      ctx.beginPath();
      ctx.arc(sx, hy, 9.5 * p, 0, Math.PI * 2);
      ctx.fill();
      if (p > 0.85) {
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(sx - 3, hy - 2, 1.3, 0, Math.PI * 2);
        ctx.arc(sx + 3, hy - 2, 1.3, 0, Math.PI * 2);
        ctx.fill();
        // Carrot nose
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.moveTo(sx, hy);
        ctx.lineTo(sx + 7, hy + 1.5);
        ctx.lineTo(sx, hy + 3);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawSnowGround() {
    ctx.save();
    ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 24) {
      const y = h - 10 - Math.sin(x * 0.012) * 4 - Math.cos(x * 0.025) * 2.5;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function frame() {
    ctx.clearRect(0, 0, w, h);
    drawSnowGround();
    ctx.fillStyle = 'rgba(248, 250, 252, 0.55)';
    for (const f of flakes) {
      f.y += f.s;
      f.x += f.d;
      if (f.y > 1) { f.y = -0.02; f.x = Math.random(); }
      if (f.x > 1) f.x = 0;
      if (f.x < 0) f.x = 1;
      ctx.beginPath();
      ctx.arc(f.x * w, f.y * h, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    const t = ((Date.now() - start) % cycleMs) / cycleMs;
    drawSnowman(t);
    for (let i = burst.length - 1; i >= 0; i--) {
      const p = burst[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.12;
      p.life -= 0.025;
      if (p.life <= 0) {
        burst.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = p.life;
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();

// Poll leaderboard every 3 seconds (lightweight for 300+ users)
setInterval(fetchLeaderboard, 3000);

let roundEndsAt = null;
const gameTimerEl = document.getElementById('game-timer');
setInterval(() => {
  if (!gameTimerEl || gameOver) return;
  if (roundStatus !== 'active' || !roundEndsAt) {
    gameTimerEl.textContent = roundStatus === 'ended' ? 'ENDED' : '';
    return;
  }
  const diff = Math.max(0, Math.floor((roundEndsAt - Date.now()) / 1000));
  const m = String(Math.floor(diff / 60)).padStart(2, '0');
  const s = String(diff % 60).padStart(2, '0');
  gameTimerEl.textContent = `⏱ ${m}:${s}`;
}, 1000);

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
