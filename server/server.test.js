const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { WebSocket } = require("ws");
const { createAppServer } = require("./server");

function createClient(url) {
  const socket = new WebSocket(url);
  socket.messages = [];
  socket.waiters = [];
  socket.on("message", (rawMessage) => {
    const message = JSON.parse(rawMessage.toString());
    socket.messages.push(message);
    for (const waiter of socket.waiters) {
      if (waiter.predicate(message)) {
        clearTimeout(waiter.timeout);
        socket.waiters.splice(socket.waiters.indexOf(waiter), 1);
        waiter.resolve(message);
        break;
      }
    }
  });
  return socket;
}

function waitFor(socket, predicate) {
  const existing = socket.messages.find(predicate);
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    const waiter = {
      predicate,
      resolve,
      timeout: setTimeout(() => {
        socket.waiters.splice(socket.waiters.indexOf(waiter), 1);
        reject(new Error("Timed out waiting for WebSocket message"));
      }, 2000),
    };
    socket.waiters.push(waiter);
  });
}

function send(socket, message) {
  socket.send(JSON.stringify(message));
}

test("HTTP serves the app and multiplayer turns are enforced", async (context) => {
  const server = createAppServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const clients = [];

  context.after(async () => {
    for (const client of clients) client.close();
    await new Promise((resolve) => server.close(resolve));
  });

  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });

  const first = createClient(`ws://127.0.0.1:${address.port}/ws`);
  const second = createClient(`ws://127.0.0.1:${address.port}/ws`);
  clients.push(first, second);
  await Promise.all([once(first, "open"), once(second, "open")]);

  send(first, { type: "create_room", name: "ليلى" });
  const hostWelcome = await waitFor(first, (message) => message.type === "welcome");
  const hostSession = {
    roomCode: hostWelcome.roomCode,
    playerId: hostWelcome.playerId,
    token: hostWelcome.token,
  };
  await waitFor(first, (message) => message.type === "state" && message.players.length === 1);

  send(second, { type: "join_room", roomCode: hostWelcome.roomCode, name: "سامي" });
  const guestWelcome = await waitFor(second, (message) => message.type === "welcome");
  const guestSession = {
    roomCode: guestWelcome.roomCode,
    playerId: guestWelcome.playerId,
    token: guestWelcome.token,
  };
  await waitFor(first, (message) => message.type === "state" && message.players.length === 2);

  send(first, { ...hostSession, type: "start" });
  const initialGame = await waitFor(first, (message) => message.type === "state" && message.status === "playing");
  assert.equal(initialGame.game.hand.length, 7);
  assert.equal(initialGame.game.currentPlayerId, hostSession.playerId);

  send(second, { ...guestSession, type: "draw", source: "stock" });
  const turnError = await waitFor(second, (message) => message.type === "error" && message.code === "not_your_turn");
  assert.equal(turnError.code, "not_your_turn");

  send(first, { ...hostSession, type: "draw", source: "discard" });
  const drawn = await waitFor(first, (message) => message.type === "state" && message.game?.phase === "discard");
  assert.equal(drawn.game.hand.length, 8);

  send(first, { ...hostSession, type: "discard", cardId: drawn.game.hand[0].id });
  const nextTurn = await waitFor(first, (message) => message.type === "state" && message.game?.currentPlayerId === guestSession.playerId);
  assert.equal(nextTurn.game.phase, "draw");
});
