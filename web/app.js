const SUITS = {
  clubs: { symbol: "♣", color: "black" },
  diamonds: { symbol: "♦", color: "red" },
  hearts: { symbol: "♥", color: "red" },
  spades: { symbol: "♠", color: "black" },
};
const RANKS = { 1: "A", 11: "J", 12: "Q", 13: "K" };
const SESSION_KEY = "ramidz-session";
const elements = Object.fromEntries(
  [
    "connection", "lobby", "table", "player-name", "create-room", "room-code-input",
    "join-room", "lobby-error", "copy-code", "leave-room", "players", "lobby-waiting",
    "start-game", "game-board", "game-message", "stock-pile", "stock-count",
    "top-discard", "draw-discard", "hand", "discard-card", "declare-win", "table-error",
  ].map((id) => [id, document.getElementById(id)]),
);

let socket;
let session = readSession();
let state;
let selectedCardId = null;
let reconnectTimer;

function readSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY));
  } catch {
    return null;
  }
}

function connect() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(`${protocol}//${location.host}/ws`);
  socket.addEventListener("open", () => {
    elements.connection.textContent = "متصل";
    elements.connection.classList.add("online");
    elements["create-room"].disabled = false;
    elements["join-room"].disabled = false;
    if (session?.roomCode && session?.playerId && session?.token) {
      send({
        type: "reconnect",
        roomCode: session.roomCode,
        playerId: session.playerId,
        token: session.token,
      });
    }
  });
  socket.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      showError("table-error", "وصل رد غير مفهوم من الخادم.");
      return;
    }
    handleServerMessage(message);
  });
  socket.addEventListener("close", () => {
    elements.connection.textContent = "انقطع الاتصال";
    elements.connection.classList.remove("online");
    elements["create-room"].disabled = true;
    elements["join-room"].disabled = true;
    reconnectTimer = window.setTimeout(connect, 2000);
  });
  socket.addEventListener("error", () => {
    elements.connection.textContent = "تعذّر الاتصال";
    elements.connection.classList.remove("online");
  });
}

function send(message) {
  if (socket?.readyState !== WebSocket.OPEN) {
    showError(state ? "table-error" : "lobby-error", "الاتصال غير متاح الآن. حاول بعد لحظات.");
    return;
  }
  socket.send(JSON.stringify(message));
}

