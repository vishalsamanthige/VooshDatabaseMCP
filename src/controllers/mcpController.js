const { handleMessage } = require("../services/bridgeService");
const { ALLOWED_ORIGINS } = require("../config");

// Stateless MCP over Streamable HTTP. Speaks 2026-07-28 (no handshake) and
// the older initialize-based versions, so clients on either side connect.
const SUPPORTED = ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"];

const ctx = {
  supportedVersions: SUPPORTED,
  serverInfo: { name: "voosh-db-mcp", version: "1.0.0" },
};

const fail = (res, status, code, message, data) =>
  res.status(status).json({
    jsonrpc: "2.0",
    id: null,
    error: { code, message, ...(data !== undefined && { data }) },
  });

// Returns true when it already sent an error response. Deliberately lenient:
// only origin and a known-bad version header are refused. Missing
// MCP-Protocol-Version means an older client (spec default 2025-03-26).
function rejectInvalid(req, res) {
  const origin = req.get("origin");
  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    fail(res, 403, -32000, "Forbidden: origin not allowed");
    return true;
  }
  const header = req.get("mcp-protocol-version");
  if (header && !SUPPORTED.includes(header)) {
    fail(res, 400, -32022, "Unsupported protocol version", {
      supported: SUPPORTED,
      requested: header,
    });
    return true;
  }
  return false;
}

// POST /mcp
async function handlePost(req, res) {
  const message = req.body;
  if (!message || Array.isArray(message) || message.jsonrpc !== "2.0" || !message.method) {
    return fail(res, 400, -32600, "Invalid Request: expected a single JSON-RPC message");
  }
  if (rejectInvalid(req, res)) return;

  const response = await handleMessage(message, ctx);
  if (!response) return res.status(202).end();
  // 404 for unknown methods is a 2026-07-28 rule only: older clients read 404
  // as "session expired" and drop the connection.
  const notFound =
    response.error?.code === -32601 && req.get("mcp-protocol-version") === SUPPORTED[0];
  return res.status(notFound ? 404 : 200).json(response);
}

// GET / DELETE /mcp — no server->client stream and no session to terminate.
function methodNotAllowed(req, res) {
  res.set("Allow", "POST");
  fail(res, 405, -32000, "Method not allowed in stateless mode");
}

module.exports = { handlePost, methodNotAllowed };
