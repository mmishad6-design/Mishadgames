export type Color = "red" | "green" | "yellow" | "blue";
export type Token = { progress: number };
export type Player = { color: Color; name: string; ai: boolean; tokens: Token[]; departed?: boolean };

export type AiDifficulty = "easy" | "medium" | "hard";

/* Progress: each token contributes progress/56 of its journey (base = 0,
 * centre = 100%). A player's percent is the total of its four tokens
 * out of 4 x 56 steps. The whole game's percent is the average of the
 * players' percents. */
export function playerProgressPercent(player: Player): number {
  const total = player.tokens.reduce((sum, token) => sum + Math.max(0, Math.min(56, token.progress)), 0);
  return Math.round((total / (4 * 56)) * 100);
}

export function gameProgressPercent(players: Player[]): number {
  if (!players.length) return 0;
  return Math.round(players.reduce((sum, player) => sum + playerProgressPercent(player), 0) / players.length);
}

export const COLORS: Color[] = ["red", "green", "yellow", "blue"];
export const AI_DIFFICULTIES: { id: AiDifficulty; label: string; hint: string }[] = [
  { id: "easy", label: "Easy", hint: "Relaxed — the computer often picks a random move." },
  { id: "medium", label: "Medium", hint: "The standard computer player." },
  { id: "hard", label: "Hard", hint: "Sharp — it guards its tokens and hunts captures." }
];
export const COLOR_NAMES: Record<Color, string> = { red: "Red", green: "Green", yellow: "Yellow", blue: "Blue" };
export const PALETTE: Record<Color, string> = { red: "#df5357", green: "#23966b", yellow: "#e5b63f", blue: "#4788ca" };

export const TRACK: [number, number][] = [
  [1,6],[2,6],[3,6],[4,6],[5,6],[6,5],[6,4],[6,3],[6,2],[6,1],[6,0],[7,0],[8,0],
  [8,1],[8,2],[8,3],[8,4],[8,5],[9,6],[10,6],[11,6],[12,6],[13,6],[14,6],[14,7],[14,8],
  [13,8],[12,8],[11,8],[10,8],[9,8],[8,9],[8,10],[8,11],[8,12],[8,13],[8,14],[7,14],
  [6,14],[6,13],[6,12],[6,11],[6,10],[6,9],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8],[0,7],[0,6]
];
export const START: Record<Color, number> = { red: 0, green: 13, yellow: 26, blue: 39 };
export const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export const HOME_LANES: Record<Color, [number, number][]> = {
  red: [[1,7],[2,7],[3,7],[4,7],[5,7],[6,7]],
  green: [[7,1],[7,2],[7,3],[7,4],[7,5],[7,6]],
  yellow: [[13,7],[12,7],[11,7],[10,7],[9,7],[8,7]],
  blue: [[7,13],[7,12],[7,11],[7,10],[7,9],[7,8]]
};
export const BASES: Record<Color, { x: number; y: number }> = {
  red: {x:0,y:0}, green: {x:9,y:0}, yellow: {x:9,y:9}, blue: {x:0,y:9}
};
export const BASE_SPOTS: Record<Color, [number, number][]> = {
  red: [[2.05,2.05],[4,2.05],[2.05,4],[4,4]],
  green: [[11,2.05],[12.95,2.05],[11,4],[12.95,4]],
  yellow: [[11,11],[12.95,11],[11,12.95],[12.95,12.95]],
  blue: [[2.05,11],[4,11],[2.05,12.95],[4,12.95]]
};

/*
 * A token's progress is always measured from its own coloured start:
 * -1 = base, 0..50 = shared outer track, 51..56 = its six home-lane cells.
 * Build each colour's complete 57-cell route once so drawing, movement and
 * capture checks all use the exact same source of truth.
 */
export const ROUTES: Record<Color, [number, number][]> = Object.fromEntries(
  COLORS.map(color => [
    color,
    [
      ...Array.from({ length: 51 }, (_, step) => TRACK[(START[color] + step) % TRACK.length]),
      ...HOME_LANES[color]
    ]
  ])
) as Record<Color, [number, number][]>;

