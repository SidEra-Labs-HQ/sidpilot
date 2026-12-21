// MCP client: talks to local stdio MCP servers the person adds in Settings.
// A tool runs only after the person approves it in a SidPilot dialog, unless
// they marked that tool "run without asking". Arguments that look like
// secrets are refused. Servers and those marks are kept in mcp-servers.json
// in the user data folder.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { secretIn } = require("./commands");

const SERVERS_FILE = "mcp-servers.json";
const CALL_TIMEOUT = 30000;
const START_TIMEOUT = 15000;
const MAX_LINE = 4 * 1024 * 1024;
const PROTOCOL = "2025-06-18";

function serversPath(userData) {
  return path.join(userData, SERVERS_FILE);
}

// Settings send { name, command, args }. Keep only well-formed entries.
function cleanServers(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const s of list.slice(0, 20)) {
    if (!s || typeof s.name !== "string" || typeof s.command !== "string")
      continue;
    const name = s.name.trim().slice(0, 40);
    const command = s.command.trim();
    const args = Array.isArray(s.args)
      ? s.args.filter((a) => typeof a === "string").slice(0, 40)
      : [];
    if (!name || !command || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, command, args });
  }
  return out;
}

function loadFile(userData, read = fs.readFileSync) {
  try {
    const data = JSON.parse(read(serversPath(userData), "utf8"));
    return {
      servers: cleanServers(data?.servers),
      safe: Array.isArray(data?.safe)
        ? data.safe.filter((k) => typeof k === "string")
        : [],
    };
  } catch {
    return { servers: [], safe: [] };
  }
}
const loadServers = (userData, read) => loadFile(userData, read).servers;

function saveServers(userData, servers, write = fs.writeFileSync, safe = []) {
  write(
    serversPath(userData),
    JSON.stringify({ servers, safe }, null, 2),
    "utf8",
  );
}

// npx, uvx and other launchers are .cmd files on Windows, which Node can't
// start without a shell. Run those through cmd.exe; the command and its
// arguments come from Settings, never from a model or a tool result.
function launch(command, args, platform = process.platform) {
  if (platform === "win32" && !/\.(?:exe|com)$/i.test(command))
    return {
      file: process.env.ComSpec || "cmd.exe",
      args: ["/d", "/s", "/c", command, ...args],
    };
  return { file: command, args };
}

class MCPClient {
  constructor({
    userData,
    run = spawn,
    write = fs.writeFileSync,
    read = fs.readFileSync,
    approve = async () => false,
    platform = process.platform,
  }) {
    Object.assign(this, { userData, run, write, approve, platform });
    const data = loadFile(userData, read);
    this.servers = data.servers;
    this.toolSafe = new Set(data.safe);
    this.clients = new Map(); // name => { proc, id, pending, initialized }
  }

  save() {
    saveServers(this.userData, this.servers, this.write, [...this.toolSafe]);
  }

  async list() {
    const out = [];
    for (const s of this.servers) {
      const client = await this.getClient(s);
      let tools = [];
      let error = null;
      if (client.initialized) {
        try {
          tools = await this.listTools(client);
        } catch (e) {
          error = e.message;
        }
      } else error = client.error || "Couldn’t start the server.";
      out.push({
        name: s.name,
        command: s.command,
        args: s.args,
        error,
        tools: tools.map((t) => ({
          ...t,
          server: s.name,
          safe: this.toolSafe.has(`${s.name}:${t.name}`),
        })),
      });
    }
    return out;
  }

  async getClient(s) {
    const known = this.clients.get(s.name);
    if (known?.proc && known.initialized) return known;
    if (known) this.drop(s.name);
    const client = {
      proc: null,
      id: 0,
      pending: new Map(),
      initialized: false,
      error: null,
    };
    this.clients.set(s.name, client);
    const failAll = (message) => {
      for (const entry of client.pending.values()) entry.reject(Error(message));
      client.pending.clear();
    };
    try {
      const { file, args } = launch(s.command, s.args || [], this.platform);
      client.proc = this.run(file, args, {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      // A missing command reports "error" instead of throwing. Without a
      // listener it would end the whole app.
      client.proc.on("error", (e) => {
        client.error = "Couldn’t start the server: " + e.message;
        client.proc = null;
        client.initialized = false;
        failAll(client.error);
      });
      client.proc.on("exit", () => {
        client.proc = null;
        client.initialized = false;
        failAll("The MCP server stopped.");
      });
      client.proc.stdin.on("error", () => {});
      client.proc.stderr.on("data", () => {});
      let buf = "";
      client.proc.stdout.on("data", (d) => {
        buf += d.toString();
        if (buf.length > MAX_LINE) {
          buf = "";
          return this.drop(s.name);
        }
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line) this.handleMessage(client, line);
        }
      });
      await this.sendRequest(
        client,
        "initialize",
        {
          protocolVersion: PROTOCOL,
          capabilities: {},
          clientInfo: { name: "sidpilot", version: "1.0.0" },
        },
        START_TIMEOUT,
      );
      // Required by the protocol before any other request.
      this.notify(client, "notifications/initialized");
      client.initialized = true;
    } catch (e) {
      client.error ??= e.message;
      client.initialized = false;
      try {
        client.proc?.kill();
      } catch {}
    }
    return client;
  }

