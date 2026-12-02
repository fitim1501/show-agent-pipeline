import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { ApiError } from "./api-types.ts";
import type { RegisterRoute } from "./api-types.ts";
import { scan } from "./scan.ts";
import { registerSuggestions } from "./suggestions.ts";
import { registerTrace } from "./trace.ts";

const port = Number(process.env.PROCESS_PANEL_PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PROCESS_PANEL_PORT.");
const host = `127.0.0.1:${port}`;
const origin = `http://${host}`;
const dist = new URL("../../dist/", import.meta.url);
const index = await readFile(new URL("index.html", dist)).catch(() => {
  process.stderr.write("Build Process Panel with npm run build before starting it.\n");
  process.exit(1);
});
const scans = new Map<string, Awaited<ReturnType<typeof scan>>>();
const routes = new Map<string, Parameters<RegisterRoute>[1]>();
const register: RegisterRoute = (path, handler) => {
  routes.set(`/api/${path}`, handler);
};

register("scan", async ({ body }) => {
  const result = await scan(body);
  scans.set(result.map.scanId, result);
  if (scans.size > 4) scans.delete(scans.keys().next().value!);
  return result.map;
});

register("source", ({ body, map }) => {
  const path = (body as { path?: unknown } | null)?.path;
  const text = typeof path === "string" && map ? scans.get(map.scanId)?.sources.get(path) : undefined;
  if (text === undefined) throw new ApiError(404, "This source is unavailable. Scan the repository again.");
  return { text };
});
registerTrace(register);
registerSuggestions(register);

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "Expected a JSON request.");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 256 * 1024) throw new ApiError(413, "Request exceeds 256 KiB.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "Invalid JSON request.");
  }
}

function sendJson(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

createServer(async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  try {
    if (request.headers.host !== host) throw new ApiError(403, "Open the app using its printed local address.");
    const url = request.url ?? "";
    const route = routes.get(url);
    if (route && request.method === "POST") {
      if (request.headers.origin !== origin) throw new ApiError(403, "Request must originate from Process Panel.");
      const body = await readJson(request);
      const scanId = (body as { scanId?: unknown } | null)?.scanId;
      const map = typeof scanId === "string" ? scans.get(scanId)?.map : undefined;
      sendJson(response, 200, await route({ body, map }));
      return;
    }
    if (request.method === "GET" && url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(index);
      return;
    }
    const asset = request.method === "GET" && url.match(/^\/assets\/[a-zA-Z\d_-]+\.(js|css)$/);
    if (asset) {
      const body = await readFile(new URL(url.slice(1), dist)).catch(() => {
        throw new ApiError(404, "Asset unavailable.");
      });
      response.writeHead(200, { "Content-Type": asset[1] === "css" ? "text/css" : "text/javascript" });
      response.end(body);
      return;
    }
    throw new ApiError(404, "Page unavailable.");
  } catch (error) {
    if (error instanceof ApiError) sendJson(response, error.status, { error: error.message });
    else {
      console.error(error);
      sendJson(response, 500, { error: "Process Panel could not complete the request." });
    }
  }
}).listen(port, "127.0.0.1", () => console.log(`Process Panel is available at ${origin}`));
