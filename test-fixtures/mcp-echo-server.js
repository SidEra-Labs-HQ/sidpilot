// A tiny stdio MCP server for tests: one "echo" tool. It refuses requests
// sent before notifications/initialized, like strict servers do.
let ready = false;
let buf = "";
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const msg = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (msg.method === "notifications/initialized") ready = true;
    else if (msg.method === "initialize")
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: msg.params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "echo", version: "1" },
        },
      });
    else if (!ready)
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32002, message: "not initialized" },
      });
    else if (msg.method === "tools/list")
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          tools: [
            {
              name: "echo",
              description: "Echo text",
              inputSchema: { type: "object" },
            },
          ],
        },
      });
    else if (msg.method === "tools/call")
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          content: [
            { type: "text", text: "echo: " + msg.params.arguments.text },
          ],
        },
      });
    else if (msg.method === "crash") process.exit(3);
  }
});
