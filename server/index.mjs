import { WebSocketServer, WebSocket } from "ws";
import { pathToFileURL } from "node:url";

export function start(port = 8787, host = "127.0.0.1") {
  const rooms = new Map();
  const wss = new WebSocketServer({
    host,
    port,
    maxPayload: 50000,
    perMessageDeflate: false,
    clientTracking: true,
  });
  const send = (s, data) => {
    if (s?.readyState === WebSocket.OPEN) s.send(data);
  };
  wss.on("connection", (s) => {
    s.on("error", () => s.terminate());
    if (wss.clients.size > 128) return s.close(1013);
    s.alive = true;
    s.on("pong", () => {
      s.alive = true;
    });
    let room, side, hash;
    const joined = setTimeout(() => s.close(1008), 8000);
    let quota = 10;
    s.on("message", (buf, binary) => {
      if (binary || --quota < 0) return s.close(1008);
      const msg = buf.toString();
      if (!room) {
        if (!/^[01]\.[A-Za-z0-9_-]{43}$/.test(msg)) return s.close(1008);
        side = Number(msg[0]);
        hash = msg.slice(2);
        const pair = rooms.get(hash) ?? [null, null];
        if (pair[side]) return s.close(4001, "occupied");
        clearTimeout(joined);
        room = pair;
        rooms.set(hash, room);
        room[side] = s;
        send(s, "ready");
        if (room[1 - side]) room.forEach((other) => send(other, "pair"));
      } else {
        if (!/^s\.[a-zA-Z0-9_-]+$/.test(msg)) return s.close(1008);
        const dest = room[1 - side];
        if (dest?.bufferedAmount > 200000) return s.close(1008);
        send(dest, msg);
      }
    });
    s.on("close", () => {
      clearTimeout(joined);
      if (!room) return;
      room[side] = null;
      if (room[1 - side]) send(room[1 - side], "apart");
      else rooms.delete(hash);
    });
    s.refill = () => {
      quota = 10;
    };
  });
  const timer = setInterval(() => {
    for (const s of wss.clients) {
      if (!s.alive) {
        s.terminate();
        continue;
      }
      s.alive = false;
      s.refill();
      s.ping();
    }
  }, 20000);
  wss.on("close", () => clearInterval(timer));
  return wss;
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const server = start(
    Number(process.env.PORT ?? 8787),
    process.env.HOST ?? "127.0.0.1",
  );
  server.on("listening", () =>
    console.log("DiStrike • сигнализация", server.address()),
  );
}
