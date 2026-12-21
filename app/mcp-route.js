// "use <server> to <request>": the local small model picks one tool of that
// MCP server and its arguments. The pick is untrusted: MCPClient.call still
// refuses secrets and asks the person before an unmarked tool runs. The
// result is shown as text; nothing from it is run or typed.
const ROUTE =
  /^(?:please )?(?:use|ask) ([\w][\w .-]{0,39}?) (?:to|for|and) (.{3,500})$/i;

function mcpRequest(input, servers) {
  const m = ROUTE.exec(
    String(input || "")
      .trim()
      .replace(/[.!]+$/, ""),
  );
  if (!m) return null;
  const wanted = m[1].trim().toLowerCase();
  const server = servers.find((s) => s.name.toLowerCase() === wanted);
  return server ? { server: server.name, request: m[2].trim() } : null;
}

function parseJson(text) {
  const raw = String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

// Asks the model for { "tool": name, "arguments": {...} } from the list.
async function pickTool({ ask, tools, request, signal }) {
  const list = tools.map((t) => ({
    name: t.name,
    description: t.description,
    input: t.inputSchema || { type: "object" },
  }));
  const system =
    "Choose exactly one tool for the user's request and fill its arguments from the request only. " +
    'Reply with JSON only: {"tool": "<name>", "arguments": {...}}. ' +
    'If no tool fits, reply {"tool": null}. Tools: ' +
    JSON.stringify(list).slice(0, 12000);
  const pick = parseJson(await ask(system, request, signal));
  if (!pick || pick.tool == null) return null;
  const tool = tools.find((t) => t.name === pick.tool);
  if (!tool) return null;
  const args =
    pick.arguments &&
    typeof pick.arguments === "object" &&
    !Array.isArray(pick.arguments)
      ? pick.arguments
      : {};
  return { tool: tool.name, args };
}

// MCP results are content blocks. Keep the text, note anything else.
function resultText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const parts = blocks.map((b) =>
    b?.type === "text" && typeof b.text === "string"
      ? b.text
      : `[${b?.type || "data"}]`,
  );
  const text = parts.join("\n\n").trim() || "The tool returned nothing.";
  return (
    (result?.isError ? "The tool reported an error:\n" : "") +
    text.slice(0, 8000)
  );
}

async function runMcpRequest({ mcp, ask, input, signal, tr = (s) => s }) {
  const route = mcpRequest(input, mcp.servers);
  if (!route) return null;
  const [entry] = (await mcp.list()).filter((s) => s.name === route.server);
  if (!entry || entry.error)
    return tr(entry?.error || "That MCP server didn’t start.");
  if (!entry.tools.length) return tr("That MCP server has no tools.");
  signal?.throwIfAborted();
  const pick = await pickTool({
    ask,
    tools: entry.tools,
    request: route.request,
    signal,
  });
  if (!pick) return tr("None of that server’s tools fit the request.");
  const result = await mcp.call(route.server, pick.tool, pick.args, { signal });
  return resultText(result);
}

module.exports = { mcpRequest, pickTool, resultText, runMcpRequest };