export function trackPosition(color: Color, progress: number): [number, number] | null {
  if (!Number.isInteger(progress) || progress < 0 || progress > 50) return null;
  return ROUTES[color][progress];
}

export function tokenPosition(color: Color, token: Token, index: number): [number, number] {
  if (token.progress === -1) return BASE_SPOTS[color][index] ?? BASE_SPOTS[color][0];
  if (!Number.isInteger(token.progress) || token.progress < 0 || token.progress > 56) {
    return BASE_SPOTS[color][index] ?? BASE_SPOTS[color][0];
  }
  return ROUTES[color][token.progress];
}

/* A blockade is two or more OPPONENT tokens on one cell: nobody can pass
 * through it or land on it. Your own tokens may stack freely on one cell
 * (Ludo King style) — they never block your own movement. */
function isBlockade(players: Player[], x: number, y: number, moverColor: Color): boolean {
  return players.some(player => {
    if (player.color === moverColor) return false;
    const sameCell = player.tokens.filter(token => {
      if (token.progress < 0 || token.progress > 50) return false;
      const [tx, ty] = ROUTES[player.color][token.progress];
      return tx === x && ty === y;
    });
    return sameCell.length >= 2;
  });
}

function pathIsClear(player: Player, token: Token, dice: number, players: Player[]): boolean {
  // Home lanes are private to each colour: a friendly token farther ahead
  // must never create a blockade or prevent an exact finish.
  if (token.progress >= 51 && token.progress <= 55) return true;
  const start = token.progress === -1 ? -1 : token.progress;
  const end = token.progress === -1 ? 0 : token.progress + dice;
  // Starting cells are safe squares: a pair parked there does not block other tokens passing through.
  for (let step = Math.max(0, start + 1); step <= Math.min(50, end); step++) {
    const absoluteTrackIndex = (START[player.color] + step) % TRACK.length;
    if (Object.values(START).includes(absoluteTrackIndex)) continue;
    const [x, y] = ROUTES[player.color][step];
    if (isBlockade(players, x, y, player.color)) return false;
  }
  return true;
}

export function legalTokens(player: Player, dice: number, players: Player[] = [player]): number[] {
  if (!Number.isInteger(dice) || dice < 1 || dice > 6) return [];
  return player.tokens.flatMap((token, index) => {
    if (token.progress === -1) {
      return dice === 6 && pathIsClear(player, token, dice, players) ? [index] : [];
    }
    if (Number.isInteger(token.progress) && token.progress >= 0 && token.progress < 56 &&
        token.progress + dice <= 56 && pathIsClear(player, token, dice, players)) return [index];
    return [];
  });
}

export function moveToken(
  players: Player[],
  playerIndex: number,
  tokenIndex: number,
  dice: number
): { players: Player[]; captured: number; finished: boolean } {
  const player = players[playerIndex];
  if (!player || !Number.isInteger(tokenIndex) || tokenIndex < 0 || tokenIndex >= player.tokens.length ||
      !legalTokens(player, dice, players).includes(tokenIndex)) {
    return { players, captured: 0, finished: false };
  }

  const next = players.map(p => ({ ...p, tokens: p.tokens.map(t => ({ ...t })) }));
  const mover = next[playerIndex];
  const token = mover.tokens[tokenIndex];
  token.progress = token.progress === -1 ? 0 : token.progress + dice;

  let captured = 0;
  // Only tokens on the shared outer track can capture or be captured.
  if (token.progress >= 0 && token.progress <= 50) {
    const landing = ROUTES[mover.color][token.progress];
    const absoluteTrackIndex = (START[mover.color] + token.progress) % TRACK.length;
    if (!SAFE.has(absoluteTrackIndex)) {
      next.forEach((opponent, opponentIndex) => {
        if (opponentIndex === playerIndex) return;
        opponent.tokens.forEach(other => {
          if (other.progress < 0 || other.progress > 50) return;
          const opponentCell = ROUTES[opponent.color][other.progress];
          if (opponentCell[0] === landing[0] && opponentCell[1] === landing[1]) {
            other.progress = -1;
            captured += 1;
          }
        });
      });
    }
  }

  return { players: next, captured, finished: token.progress === 56 };
}