  handleMessage(client, line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg?.id === undefined || msg.id === null) return;
    const entry = client.pending.get(msg.id);
    if (!entry) return;
    client.pending.delete(msg.id);
    if (msg.error)
      entry.reject(Error(String(msg.error.message || "MCP error")));
    else entry.resolve(msg.result);
  }

  notify(client, method, params) {
    try {
      client.proc?.stdin.write(
        JSON.stringify({
          jsonrpc: "2.0",
          method,
          ...(params ? { params } : {}),
        }) + "\n",
      );
    } catch {}
  }

  sendRequest(client, method, params, timeoutMs = CALL_TIMEOUT) {
    return new Promise((resolve, reject) => {
      if (!client.proc || client.proc.stdin.destroyed) {
        reject(Error(client.error || "MCP server not running"));
        return;
      }
      const id = ++client.id;
      const msg = { jsonrpc: "2.0", id, method, ...(params ? { params } : {}) };
      const timer = setTimeout(() => {
        client.pending.delete(id);
        reject(Error("MCP request timed out"));
      }, timeoutMs);
      client.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      try {
        client.proc.stdin.write(JSON.stringify(msg) + "\n");
      } catch {
        client.pending.delete(id);
        clearTimeout(timer);
        reject(Error("MCP server not running"));
      }
    });
  }

  async listTools(client) {
    const result = await this.sendRequest(client, "tools/list", {});
    return (Array.isArray(result?.tools) ? result.tools : [])
      .filter((t) => t && typeof t.name === "string")
      .map((t) => ({
        name: t.name,
        description: String(t.description || "").slice(0, 500),
        inputSchema: t.inputSchema || null,
      }));
  }

  // Run a tool. Unless it is marked safe, the person approves this exact
  // call first. A model or a tool result cannot approve it.
  async call(serverName, toolName, args, { signal } = {}) {
    const cleanArgs = {};
    const scan = (value) => {
      if (typeof value === "string") {
        const kind = secretIn(value);
        if (kind)
          throw Error(`SidPilot won’t pass ${kind} to MCP tool ${toolName}.`);
      } else if (value && typeof value === "object")
        Object.values(value).forEach(scan);
    };
    for (const [k, v] of Object.entries(args || {})) {
      scan(v);
      cleanArgs[k] = v;
    }
    const server = this.servers.find((s) => s.name === serverName);
    if (!server) throw Error(`MCP server ${serverName} not found.`);
    const key = `${serverName}:${toolName}`;
    if (!this.toolSafe.has(key)) {
      const ok = await this.approve({
        server: serverName,
        tool: toolName,
        args: cleanArgs,
      });
      if (ok !== true) throw Error("Action cancelled");
    }
    signal?.throwIfAborted();
    const client = await this.getClient(server);
    if (!client.initialized)
      throw Error(client.error || `MCP server ${serverName} didn’t start.`);
    signal?.throwIfAborted();
    return this.sendRequest(client, "tools/call", {
      name: toolName,
      arguments: cleanArgs,
    });
  }

  markSafe(serverName, toolName, safe) {
    if (!this.servers.some((s) => s.name === serverName))
      throw Error(`MCP server ${serverName} not found.`);
    const key = `${serverName}:${toolName}`;
    if (safe) this.toolSafe.add(key);
    else this.toolSafe.delete(key);
    this.save();
    return this.toolSafe.has(key);
  }

  configure(servers) {
    const next = cleanServers(servers);
    const names = new Set(next.map((s) => s.name));
    for (const old of this.servers) {
      const now = next.find((s) => s.name === old.name);
      // A removed or changed server stops; its marks go with it.
      if (!now || JSON.stringify(now) !== JSON.stringify(old)) {
        this.drop(old.name);
        for (const key of [...this.toolSafe])
          if (key.startsWith(old.name + ":")) this.toolSafe.delete(key);
      }
    }
    for (const key of [...this.toolSafe])
      if (!names.has(key.split(":")[0])) this.toolSafe.delete(key);
    this.servers = next;
    this.save();
    return this.servers;
  }

  drop(name) {
    const client = this.clients.get(name);
    this.clients.delete(name);
    try {
      client?.proc?.kill();
    } catch {}
  }

  stop() {
    for (const name of [...this.clients.keys()]) this.drop(name);
  }
}

function makeMCP(userData, options = {}) {
  return new MCPClient({ userData, ...options });
}
module.exports = {
  makeMCP,
  MCPClient,
  loadServers,
  saveServers,
  cleanServers,
  launch,
};
