import { createServer } from "http";
import { config } from "./config";
import { handle } from "./http/routes";
import { warmCache } from "./rules/compiler";
import { llmStatus } from "./rules/compiler/llm";
import { startKeepAlive } from "./util/keepalive";

process.on("uncaughtException", (err) => console.error("[fatal] uncaught:", err));
process.on("unhandledRejection", (err) => console.error("[fatal] unhandled rejection:", err));

if (process.env.WARM_CACHE !== "false") warmCache();

const server = createServer((req, res) => {
  void handle(req, res);
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 30000;

server.listen(config.port, "0.0.0.0", () => {
  console.log(`night-watch listening on :${config.port} (LLM ${llmStatus()})`);
  startKeepAlive();
});

const shutdown = (signal: string) => {
  console.log(`[shutdown] ${signal} received`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
