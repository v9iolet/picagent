import { loadServerConfig } from "@picagent/core/config";

loadServerConfig();

// Keep the host alive until the queue consumers take over in ticket 05.
const idle = setInterval(() => {}, 60_000);
function shutdown() {
  clearInterval(idle);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
console.log("PicAgent worker ready (no queue consumers configured)");
