import { describe, it, expect, afterEach } from "vitest";
import Fastify from "fastify";
import sensible from "@fastify/sensible";
import { registerErrorHandling } from "./errors";
import { ok, paged, registerEnvelopeCheck } from "./envelope";

const original = process.env.NODE_ENV;
const apps: ReturnType<typeof Fastify>[] = [];
afterEach(async () => {
  process.env.NODE_ENV = original;
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

async function buildApp() {
  const app = Fastify({ logger: false });
  apps.push(app);
  await app.register(sensible);
  registerErrorHandling(app);
  registerEnvelopeCheck(app);
  app.get("/item", async () => ok({ id: "a" }));
  app.get("/nothing", async () => ok(null));
  app.get("/list", async () => paged([{ id: "a" }], 3, "a"));
  app.get("/forgot", async () => ({ id: "a" }));
  app.delete("/gone", async (_request, reply) => reply.code(204).send());
  app.get("/missing", async (_request, reply) => reply.notFound("Thing not found"));
  return app;
}

describe("the one response envelope (DEC-53)", () => {
  it("wraps an item, an empty answer and a page", async () => {
    const app = await buildApp();
    expect((await app.inject({ url: "/item" })).json()).toEqual({ success: true, data: { id: "a" } });
    expect((await app.inject({ url: "/nothing" })).json()).toEqual({ success: true, data: null });
    expect((await app.inject({ url: "/list" })).json()).toEqual({ success: true, data: [{ id: "a" }], meta: { total: 3, nextCursor: "a" } });
  });

  it("turns undefined into null, so data is always there", () => {
    expect(ok(undefined)).toEqual({ success: true, data: null });
  });

  it("fails loudly outside production when a route forgets the envelope", async () => {
    const app = await buildApp();
    const res = await app.inject({ url: "/forgot" });
    expect(res.statusCode).toBe(500);
    expect(res.json().success).toBe(false);
  });

  it("only logs it in production, so a shop's screen keeps working", async () => {
    process.env.NODE_ENV = "production";
    const app = await buildApp();
    const res = await app.inject({ url: "/forgot" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: "a" });
  });

  it("leaves a 204 empty and errors in the failure shape", async () => {
    const app = await buildApp();
    const gone = await app.inject({ method: "DELETE", url: "/gone" });
    expect(gone.statusCode).toBe(204);
    expect(gone.payload).toBe("");
    const missing = await app.inject({ url: "/missing" });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: { code: "NOT_FOUND", message: "Thing not found" } });
  });
});
