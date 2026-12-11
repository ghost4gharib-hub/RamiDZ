const SUITS = ["clubs", "diamonds", "hearts", "spades"];

function makeDeck() {
  return SUITS.flatMap((suit) =>
    Array.from({ length: 13 }, (_, index) => ({
      id: `${suit}-${index + 1}`,
      suit,
      rank: index + 1,
    })),
  );
}

function shuffle(cards, random = Math.random) {
  const shuffled = [...cards];

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }

  return shuffled;
}

function isMeld(cards) {
  if (cards.length < 3) return false;

  const isSet =
    cards.length <= 4 &&
    cards.every((card) => card.rank === cards[0].rank) &&
    new Set(cards.map((card) => card.suit)).size === cards.length;

  if (isSet) return true;
  if (!cards.every((card) => card.suit === cards[0].suit)) return false;

  const containsAce = cards.some((card) => card.rank === 1);
  const containsHighCard = cards.some((card) => card.rank >= 10);
  const ranks = cards
    .map((card) => (card.rank === 1 && containsHighCard ? 14 : card.rank))
    .sort((left, right) => left - right);

  return (
    new Set(ranks).size === ranks.length &&
    ranks.every((rank, index) => index === 0 || rank === ranks[index - 1] + 1) &&
    (!containsAce || ranks[ranks.length - 1] <= 14)
  );
}

function canDeclare(cards) {
  if (cards.length === 0) return true;
  if (cards.length < 3) return false;

  const first = cards[0];
  const remaining = cards.slice(1);

  for (let mask = 0; mask < 1 << remaining.length; mask += 1) {
    const meld = [first];
    const rest = [];

    remaining.forEach((card, index) => {
      if (mask & (1 << index)) meld.push(card);
      else rest.push(card);
    });

    if (meld.length >= 3 && isMeld(meld) && canDeclare(rest)) return true;
  }

  return false;
}

function createGame(players, random = Math.random) {
  const deck = shuffle(makeDeck(), random);
  const hands = players.map(() => deck.splice(0, 7));
  const discardPile = [deck.pop()];

  return {
    status: "playing",
    turn: 0,
    phase: "draw",
    hands,
    drawPile: deck,
    discardPile,
    winner: null,
  };
}

module.exports = { canDeclare, createGame, isMeld, makeDeck, shuffle };
