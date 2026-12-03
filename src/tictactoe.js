/**
 * Pure Tic-Tac-Toe ("Jogo da Velha") logic & Yumi-style opponent AI,
 * modeled on Moopy's "until it stops" (Ep 6) and "My Little Music Machine".
 */

export const WIN_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

function normalizeStr(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Checks a 9-cell board (`null | 'X' | 'O'`) for a winner or draw.
 * Returns `{ winner: 'X' | 'O' | 'draw' | null, line: number[] | null }`.
 */
export function checkWinner(board = []) {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line };
    }
  }
  if (board.length === 9 && board.every((cell) => cell === 'X' || cell === 'O')) {
    return { winner: 'draw', line: null };
  }
  return { winner: null, line: null };
}

/**
 * Evaluates real-time board tension & outcome anticipation BEFORE the match finishes,
 * so the character can react emotionally (worried, sad, frustrated, focused, confident)
 * as soon as she sees an imminent threat, an unblockable fork, or a winning chance!
 *
 * Returns `{ state, playerWinMoves, aiWinMoves, emptyCount }`:
 * - 'player_won' | 'ai_won' | 'draw' (terminal)
 * - 'ai_immediate_win': AI's turn and AI can win on this exact move
 * - 'ai_doomed': player has an unblockable win (2+ simultaneous threats on AI's turn, OR 1+ open winning square on player's turn!)
 * - 'player_threat': AI's turn and player aligned 2 pieces (must block right now!)
 * - 'ai_advantage': AI has a fork (2+ winning lines) or uncontested winning threat
 * - 'balanced': normal open position
 */
export function evaluateBoardSituation(board = [], nextTurn = 'ai') {
  const checked = checkWinner(board);
  if (checked.winner === 'X') {
    return { state: 'player_won', playerWinMoves: [], aiWinMoves: [], emptyCount: 0 };
  }
  if (checked.winner === 'O') {
    return { state: 'ai_won', playerWinMoves: [], aiWinMoves: [], emptyCount: 0 };
  }
  if (checked.winner === 'draw') {
    return { state: 'draw', playerWinMoves: [], aiWinMoves: [], emptyCount: 0 };
  }

  const empty = [];
  const playerWinMoves = [];
  const aiWinMoves = [];
  for (let i = 0; i < 9; i++) {
    if (!board[i]) {
      empty.push(i);
      const testX = [...board];
      testX[i] = 'X';
      if (checkWinner(testX).winner === 'X') playerWinMoves.push(i);

      const testO = [...board];
      testO[i] = 'O';
      if (checkWinner(testO).winner === 'O') aiWinMoves.push(i);
    }
  }

  let state = 'balanced';
  if (nextTurn === 'ai') {
    if (aiWinMoves.length >= 1) {
      state = 'ai_immediate_win';
    } else if (playerWinMoves.length >= 2) {
      // Unblockable fork: she can only block 1 of 2 winning squares!
      state = 'ai_doomed';
    } else if (playerWinMoves.length === 1) {
      state = 'player_threat';
    }
  } else {
    // Player's turn
    if (playerWinMoves.length >= 1) {
      // Player can win immediately on the very next click!
      state = 'ai_doomed';
    } else if (aiWinMoves.length >= 2) {
      state = 'ai_advantage';
    } else if (aiWinMoves.length === 1 && empty.length <= 5) {
      state = 'ai_advantage';
    }
  }

  return {
    state,
    playerWinMoves,
    aiWinMoves,
    emptyCount: empty.length,
  };
}

/**
 * Picks a cell index (0..8) for Yumi ('O') against the player ('X').
 * Smart & believable: always takes an immediate win, usually blocks immediate threats,
 * favors center and corners, yet leaves just enough human fallibility to be fun!
 */
export function chooseAIMove(board = [], options = {}) {
  const { blockChance = 0.84, rng = Math.random } = options;
  const empty = [];
  for (let i = 0; i < 9; i++) {
    if (!board[i]) empty.push(i);
  }
  if (empty.length === 0) return -1;

  // 1. Always take an immediate winning move for 'O'
  for (const idx of empty) {
    const test = [...board];
    test[idx] = 'O';
    if (checkWinner(test).winner === 'O') return idx;
  }

  // 2. Block player's immediate winning threat (most of the time)
  for (const idx of empty) {
    const test = [...board];
    test[idx] = 'X';
    if (checkWinner(test).winner === 'X') {
      if (rng() < blockChance) return idx;
      break;
    }
  }

  // 3. Center is appealing if free
  if (!board[4] && rng() < 0.72) return 4;

  // 4. Prefer corners next, then edges
  const corners = [0, 2, 6, 8].filter((i) => !board[i]);
  if (corners.length > 0 && rng() < 0.75) {
    return corners[Math.floor(rng() * corners.length)];
  }

  return empty[Math.floor(rng() * empty.length)];
}

/**
 * Parses a natural Brazilian Portuguese cell coordinate or 1..9 digit from chat
 * ONLY when the whole message is a clean board move (never hijacks normal chat like "tá meio torto"!).
 */
