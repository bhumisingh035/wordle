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
        const winModal = document.getElementById('win-modal');
        if (winModal) {
          winModal.classList.remove('hidden');
          startCatChromaKey();
          setTimeout(() => {
            winModal.classList.add('hidden');
            const v = document.getElementById('win-cat-video');
            if (v) v.pause();
          }, 7000);
        }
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
  video.play().catch(() => {});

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
