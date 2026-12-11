const crypto = require("node:crypto");
const http = require("node:http");
const path = require("node:path");
const { readFile } = require("node:fs/promises");
const { WebSocketServer, WebSocket } = require("ws");
const { canDeclare, createGame, shuffle } = require("./game");

const WEB_ROOT = path.resolve(__dirname, "../web");
const PORT = Number(process.env.PORT) || 3000;
const rooms = new Map();
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function sendError(socket, code, message) {
  send(socket, { type: "error", code, message });
}

function cleanName(value) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 20)
    : "";
}

function makeRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from(
      { length: 6 },
      () => alphabet[crypto.randomInt(alphabet.length)],
    ).join("");
  } while (rooms.has(code));
  return code;
}

function getRoomPlayer(room, playerId) {
  return room.players.find((player) => player.id === playerId);
}

function playerSnapshot(room, player) {
  const game = room.game;
  return {
    type: "state",
    roomCode: room.code,
    hostId: room.hostId,
    status: game?.status ?? "waiting",
    players: room.players.map((entry, index) => ({
      id: entry.id,
      name: entry.name,
      connected: entry.connected,
      cardCount: game ? game.hands[index].length : 0,
    })),
    game: game
      ? {
          turn: game.turn,
          phase: game.phase,
          currentPlayerId: room.players[game.turn].id,
          stockCount: game.drawPile.length,
          topDiscard: game.discardPile.at(-1),
          hand: game.hands[room.players.indexOf(player)],
          winnerId: game.winner,
        }
      : null,
  };
}

function broadcast(room) {
  for (const player of room.players) {
    if (player.connected) send(player.socket, playerSnapshot(room, player));
  }
}

function welcome(socket, room, player) {
  send(socket, {
    type: "welcome",
    roomCode: room.code,
    playerId: player.id,
    token: player.token,
  });
  broadcast(room);
}

function findSession(roomCode, playerId, token) {
  const room = rooms.get(roomCode);
  const player = room && getRoomPlayer(room, playerId);
  return player && player.token === token ? { room, player } : null;
}

function handleMessage(socket, message) {
  if (message.type === "create_room") {
    const name = cleanName(message.name);
    if (!name) return sendError(socket, "invalid_name", "اكتب اسمًا من 1 إلى 20 حرفًا.");

    const room = {
      code: makeRoomCode(),
      hostId: crypto.randomUUID(),
      players: [],
      game: null,
    };
    const player = {
      id: room.hostId,
      token: crypto.randomBytes(24).toString("hex"),
      name,
      socket,
      connected: true,
    };
    room.players.push(player);
    rooms.set(room.code, room);
    return welcome(socket, room, player);
  }

  if (message.type === "join_room") {
    const code = typeof message.roomCode === "string" ? message.roomCode.trim().toUpperCase() : "";
    const room = rooms.get(code);
    const name = cleanName(message.name);

    if (!name) return sendError(socket, "invalid_name", "اكتب اسمًا من 1 إلى 20 حرفًا.");
    if (!room) return sendError(socket, "room_not_found", "لم يتم العثور على الغرفة.");
    if (room.game || room.players.length >= 4) {
      return sendError(socket, "room_full", "الغرفة بدأت أو اكتمل عدد اللاعبين.");
    }

    const player = {
      id: crypto.randomUUID(),
      token: crypto.randomBytes(24).toString("hex"),
      name,
      socket,
      connected: true,
    };
    room.players.push(player);
    return welcome(socket, room, player);
  }

  if (message.type === "reconnect") {
    const session = findSession(message.roomCode, message.playerId, message.token);
    if (!session) return sendError(socket, "session_not_found", "انتهت الجلسة؛ أنشئ غرفة أو انضم من جديد.");
    session.player.socket = socket;
    session.player.connected = true;
    return welcome(socket, session.room, session.player);
  }

  const room = rooms.get(message.roomCode);
  const player = room && getRoomPlayer(room, message.playerId);
  if (!room || !player || player.socket !== socket) {
    return sendError(socket, "invalid_session", "الجلسة غير صالحة؛ اتصل من جديد.");
  }

  if (message.type === "leave") {
    if (room.game) {
      player.connected = false;
      broadcast(room);
    } else {
      room.players = room.players.filter((entry) => entry !== player);
      if (room.hostId === player.id) room.hostId = room.players[0]?.id ?? null;
      if (room.players.length === 0) rooms.delete(room.code);
      else broadcast(room);
    }
    send(socket, { type: "left" });
    return;
  }

  if (message.type === "start") {
    if (room.hostId !== player.id) return sendError(socket, "not_host", "فقط منشئ الغرفة يمكنه بدء اللعبة.");
    if (room.game) return sendError(socket, "already_started", "بدأت اللعبة بالفعل.");
    if (room.players.length < 2) return sendError(socket, "not_enough_players", "تحتاج اللعبة إلى لاعبين على الأقل.");
    room.game = createGame(room.players);
    return broadcast(room);
  }

  const game = room.game;
  if (!game || game.status !== "playing") {
    return sendError(socket, "game_not_started", "لم تبدأ اللعبة بعد.");
  }

  const playerIndex = room.players.indexOf(player);
  if (playerIndex !== game.turn) return sendError(socket, "not_your_turn", "انتظر دورك.");

  if (message.type === "draw") {
    if (game.phase !== "draw") return sendError(socket, "already_drew", "اسحب ورقة واحدة فقط في دورك.");
    if (message.source === "discard") {
      if (game.discardPile.length === 0) return sendError(socket, "empty_discard", "لا توجد ورقة ظاهرة للسحب.");
      game.hands[playerIndex].push(game.discardPile.pop());
    } else if (message.source === "stock") {
      if (game.drawPile.length === 0) {
        if (game.discardPile.length <= 1) return sendError(socket, "no_cards", "انتهت الأوراق المتاحة.");
        const topCard = game.discardPile.pop();
        game.drawPile = shuffle(game.discardPile);
        game.discardPile = [topCard];
      }
      game.hands[playerIndex].push(game.drawPile.pop());
    } else {
      return sendError(socket, "invalid_source", "اختر رزمة السحب أو الورقة الظاهرة.");
    }
    game.phase = "discard";
    return broadcast(room);
  }

  if (message.type === "discard") {
    if (game.phase !== "discard") return sendError(socket, "must_draw", "اسحب ورقة قبل التخلص من واحدة.");
    const hand = game.hands[playerIndex];
    const cardIndex = hand.findIndex((card) => card.id === message.cardId);
    if (cardIndex < 0) return sendError(socket, "card_not_in_hand", "هذه الورقة ليست في يدك.");
    game.discardPile.push(hand.splice(cardIndex, 1)[0]);
    game.turn = (game.turn + 1) % room.players.length;
    game.phase = "draw";
    return broadcast(room);
  }

  if (message.type === "declare") {
    if (game.phase !== "discard") return sendError(socket, "must_draw", "اسحب ورقة قبل إعلان الفوز.");
    if (!canDeclare(game.hands[playerIndex])) {
      return sendError(socket, "invalid_melds", "لم تكتمل يدك من مجموعات صحيحة بعد.");
    }
    game.status = "finished";
    game.winner = player.id;
    return broadcast(room);
  }

  sendError(socket, "unknown_action", "هذا الأمر غير معروف.");
}