export function parseCellFromText(rawText) {
  const raw = String(rawText || '').trim();
  if (!raw || raw.endsWith('?')) return null;

  const s = normalizeStr(raw)
    .replace(/[.!,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;

  // Pure digit 1..9 (1 = top-left .. 9 = bottom-right)
  const digitOnly = s.match(/^(?:(?:casa|quadrado|posicao|marca|coloca|bota|joga|vai)\s+(?:no|na|em)?\s*)?([1-9])$/);
  if (digitOnly) {
    return Number(digitOnly[1]) - 1;
  }

  // Strip optional short imperative prefix ("coloca no ...", "marca na ...", "no ...", "na ...")
  // Keep "em cima" intact while stripping leading prepositions like "no meio" or "na esquerda"
  const stripped = s
    .replace(/^(?:marca|marcar|coloca|colocar|bota|botar|joga|jogar|vai|escolho|quero)\s+/, '')
    .replace(/^(?:no|na|pro|pra)\s+/, '')
    .replace(/^em\s+(?!cima\b)/, '')
    .replace(/^canto\s+/, '')
    .trim();

  if (stripped.split(' ').length > 4) return null;

  const exactMap = {
    'meio': 4,
    'centro': 4,
    'cima esquerda': 0,
    'cima esquerdo': 0,
    'em cima esquerda': 0,
    'em cima a esquerda': 0,
    'superior esquerdo': 0,
    'superior esquerda': 0,
    'topo esquerdo': 0,
    'topo esquerda': 0,
    'cima': 1,
    'em cima': 1,
    'topo': 1,
    'cima meio': 1,
    'cima centro': 1,
    'em cima no meio': 1,
    'superior meio': 1,
    'superior centro': 1,
    'cima direita': 2,
    'cima direito': 2,
    'em cima direita': 2,
    'em cima a direita': 2,
    'superior direito': 2,
    'superior direita': 2,
    'topo direito': 2,
    'topo direita': 2,
    'esquerda': 3,
    'esquerdo': 3,
    'meio esquerda': 3,
    'meio esquerdo': 3,
    'esquerda meio': 3,
    'direita': 5,
    'direito': 5,
    'meio direita': 5,
    'meio direito': 5,
    'direita meio': 5,
    'baixo esquerda': 6,
    'baixo esquerdo': 6,
    'embaixo esquerda': 6,
    'embaixo a esquerda': 6,
    'inferior esquerdo': 6,
    'inferior esquerda': 6,
    'baixo': 7,
    'embaixo': 7,
    'baixo meio': 7,
    'baixo centro': 7,
    'embaixo no meio': 7,
    'inferior meio': 7,
    'inferior centro': 7,
    'baixo direita': 8,
    'baixo direito': 8,
    'embaixo direita': 8,
    'embaixo a direita': 8,
    'inferior direito': 8,
    'inferior direita': 8,
  };

  return Object.prototype.hasOwnProperty.call(exactMap, stripped) ? exactMap[stripped] : null;
}

export class TicTacToeGame {
  constructor() {
    this.active = false;
    this.board = Array(9).fill(null);
    this.turn = 'player'; // 'player' | 'ai'
    this.status = 'idle'; // 'idle' | 'playing' | 'player_won' | 'ai_won' | 'draw'
    this.winningLine = null;
    this.extraScribble = false;
    this.roundsPlayed = 0;
  }

  start() {
    this.active = true;
    this.board = Array(9).fill(null);
    this.turn = 'player';
    this.status = 'playing';
    this.winningLine = null;
    this.extraScribble = false;
    return this.getSnapshot();
  }

  stop() {
    this.active = false;
    this.board = Array(9).fill(null);
    this.turn = 'player';
    this.status = 'idle';
    this.winningLine = null;
    this.extraScribble = false;
  }

  makePlayerMove(index) {
    if (!this.active || this.status !== 'playing' || this.turn !== 'player') {
      return { ok: false, reason: 'not_player_turn' };
    }
    if (!Number.isInteger(index) || index < 0 || index > 8) {
      return { ok: false, reason: 'invalid_cell' };
    }
    if (this.board[index] !== null) {
      return { ok: false, reason: 'occupied' };
    }

    this.board[index] = 'X';
    const check = checkWinner(this.board);
    if (check.winner === 'X') {
      this.status = 'player_won';
      this.winningLine = check.line;
      this.roundsPlayed += 1;
    } else if (check.winner === 'draw') {
      this.status = 'draw';
      this.roundsPlayed += 1;
    } else {
      this.turn = 'ai';
    }
    return { ok: true, index, ...this.getSnapshot() };
  }

  pickNextAIMove(options = {}) {
    if (!this.active || this.status !== 'playing' || this.turn !== 'ai') return -1;
    return chooseAIMove(this.board, options);
  }

  commitAIMove(index) {
    if (!this.active || this.status !== 'playing' || this.turn !== 'ai') {
      return { ok: false, reason: 'not_ai_turn' };
    }
    if (!Number.isInteger(index) || index < 0 || index > 8 || this.board[index] !== null) {
      return { ok: false, reason: 'invalid_cell' };
    }

    this.board[index] = 'O';
    const check = checkWinner(this.board);
    if (check.winner === 'O') {
      this.status = 'ai_won';
      this.winningLine = check.line;
      this.roundsPlayed += 1;
    } else if (check.winner === 'draw') {
      this.status = 'draw';
      this.roundsPlayed += 1;
    } else {
      this.turn = 'player';
    }
    return { ok: true, index, ...this.getSnapshot() };
  }

  evaluateSituation() {
    return evaluateBoardSituation(this.board, this.turn);
  }

  getSnapshot() {
    return {
      active: this.active,
      board: [...this.board],
      turn: this.turn,
      status: this.status,
      winningLine: this.winningLine ? [...this.winningLine] : null,
      extraScribble: this.extraScribble,
      movesCount: this.board.filter(Boolean).length,
      roundsPlayed: this.roundsPlayed,
    };
  }
}
