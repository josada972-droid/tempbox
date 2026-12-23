// Entry point for the single-executable build. esbuild inlines the public/ files
// as strings (text loader), so the .exe needs nothing next to it at runtime.
import { spawn } from "node:child_process";
import { createAppServer } from "../server.mjs";
import indexHtml from "../public/index.html";
import styleCss from "../public/style.css";
import appJs from "../public/app.js";
import renderJs from "../public/render.js";

const assets = {
  "/index.html": indexHtml,
  "/style.css": styleCss,
  "/app.js": appJs,
  "/render.js": renderJs,
};

const noOpen = process.argv.slice(2).includes("--no-open");
const host = process.env.HOST || "127.0.0.1";
const basePort = Number(process.env.PORT) || 3000;
const MAX_ATTEMPTS = 10;

process.title = "TempBox";

function openBrowser(url) {
  const [command, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch {
    /* the URL is still printed in the console */
  }
}

function listen(port, attemptsLeft) {
  const server = createAppServer(assets);
  server.once("error", (err) => {
    if (err.code === "EADDRINUSE" && attemptsLeft > 0) {
      listen(port + 1, attemptsLeft - 1);
      return;
    }
    if (err.code === "EADDRINUSE") {
      console.error(`Ports ${basePort}-${port} are all in use. Set PORT to a free port and try again.`);
    } else {
      console.error(err);
    }
    process.exit(1);
  });
  server.listen(port, host, () => {
    const shown = host === "0.0.0.0" || host === "::" ? "localhost" : host;
    const url = `http://${shown}:${port}`;
    console.log(`TempBox is running at ${url}`);
    console.log("Keep this window open while you use it - closing it stops the app.");
    if (!noOpen) openBrowser(url);
  });
}

listen(basePort, MAX_ATTEMPTS);
