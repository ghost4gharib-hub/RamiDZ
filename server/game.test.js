const test = require("node:test");
const assert = require("node:assert/strict");
const { canDeclare, createGame, isMeld, makeDeck } = require("./game");

const card = (suit, rank) => ({ id: `${suit}-${rank}`, suit, rank });

test("a standard deck has 52 unique cards", () => {
  const deck = makeDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map((entry) => entry.id)).size, 52);
});

test("melds accept sets, low runs, and ace-high runs", () => {
  assert.equal(isMeld([card("clubs", 8), card("diamonds", 8), card("hearts", 8)]), true);
  assert.equal(isMeld([card("spades", 1), card("spades", 2), card("spades", 3)]), true);
  assert.equal(isMeld([card("hearts", 12), card("hearts", 13), card("hearts", 1)]), true);
  assert.equal(isMeld([card("clubs", 3), card("diamonds", 4), card("hearts", 5)]), false);
});

test("a hand can be declared only when every card belongs to a meld", () => {
  const winningHand = [
    card("clubs", 1), card("clubs", 2), card("clubs", 3),
    card("hearts", 5), card("diamonds", 5), card("spades", 5),
  ];
  assert.equal(canDeclare(winningHand), true);
  assert.equal(canDeclare([...winningHand, card("clubs", 9)]), false);
});

test("starting a game deals seven cards and preserves every card", () => {
  const players = [{ id: "one" }, { id: "two" }, { id: "three" }, { id: "four" }];
  const game = createGame(players, () => 0.5);
  assert.deepEqual(game.hands.map((hand) => hand.length), [7, 7, 7, 7]);
  assert.equal(game.drawPile.length + game.discardPile.length + game.hands.flat().length, 52);
});