function createAppServer() {
  const httpServer = http.createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/health") {
      response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      return response.end(JSON.stringify({ status: "ok" }));
    }

    const requestedPath = pathname === "/" ? "/index.html" : pathname;
    const filePath = path.resolve(WEB_ROOT, `.${decodeURIComponent(requestedPath)}`);
    if (filePath !== WEB_ROOT && !filePath.startsWith(`${WEB_ROOT}${path.sep}`)) {
      response.writeHead(403);
      return response.end("Forbidden");
    }

    try {
      const content = await readFile(filePath);
      response.writeHead(200, {
        "content-type": MIME_TYPES[path.extname(filePath)] ?? "application/octet-stream",
        "cache-control": filePath.endsWith("service-worker.js") ? "no-cache" : "public, max-age=3600",
      });
      response.end(content);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "EISDIR") {
        response.writeHead(404);
        return response.end("Not found");
      }
      response.writeHead(500);
      response.end("Server error");
    }
  });

  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  httpServer.on("upgrade", (request, socket, head) => {
    if (new URL(request.url, "http://localhost").pathname !== "/ws") {
      socket.destroy();
      return;
    }
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit("connection", webSocket);
    });
  });

  webSocketServer.on("connection", (socket) => {
    socket.on("message", (rawMessage) => {
      let message;
      try {
        message = JSON.parse(rawMessage.toString());
      } catch {
        sendError(socket, "invalid_json", "تعذر قراءة الطلب.");
        return;
      }
      if (!message || typeof message !== "object" || Array.isArray(message) || typeof message.type !== "string") {
        sendError(socket, "invalid_message", "الطلب غير صالح.");
        return;
      }
      handleMessage(socket, message);
    });

    socket.on("close", () => {
      for (const room of rooms.values()) {
        const player = room.players.find((entry) => entry.socket === socket);
        if (player) {
          player.connected = false;
          broadcast(room);
          break;
        }
      }
    });
  });

  return httpServer;
}

if (require.main === module) {
  const server = createAppServer();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`RamiDZ listening on port ${PORT}`);
  });
}

module.exports = { createAppServer };
