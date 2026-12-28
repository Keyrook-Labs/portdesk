// Serve PortDesk and HarborQuote for a local check, as "Two linked sites" in the skill's
// references/linking.md asks: two ports and two host names, so the runtime's key cookie
// for one site never reaches the other.
//   PortDesk     http://127.0.0.1:8080/   (calls http://localhost:8081/harborquote)
//   HarborQuote  http://localhost:8081/
// Both bind to 127.0.0.1 with the official serve_site.mjs (vendor/), which sends the CORS
// header on the public files and never blocks framing of bridge/. Stop with Ctrl+C.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = path.join(ROOT, "vendor", "agentify-website", "scripts", "serve_site.mjs");
const sites = [
  { folder: "site", port: process.env.PORTDESK_PORT || "8080", openAs: "127.0.0.1" },
  { folder: "peer", port: process.env.HARBORQUOTE_PORT || "8081", openAs: "localhost" },
];
const children = sites.map(site => spawn(process.execPath, [SERVER, path.join(ROOT, site.folder), "--port", site.port, "--open-as", site.openAs], { stdio: "inherit" }));
const stop = () => {
  for (const child of children) {
    child.kill("SIGTERM");
  }
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const child of children) {
  child.on("exit", code => {
    if (code) {
      stop();
      process.exitCode = code;
    }
  });
}