export function winner(player: Player): boolean {
  return player.tokens.length === 4 && player.tokens.every(token => token.progress === 56);
}

function isThreatened(players: Player[], playerIndex: number, color: Color, progress: number): boolean {
  if (progress < 0 || progress > 50) return false;
  const absoluteTarget = (START[color] + progress) % TRACK.length;
  if (SAFE.has(absoluteTarget)) return false;

  const ownTokensOnCell = players[playerIndex].tokens.filter(token => {
    if (token.progress < 0 || token.progress > 50) return false;
    return (START[color] + token.progress) % TRACK.length === absoluteTarget;
  }).length;
  // A friendly pair forms a blockade and cannot be captured.
  if (ownTokensOnCell >= 2) return false;

  return players.some((opponent, opponentIndex) => {
    if (opponentIndex === playerIndex) return false;
    return opponent.tokens.some(token => {
      if (token.progress < 0 || token.progress > 50) return false;
      const absoluteOpponent = (START[opponent.color] + token.progress) % TRACK.length;
      const distance = (absoluteTarget - absoluteOpponent + TRACK.length) % TRACK.length;
      return distance >= 1 && distance <= 6;
    });
  });
}

export function chooseAiToken(players: Player[], playerIndex: number, dice: number, legal: number[], difficulty: AiDifficulty = "medium"): number {
  if (!legal.length || !players[playerIndex]) return -1;
  // Easy: half the time just pick a random legal move — a clear mistake
  // machine that still plays valid Ludo.
  if (difficulty === "easy" && Math.random() < 0.5) {
    return legal[Math.floor(Math.random() * legal.length)];
  }
  const player = players[playerIndex];
  // Hard plays the same heuristic but punishes danger much more and
  // rewards safe squares and captures more, so it guards its tokens.
  const threatPenalty = difficulty === "hard" ? -4200 : -1900;
  const safeBonus = difficulty === "hard" ? 550 : 260;
  const captureBonus = difficulty === "hard" ? 3000 : 2200;
  const finishBonus = difficulty === "hard" ? 14000 : 12000;
  let best = legal[0];
  let bestScore = -Infinity;

  for (const index of legal) {
    const before = player.tokens[index].progress;
    const result = moveToken(players, playerIndex, index, dice);
    if (result.players === players) continue;

    const after = result.players[playerIndex].tokens[index].progress;
    let score = Math.max(0, after) * 5;

    // Prioritise getting tokens into play, finishing, and capturing opponents.
    if (before === -1) score += 700;
    if (after === 56) score += finishBonus;
    else if (after > 50 && before <= 50) score += 1100;
    score += result.captured * captureBonus;

    if (after >= 0 && after <= 50) {
      const absolute = (START[player.color] + after) % TRACK.length;
      if (SAFE.has(absolute)) score += safeBonus;

      const hasFriendlyToken = result.players[playerIndex].tokens.some((token, otherIndex) =>
        otherIndex !== index && token.progress >= 0 && token.progress <= 50 &&
        (START[player.color] + token.progress) % TRACK.length === absolute
      );
      if (hasFriendlyToken) score += 380;

      if (isThreatened(result.players, playerIndex, player.color, after)) score += threatPenalty;
    }

    // Prefer moving a token away from an exposed square when another move is otherwise comparable.
    if (before >= 0 && before <= 50 && isThreatened(players, playerIndex, player.color, before)) {
      score += 220;
    }

    if (score > bestScore) {
      bestScore = score;
      best = index;
    }
  }
  return best;
}
