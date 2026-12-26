import http from "node:http";
import type { AddressInfo, Socket } from "node:net";

/**
 * A reverse proxy between the browser and the app, so that tests can break the
 * network for real, or send chosen prices over a genuine SSE connection.
 */
export class Gateway {
  private mode: "up" | "dropped" | "unavailable" = "up";
  private manual = false;
  private streams = new Set<http.ServerResponse>();
  private sockets = new Set<Socket>();
  private server: http.Server;
  url = "";
  /** Price stream requests that failed because of an outage. */
  refusedStreams = 0;

  constructor(private target: string) {
    this.server = http.createServer((req, res) => this.handle(req, res));
    this.server.on("connection", (socket) => {
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
    });
  }

  async start() {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop() {
    this.closeSockets();
    await new Promise((resolve) => this.server.close(resolve));
  }

  /** Cuts every open connection, and new ones as soon as they send a request. */
  drop() {
    this.mode = "dropped";
    this.closeSockets();
  }

  /** Cuts every open connection and answers new requests with 503. */
  unavailable() {
    this.mode = "unavailable";
    this.closeSockets();
  }

  restore() {
    this.mode = "up";
  }

  /** From now on, new price streams carry only what `sendPrice` sends. */
  takeOverStream() {
    this.manual = true;
  }

  get streamCount() {
    return this.streams.size;
  }

  sendPrice(ticker: string, price: number, previous: number) {
    const change = price - previous;
    const update = {
      ticker,
      price,
      previous_price: previous,
      timestamp: Date.now() / 1000,
      change,
      change_percent: (change / previous) * 100,
      direction: change > 0 ? "up" : change < 0 ? "down" : "flat",
      previous_close: previous,
      day_change: change,
      day_change_percent: (change / previous) * 100,
    };
    for (const stream of this.streams) stream.write(`data: ${JSON.stringify({ [ticker]: update })}\n\n`);
  }

  private closeSockets() {
    for (const socket of this.sockets) socket.destroy();
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse) {
    if (this.mode !== "up" && req.url === "/api/stream/prices") this.refusedStreams++;
    if (this.mode === "dropped") {
      req.socket.destroy();
      return;
    }
    if (this.mode === "unavailable") {
      res.writeHead(503, { "Content-Type": "application/json" }).end('{"detail": "Unavailable"}');
      return;
    }
    if (this.manual && req.url === "/api/stream/prices") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.write("retry: 1000\n\n");
      this.streams.add(res);
      res.on("close", () => this.streams.delete(res));
      return;
    }
    const target = new URL(req.url ?? "/", this.target);
    const upstream = http.request(
      target,
      { method: req.method, headers: { ...req.headers, host: target.host }, agent: false },
      (reply) => {
        res.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.on("error", () => res.destroy());
        reply.pipe(res);
      },
    );
    upstream.on("error", () => res.destroy());
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  }
}
