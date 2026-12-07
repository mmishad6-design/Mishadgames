import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../src/game.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
}).outputText;
const game = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
const { COLORS, START, legalTokens, moveToken, winner, chooseAiToken, playerProgressPercent, gameProgressPercent } = game;

function player(color, progress = [-1, -1, -1, -1]) {
  return {
    color,
    name: color,
    ai: false,
    tokens: progress.map(value => ({ progress: value }))
  };
}
function absoluteProgress(color, absoluteIndex) {
  return (absoluteIndex - START[color] + 52) % 52;
}
let passed = 0;
function test(name, run) {
  run();
  passed += 1;
  process.stdout.write(`✓ ${name}\n`);
}

// All supported player counts and colour setups remain valid inputs to the engine.
for (const count of [2, 3, 4]) {
  const selected = count === 2 ? ["red", "yellow"] : count === 3 ? ["red", "green", "yellow"] : COLORS;
  test(`${count}-player setup accepts a six to bring a token out`, () => {
    const players = selected.map(color => player(color));
    assert.deepEqual(legalTokens(players[0], 6, players), [0, 1, 2, 3]);
  });
}

test("a token cannot leave base without rolling six", () => {
  assert.deepEqual(legalTokens(player("red"), 5), []);
});

test("a token can finish only with an exact roll", () => {
  const p = player("red", [55, -1, -1, -1]);
  assert.deepEqual(legalTokens(p, 1), [0]);
  assert.deepEqual(legalTokens(p, 2), []);
});

test("an exact home-lane finish is allowed even when a friendly token is ahead", () => {
  const red = player("red", [51, 54, -1, -1]);
  assert.deepEqual(legalTokens(red, 5, [red]), [0]);
  const result = moveToken([red], 0, 0, 5);
  assert.equal(result.players[0].tokens[0].progress, 56);
  assert.equal(result.finished, true);
});

test("a blockade on an ordinary track cell blocks passing through it", () => {
  const red = player("red", [4, -1, -1, -1]);
  const yellowProgress = absoluteProgress("yellow", 6);
  const yellow = player("yellow", [yellowProgress, yellowProgress, -1, -1]);
  assert.deepEqual(legalTokens(red, 2, [red, yellow]), []);
});

test("a pair on an opponent starting cell does not block passing through", () => {
  const red = player("red", [24, -1, -1, -1]);
  const yellow = player("yellow", [0, 0, -1, -1]);
  assert.deepEqual(legalTokens(red, 2, [red, yellow]), [0]);
});

test("landing on an unprotected opponent token captures it", () => {
  const red = player("red", [4, -1, -1, -1]);
  const yellow = player("yellow", [absoluteProgress("yellow", 5), -1, -1, -1]);
  const result = moveToken([red, yellow], 0, 0, 1);
  assert.equal(result.captured, 1);
  assert.equal(result.players[1].tokens[0].progress, -1);
});

test("landing on a safe square does not capture", () => {
  const red = player("red", [7, -1, -1, -1]);
  const yellow = player("yellow", [absoluteProgress("yellow", 8), -1, -1, -1]);
  const result = moveToken([red, yellow], 0, 0, 1);
  assert.equal(result.captured, 0);
  assert.equal(result.players[1].tokens[0].progress, absoluteProgress("yellow", 8));
});

test("winner is declared only after all four tokens finish", () => {
  assert.equal(winner(player("red", [56, 56, 56, 56])), true);
  assert.equal(winner(player("red", [56, 56, 56, 55])), false);
});

// House rule: your own tokens may stack on one cell — a friendly pair is
// not a blockade and never blocks your own movement.
test("your own tokens may stack on one cell and pass through a friendly pair", () => {
  const red = player("red", [4, 4, -1, -1]);
  assert.deepEqual(legalTokens(red, 2, [red]), [0, 1]);
  const result = moveToken([red], 0, 0, 2);
  assert.equal(result.players[0].tokens[0].progress, 6);
  assert.equal(result.players[0].tokens[1].progress, 4);
});

test("landing on your own token stacks instead of capturing it", () => {
  const red = player("red", [4, 6, -1, -1]);
  const result = moveToken([red], 0, 0, 2);
  assert.equal(result.captured, 0);
  assert.equal(result.players[0].tokens[0].progress, 6);
  assert.equal(result.players[0].tokens[1].progress, 6);
});

// An opponent's pair is still a blockade.
test("an opponent pair still blocks passing through it", () => {
  const red = player("red", [4, -1, -1, -1]);
  const yellowProgress = absoluteProgress("yellow", 6);
  const yellow = player("yellow", [yellowProgress, yellowProgress, -1, -1]);
  assert.deepEqual(legalTokens(red, 2, [red, yellow]), []);
});

// Progress: each token counts progress/56 of its journey; base is 0%.
test("player progress percent counts every token's journey", () => {
  assert.equal(playerProgressPercent(player("red", [-1, -1, -1, -1])), 0);
  assert.equal(playerProgressPercent(player("red", [56, 56, 56, 56])), 100);
  assert.equal(playerProgressPercent(player("red", [56, 56, -1, -1])), 50);
  assert.equal(playerProgressPercent(player("red", [28, -1, -1, -1])), 13);
});

test("game progress percent is the average of the players", () => {
  assert.equal(gameProgressPercent([]), 0);
  const done = player("red", [56, 56, 56, 56]);
  const fresh = player("yellow", [-1, -1, -1, -1]);
  assert.equal(gameProgressPercent([done, fresh]), 50);
});

// AI difficulty: every level must always return a legal token.
test("AI difficulty levels always pick a legal token", () => {
  const players = [player("red", [4, 10, -1, -1]), player("yellow")];
  for (const difficulty of ["easy", "medium", "hard"]) {
    for (let roll = 0; roll < 200; roll++) {
      const pick = chooseAiToken(players, 0, 6, [0, 1], difficulty);
      assert.ok([0, 1].includes(pick), `${difficulty} picked ${pick}`);
    }
  }
});

test("hard AI prefers capturing over a plain advance", () => {
  const red = player("red", [4, -1, -1, -1]);
  const yellow = player("yellow", [absoluteProgress("yellow", 5), -1, -1, -1]);
  // Token 0 captures on a 1; token 1 would need a 6 to leave base, so use
  // a board where both moves are legal: red token 1 at progress 10.
  const red2 = player("red", [4, 10, -1, -1]);
  const pick = chooseAiToken([red2, yellow], 0, 1, [0, 1], "hard");
  assert.equal(pick, 0);
});

process.stdout.write(`\n${passed} game logic checks passed.\n`);
