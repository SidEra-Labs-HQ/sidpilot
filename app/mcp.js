// MCP client: connect to local stdio MCP servers and expose their tools.
// Every tool call goes through review unless the user marks that tool as safe.
// Never pass API keys in arguments or logs.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { secretIn } = require("./commands");

const SERVERS_FILE = "mcp-servers.json";
const CALL_TIMEOUT = 30000;

function serversPath(userData) {
  return path.join(userData, SERVERS_FILE);
}

function loadServers(userData, read = fs.readFileSync) {
  try {
    const data = JSON.parse(read(serversPath(userData), "utf8"));
    if (data && typeof data === "object" && Array.isArray(data.servers))
      return data.servers.filter(
        (s) => s && typeof s.name === "string" && typeof s.command === "string",
      );
  } catch {
    // No file or invalid JSON: start fresh.
  }
  return [];
}

function saveServers(userData, servers, write = fs.writeFileSync) {
  write(serversPath(userData), JSON.stringify({ servers }, null, 2), "utf8");
}

class MCPClient {
  constructor({ userData, run = spawn, write = fs.writeFileSync }) {
    this.userData = userData;
    this.run = run;
    this.write = write;
    this.servers = loadServers(userData);
    this.clients = new Map(); // name => { proc, id, pending, initialized }
    this.toolSafe = new Set(); // tool names marked safe by user
  }

  // List all configured servers and their tools.
  async list() {
    const out = [];
    for (const s of this.servers) {
      const client = await this.getClient(s);
      let tools = [];
      if (client && client.initialized) {
        try {
          tools = await this.listTools(client);
        } catch {
          tools = [];
        }
      }
      out.push({
        name: s.name,
        command: s.command,
        args: s.args,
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
    if (this.clients.has(s.name)) return this.clients.get(s.name);
    const client = {
      proc: null,
      id: 0,
      pending: new Map(),
      initialized: false,
    };
    try {
      client.proc = this.run(s.command, s.args || [], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      let buf = "";
      client.proc.stdout.on("data", (d) => {
        buf += d.toString();
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 1);
          this.handleMessage(client, line);
        }
      });
      client.proc.stderr.on("data", () => {});
      client.proc.on("exit", () => {
        client.proc = null;
        for (const [, rej] of client.pending.values())
          rej(Error("server exited"));
        client.pending.clear();
      });
      // Initialize
      await this.sendRequest(client, "initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "sidpilot", version: "1.0.0" },
      });
      client.initialized = true;
    } catch (e) {
      client.initialized = false;
      if (client.proc) {
        try {
          client.proc.kill();
        } catch {}
      }
    }
    this.clients.set(s.name, client);
    return client;
  }

  handleMessage(client, line) {
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && msg.id !== null) {
        const entry = client.pending.get(msg.id);
        if (entry) {
          client.pending.delete(msg.id);
          if (msg.error) entry.reject(Error(msg.error.message || "MCP error"));
          else entry.resolve(msg.result);
        }
      }
    } catch {
      // Ignore unparseable messages.
    }
  }

  sendRequest(client, method, params, timeoutMs = CALL_TIMEOUT) {
    return new Promise((resolve, reject) => {
      if (!client.proc || client.proc.stdin.closed) {
        reject(Error("MCP server not running"));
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
    return (result.tools || []).map((t) => ({
      name: t.name,
      description: t.description || "",
    }));
  }

  // Call a tool. The caller must have obtained approval first unless the tool
  // is marked safe. Sanitizes arguments: never passes secrets.
  async call(serverName, toolName, args) {
    // Sanitize arguments first: never pass secrets, even to safe tools.
    const cleanArgs = {};
    for (const [k, v] of Object.entries(args || {})) {
      if (typeof v === "string") {
        const kind = secretIn(v);
        if (kind)
          throw Error(`SidPilot won’t pass ${kind} to MCP tool ${toolName}.`);
        cleanArgs[k] = v;
      } else {
        cleanArgs[k] = v;
      }
    }
    const key = `${serverName}:${toolName}`;
    if (!this.toolSafe.has(key)) {
      throw Error(`MCP tool ${toolName} on ${serverName} is not marked safe.`);
    }
    const server = this.servers.find((s) => s.name === serverName);
    if (!server) throw Error(`MCP server ${serverName} not found.`);
    const client = await this.getClient(server);
    if (!client || !client.initialized)
      throw Error(`MCP server ${serverName} not initialized.`);
    return this.sendRequest(client, "tools/call", {
      name: toolName,
      arguments: cleanArgs,
    });
  }

  // Mark a tool as safe (no review required for future calls).
  markSafe(serverName, toolName, safe) {
    const key = `${serverName}:${toolName}`;
    if (safe) this.toolSafe.add(key);
    else this.toolSafe.delete(key);
    return this.toolSafe.has(key);
  }

  // Configure servers (add/remove/replace).
  configure(servers) {
    this.servers = servers;
    saveServers(this.userData, servers, this.write);
    for (const [name, client] of this.clients) {
      if (!servers.find((s) => s.name === name)) {
        try {
          client.proc.kill();
        } catch {}
        this.clients.delete(name);
      }
    }
  }

  stop() {
    for (const client of this.clients.values()) {
      try {
        client.proc.kill();
      } catch {}
    }
    this.clients.clear();
  }
}

function makeMCP(userData) {
  return new MCPClient({ userData });
}
module.exports = { makeMCP, MCPClient, loadServers, saveServers };
