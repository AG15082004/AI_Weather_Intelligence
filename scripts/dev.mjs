#!/usr/bin/env node
/**
 * Starts every service defined in services.yaml and streams their output
 * with a colored prefix. Ctrl+C (or any service crashing) stops them all.
 */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const configPath = path.join(root, "services.yaml");
const isWindows = process.platform === "win32";

const COLORS = {
  red: 31, green: 32, yellow: 33, blue: 34, magenta: 35, cyan: 36, gray: 90,
};
const paint = (color, text) => `\x1b[${COLORS[color] ?? 37}m${text}\x1b[0m`;

const config = parse(readFileSync(configPath, "utf8"));
const services = Object.entries(config?.services ?? {}).filter(
  ([, svc]) => svc && svc.enabled !== false,
);

if (services.length === 0) {
  console.error("No services defined in services.yaml");
  process.exit(1);
}

const width = Math.max(...services.map(([name]) => name.length));
const children = new Map();
let shuttingDown = false;

function log(name, color, line) {
  process.stdout.write(`${paint(color, `[${name.padEnd(width)}]`)} ${line}\n`);
}

function resolveCommand(command) {
  if (typeof command === "string") return command;
  return (isWindows ? command.windows : command.default) ?? command.default;
}

function pipeLines(stream, name, color) {
  let buffer = "";
  stream.on("data", (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) log(name, color, line);
  });
  stream.on("end", () => buffer && log(name, color, buffer));
}

async function waitFor(url, name, color, timeoutMs = 120_000) {
  log(name, color, paint("gray", `waiting for ${url} ...`));
  const deadline = Date.now() + timeoutMs;
  while (!shuttingDown && Date.now() < deadline) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(2000) });
      return true; // any HTTP response means the server is up
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  if (!shuttingDown) {
    log(name, color, paint("yellow", `${url} not reachable after ${timeoutMs / 1000}s, starting anyway`));
  }
  return !shuttingDown;
}

async function start(name, svc) {
  const color = svc.color ?? "gray";
  const cwd = path.resolve(root, svc.cwd ?? ".");
  const command = resolveCommand(svc.command);

  if (!command) throw new Error(`Service "${name}" has no command for this platform`);
  if (!existsSync(cwd)) throw new Error(`Service "${name}": directory not found: ${cwd}`);

  if (svc.wait_for && !(await waitFor(svc.wait_for, name, color))) return;

  log(name, color, paint("gray", `$ ${command}  (in ${path.relative(root, cwd) || "."})`));

  const child = spawn(command, {
    cwd,
    shell: true,
    env: { ...process.env, ...(svc.env ?? {}) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.set(name, child);
  pipeLines(child.stdout, name, color);
  pipeLines(child.stderr, name, color);

  child.on("exit", (code, signal) => {
    children.delete(name);
    if (shuttingDown) return;
    log(name, color, paint("red", `exited (${signal ?? `code ${code}`}), stopping all services`));
    shutdown(code || 1);
  });
}

function kill(child) {
  if (child.exitCode !== null) return;
  if (isWindows) {
    // shell:true wraps the process in cmd.exe; kill the whole tree.
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(paint("gray", "\nStopping services..."));
  for (const child of children.values()) kill(child);
  setTimeout(() => process.exit(exitCode), 500);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

console.log(paint("gray", `Starting ${services.length} service(s) from services.yaml: ${services.map(([n]) => n).join(", ")}\n`));
for (const [name, svc] of services) {
  start(name, svc).catch((err) => {
    console.error(paint("red", err.message));
    shutdown(1);
  });
}
