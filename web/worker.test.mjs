import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.js";

test("API paths fail closed without a deployed backend", async () => {
  for (const path of ["/api", "/api/health", "/api/v1/predictions"]) {
    const request = new Request("https://example.test" + path);
    const response = await worker.fetch(request, {
      ASSETS: {
        fetch: () => {
          throw new Error("assets must not handle API");
        },
      },
    });
    assert.equal(response.status, 503);
    assert.match(response.headers.get("content-type"), /application\/json/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), {
      status: "unavailable",
      reason: "backend_not_deployed",
    });
  }
});

test("non-API paths are served from versioned static assets", async () => {
  const request = new Request("https://example.test/assets/index.js");
  let forwarded = false;
  const response = await worker.fetch(request, {
    ASSETS: {
      fetch: async (incoming) => {
        assert.equal(incoming, request);
        forwarded = true;
        return new Response("asset", { status: 200 });
      },
    },
  });
  assert.equal(await response.text(), "asset");
  assert.equal(forwarded, true);
});
const configured = {
  MYCORADAR_API_ORIGIN: "https://mycoradar-test.up.railway.app",
  MYCORADAR_ORIGIN_KEY: "a".repeat(64),
};

function api(path, init, env = configured) {
  return worker.fetch(
    new Request("https://example.test/api" + path, init),
    env,
  );
}

test("proxy forwards only approved routes and cache validators", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { status: "partial" },
      {
        headers: {
          etag: '"version"',
          "set-cookie": "private",
          "access-control-allow-origin": "*",
        },
      },
    ),
  );
  const path = "/v1/environment?valid_at=2026-12-16";
  const result = await api(path, {
    headers: {
      authorization: "Bearer client",
      cookie: "private",
      "if-none-match": '"previous"',
    },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { status: "partial" });
  assert.equal(result.headers.get("etag"), '"version"');
  assert.equal(result.headers.get("cache-control"), "private, no-cache");
  assert.equal(result.headers.has("set-cookie"), false);
  assert.equal(result.headers.has("access-control-allow-origin"), false);
  const [url, options] = mock.mock.calls[0].arguments;
  assert.equal(url, configured.MYCORADAR_API_ORIGIN + path);
  assert.equal(options.redirect, "manual");
  assert.deepEqual(Object.fromEntries(options.headers), {
    authorization: "Bearer " + configured.MYCORADAR_ORIGIN_KEY,
    "if-none-match": '"previous"',
  });
});

test("revalidation passes through 304 but errors are never cached", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(null, {
        status: 304,
        headers: { etag: '"version"' },
      }),
  );
  const result = await api("/v1/regions", {
    headers: { "if-none-match": '"version"' },
  });
  assert.equal(result.status, 304);
  assert.equal(result.headers.get("etag"), '"version"');
  assert.equal((await api("/v1/regions")).status, 503);
});

test("private operations, writes and unexpected destinations stay local", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => {
    throw Error("not called");
  });
  for (const path of [
    "/ready",
    "/docs",
    "/v1/occurrences",
    "//other.invalid",
  ]) {
    assert.equal((await api(path)).status, 404);
  }
  assert.equal((await api("/v1/regions", { method: "POST" })).status, 405);
  for (const suffix of [".other.invalid", "@other.invalid", "/secret"]) {
    const env = {
      ...configured,
      MYCORADAR_API_ORIGIN: configured.MYCORADAR_API_ORIGIN + suffix,
    };
    assert.equal((await api("/health", {}, env)).status, 503);
  }
  assert.equal(mock.mock.callCount(), 0);
});

test("server and transport failures never forward errors or redirects", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => {
    throw Error("hidden");
  });
  for (const next of [
    undefined,
    Response.redirect("https://other.invalid"),
    new Response("<html>hidden"),
    Response.json({ error: "hidden" }, { status: 500 }),
  ]) {
    if (next) mock.mock.mockImplementation(async () => next);
    const result = await api("/health");
    assert.equal(result.status, 503);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.equal(result.headers.has("location"), false);
    assert.equal((await result.text()).includes("hidden"), false);
  }
});