function handleServerMessage(message) {
  if (message.type === "welcome") {
    session = {
      roomCode: message.roomCode,
      playerId: message.playerId,
      token: message.token,
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    elements.lobby.hidden = true;
    elements.table.hidden = false;
    elements["copy-code"].textContent = message.roomCode;
    clearErrors();
    return;
  }
  if (message.type === "state") {
    state = message;
    selectedCardId = null;
    render();
    return;
  }
  if (message.type === "left") {
    clearSession();
    state = null;
    showLobby();
    socket.close();
    return;
  }
  if (message.type === "error") {
    showError(state ? "table-error" : "lobby-error", message.message);
    if (message.code === "session_not_found" || message.code === "invalid_session") {
      clearSession();
      showLobby();
    }
  }
}

function showLobby() {
  state = null;
  elements.table.hidden = true;
  elements.lobby.hidden = false;
}

function clearSession() {
  session = null;
  localStorage.removeItem(SESSION_KEY);
}

function clearErrors() {
  elements["lobby-error"].textContent = "";
  elements["table-error"].textContent = "";
}

function showError(id, message) {
  elements[id].textContent = message;
}

function render() {
  if (!state || !session) return;
  elements["copy-code"].textContent = state.roomCode;
  elements.players.replaceChildren();

  for (const player of state.players) {
    const row = document.createElement("div");
    row.className = "player";
    if (state.game?.currentPlayerId === player.id && state.status === "playing") row.classList.add("active");
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    avatar.textContent = player.name.slice(0, 1);
    const name = document.createElement("span");
    name.className = "player-name";
    name.textContent = player.name + (player.id === session.playerId ? " (أنت)" : "");
    const note = document.createElement("span");
    note.className = "player-note";
    note.textContent = state.status === "waiting"
      ? (player.connected ? "جاهز" : "غير متصل")
      : `${player.cardCount} أوراق`;
    row.append(avatar, name, note);
    elements.players.append(row);
  }

  const waiting = state.status === "waiting";
  elements["lobby-waiting"].hidden = !waiting;
  elements["start-game"].hidden = !waiting || state.hostId !== session.playerId;
  elements["start-game"].disabled = state.players.length < 2;
  elements["game-board"].hidden = waiting;
  elements["table-error"].textContent = "";
  if (waiting) return;

  const game = state.game;
  const isMyTurn = game.currentPlayerId === session.playerId;
  const mustDraw = game.phase === "draw";
  const finished = state.status === "finished";
  const currentPlayer = state.players.find((player) => player.id === game.currentPlayerId);
  elements["stock-count"].textContent = `(${game.stockCount})`;
  elements["stock-pile"].disabled = !isMyTurn || !mustDraw || finished;
  elements["draw-discard"].hidden = !isMyTurn || !mustDraw || finished || !game.topDiscard;
  elements["discard-card"].hidden = !isMyTurn || mustDraw || finished;
  elements["discard-card"].disabled = !selectedCardId;
  elements["declare-win"].hidden = !isMyTurn || mustDraw || finished;
  elements["top-discard"].replaceChildren();
  if (game.topDiscard) elements["top-discard"].append(createCardFace(game.topDiscard));

  if (finished) {
    const winner = state.players.find((player) => player.id === game.winnerId);
    elements["game-message"].textContent = `انتهت الجولة! ${winner?.name ?? "أحد اللاعبين"} فاز بالرَمّي 🎉`;
  } else if (isMyTurn) {
    elements["game-message"].textContent = mustDraw
      ? "دورك: اسحب ورقة من الرزمة أو خذ الورقة الظاهرة."
      : "دورك: تخلّص من ورقة، أو أعلن الرَمّي إذا كانت أوراقك كلها مجموعات.";
  } else {
    elements["game-message"].textContent = `الدور الآن: ${currentPlayer?.name ?? "لاعب آخر"}`;
  }

  elements.hand.replaceChildren();
  for (const card of game.hand) {
    const button = createCardFace(card, true);
    button.className = `card ${SUITS[card.suit].color}`;
    button.type = "button";
    button.setAttribute("aria-pressed", String(card.id === selectedCardId));
    button.disabled = !isMyTurn || mustDraw || finished;
    button.addEventListener("click", () => {
      selectedCardId = selectedCardId === card.id ? null : card.id;
      render();
    });
    elements.hand.append(button);
  }
}

function createCardFace(card, button = false) {
  const element = document.createElement(button ? "button" : "div");
  element.className = `card-face ${SUITS[card.suit].color}`;
  const rank = document.createElement("span");
  rank.className = "card-rank";
  rank.textContent = RANKS[card.rank] ?? String(card.rank);
  const suit = document.createElement("span");
  suit.className = "card-suit";
  suit.textContent = SUITS[card.suit].symbol;
  element.append(rank, suit);
  return element;
}

elements["create-room"].addEventListener("click", () => {
  clearErrors();
  send({ type: "create_room", name: elements["player-name"].value });
});
elements["join-room"].addEventListener("click", () => {
  clearErrors();
  send({
    type: "join_room",
    name: elements["player-name"].value,
    roomCode: elements["room-code-input"].value,
  });
});
elements["room-code-input"].addEventListener("input", (event) => {
  event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
});
elements["copy-code"].addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(state.roomCode);
    elements["copy-code"].textContent = "تم النسخ ✓";
    window.setTimeout(() => {
      if (state) elements["copy-code"].textContent = state.roomCode;
    }, 1400);
  } catch {
    showError("table-error", "انسخ رمز الغرفة يدويًا.");
  }
});
elements["leave-room"].addEventListener("click", () => {
  send({ ...session, type: "leave" });
});
elements["start-game"].addEventListener("click", () => send({ ...session, type: "start" }));
elements["stock-pile"].addEventListener("click", () => send({ ...session, type: "draw", source: "stock" }));
elements["draw-discard"].addEventListener("click", () => send({ ...session, type: "draw", source: "discard" }));
elements["discard-card"].addEventListener("click", () => {
  if (selectedCardId) send({ ...session, type: "discard", cardId: selectedCardId });
});
elements["declare-win"].addEventListener("click", () => send({ ...session, type: "declare" }));

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/service-worker.js"));
}
connect();
