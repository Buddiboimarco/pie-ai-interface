const http = require("node:http");

const PORT = Number(process.env.PORT || 3000);
const ANAM_API_KEY = process.env.ANAM_API_KEY;
const PERSONA_ID = "b8a075e4-06bc-40d9-9975-78b03800b493";
const ALLOWED_ORIGIN = "https://shyann12.onrender.com";
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 12;
const requests = new Map();

function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(body));
}

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && origin !== ALLOWED_ORIGIN) return false;
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "600");
  return true;
}

function rateLimited(req) {
  const forwarded = req.headers["x-forwarded-for"];
  const ip = (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : "") || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const entry = requests.get(ip);
  if (!entry || now - entry.startedAt >= WINDOW_MS) {
    requests.set(ip, { startedAt: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_REQUESTS_PER_WINDOW;
}

const server = http.createServer(async (req, res) => {
  if (!cors(req, res)) return sendJson(res, 403, { error: "Origin not allowed" });

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url || "/", "http://localhost");

  if (req.method === "GET" && url.pathname === "/health") {
    return sendJson(res, 200, { ok: true, service: "shyann12-anam-session-api" });
  }

  if (req.method !== "POST" || url.pathname !== "/api/session-token") {
    return sendJson(res, 404, { error: "Not found" });
  }

  if (rateLimited(req)) {
    return sendJson(res, 429, { error: "Too many session requests. Please wait a moment and try again." });
  }

  if (!ANAM_API_KEY) {
    return sendJson(res, 503, { error: "The avatar service is not configured yet." });
  }

  try {
    const upstream = await fetch("https://api.anam.ai/v1/auth/session-token", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${ANAM_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ personaConfig: { personaId: PERSONA_ID } }),
      signal: AbortSignal.timeout(15_000),
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok || typeof data.sessionToken !== "string") {
      console.error("Anam session-token request failed with status:", upstream.status);
      return sendJson(res, 502, { error: "Could not start the avatar session. Please try again." });
    }

    return sendJson(res, 200, { sessionToken: data.sessionToken });
  } catch (error) {
    console.error("Session-token request error:", error.name || "Error");
    return sendJson(res, 502, { error: "The avatar service could not be reached. Please try again." });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Shyann Anam session API listening on port ${PORT}`);
});
