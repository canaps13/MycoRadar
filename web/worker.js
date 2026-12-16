const publicRoutes = new Set([
  "/health",
  "/v1/regions",
  "/v1/cells",
  "/v1/species",
  "/v1/metadata",
  "/v1/exploration",
  "/v1/environment",
]);

function unavailable(reason, status = 503) {
  return Response.json(
    { status: "unavailable", reason },
    {
      status,
      headers: {
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    },
  );
}

async function proxy(request, env, url) {
  const origin = env.MYCORADAR_API_ORIGIN;
  const key = env.MYCORADAR_ORIGIN_KEY;
  if (!origin || !key) return unavailable("backend_not_deployed");
  // Only an explicitly configured Railway service may receive the server key.
  if (
    !/^https:\/\/[a-z0-9-]+\.up\.railway\.app$/.test(origin) ||
    !/^[a-f0-9]{64}$/.test(key)
  ) {
    return unavailable("backend_unavailable");
  }
  const route = url.pathname.slice("/api".length);
  if (!publicRoutes.has(route)) return unavailable("unknown_route", 404);
  if (request.method !== "GET") return unavailable("invalid_method", 405);
  if (url.search.length > 2048) return unavailable("invalid_query", 414);

  const headers = new Headers({ authorization: `Bearer ${key}` });
  const validator = request.headers.get("if-none-match");
  if (validator && route !== "/health") headers.set("if-none-match", validator);

  try {
    const upstream = await fetch(origin + route + url.search, {
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const status = upstream.status;
    const tag = upstream.headers.get("etag");
    const revalidated = status === 304 && tag && headers.has("if-none-match");
    const json =
      upstream.headers.get("content-type")?.split(";")[0] ===
      "application/json";
    if (!revalidated && !(json && [200, 404, 409, 422].includes(status))) {
      await upstream.body?.cancel();
      return unavailable("backend_unavailable");
    }
    const responseHeaders = new Headers({
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    if (json) responseHeaders.set("content-type", "application/json");
    if (tag && route !== "/health" && (status === 200 || revalidated)) {
      responseHeaders.set("etag", tag);
      responseHeaders.set("cache-control", "private, no-cache");
    }
    return new Response(upstream.body, { status, headers: responseHeaders });
  } catch {
    return unavailable("backend_unavailable");
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return proxy(request, env, url);
    }
    return env.ASSETS.fetch(request);
  },
};
