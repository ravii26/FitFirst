import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import sensible from "@fastify/sensible";
import multipart from "@fastify/multipart";
import FormData from "form-data";
import { scanGarmentRoutes } from "./scanGarment";
import { registerErrorHandling } from "../lib/errors";
import { registerEnvelopeCheck } from "../lib/envelope";

async function buildApp() {
  const app = Fastify();
  await app.register(sensible);
  registerErrorHandling(app);
  registerEnvelopeCheck(app);
  await app.register(multipart);
  await app.register(scanGarmentRoutes, { prefix: "/api" });
  return app;
}

const REAL_JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const SPOOFED_BYTES = Buffer.from("<script>alert(1)</script>", "ascii");

function multipartRequest(bytes: Buffer, filename: string, contentType: string) {
  const form = new FormData();
  form.append("file", bytes, { filename, contentType });
  return { payload: form.getBuffer(), headers: form.getHeaders() };
}

describe("POST /api/scan-garment", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("rejects a file whose bytes don't match its claimed Content-Type without calling the AI service", async () => {
    const app = await buildApp();
    const req = multipartRequest(SPOOFED_BYTES, "fake.jpg", "image/jpeg");

    const res = await app.inject({ method: "POST", url: "/api/scan-garment", ...req });

    expect(res.statusCode).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("proxies a genuine image to the AI service and returns its predictions", async () => {
    const fakePredictions = { category: { value: "KURTA", confidence: 0.8, all_scores: {}, engine: "heuristic" } };
    (global.fetch as any).mockResolvedValue({
      ok: true,
      json: async () => fakePredictions,
    });

    const app = await buildApp();
    const req = multipartRequest(REAL_JPEG_BYTES, "garment.jpg", "image/jpeg");
    const res = await app.inject({ method: "POST", url: "/api/scan-garment", ...req });

    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    const body = res.json().data;
    expect(body.aiServiceAvailable).toBe(true);
    expect(body.predictions).toEqual(fakePredictions);
  });

  it("sends the real multipart bytes to the AI service, not \"[object FormData]\"", async () => {
    (global.fetch as any).mockResolvedValue({ ok: true, json: async () => ({}) });

    const app = await buildApp();
    const req = multipartRequest(REAL_JPEG_BYTES, "garment.jpg", "image/jpeg");
    await app.inject({ method: "POST", url: "/api/scan-garment", ...req });

    const [, init] = (global.fetch as any).mock.calls[0];
    expect(Buffer.isBuffer(init.body)).toBe(true);
    const sent: Buffer = init.body;
    expect(sent.toString("latin1")).not.toContain("[object FormData]");
    expect(sent.includes(REAL_JPEG_BYTES)).toBe(true);
    const boundary = /boundary=(.+)$/.exec(init.headers["content-type"])?.[1];
    expect(boundary).toBeTruthy();
    expect(sent.toString("latin1")).toContain(`--${boundary}`);
  });

  // S7-07 (DEC-54): an unreachable tagger used to answer 200 with
  // `{ aiServiceAvailable: false, error }` inside a success envelope. A caller
  // that forgot to look inside treated a failure as a working scan.
  it("answers 502 AI_UNAVAILABLE in the error envelope when the AI service is unreachable", async () => {
    (global.fetch as any).mockRejectedValue(new Error("connect ECONNREFUSED"));

    const app = await buildApp();
    const req = multipartRequest(REAL_JPEG_BYTES, "garment.jpg", "image/jpeg");
    const res = await app.inject({ method: "POST", url: "/api/scan-garment", ...req });

    expect(res.statusCode).toBe(502);
    const body = res.json();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("AI_UNAVAILABLE");
    // Display text staff can act on; the code is what callers branch on.
    expect(body.error.message).toContain("manually");
    expect(body.data).toBeUndefined();
  });

  it("answers 502 AI_UNAVAILABLE when the AI service responds with a non-OK status", async () => {
    (global.fetch as any).mockResolvedValue({ ok: false, status: 500 });

    const app = await buildApp();
    const req = multipartRequest(REAL_JPEG_BYTES, "garment.jpg", "image/jpeg");
    const res = await app.inject({ method: "POST", url: "/api/scan-garment", ...req });

    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe("AI_UNAVAILABLE");
  });

  it("still rejects a bad image before ever calling the AI service", async () => {
    (global.fetch as any).mockRejectedValue(new Error("connect ECONNREFUSED"));

    const app = await buildApp();
    const req = multipartRequest(SPOOFED_BYTES, "garment.jpg", "image/jpeg");
    const res = await app.inject({ method: "POST", url: "/api/scan-garment", ...req });

    // A 400 for the image, not a 502: the tagger is never reached.
    expect(res.statusCode).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe("GET /api/scan-garment/health", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("passes the AI service's real status through", async () => {
    (global.fetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({ status: "ok", ai_status: "failed", active_engine: "heuristic", last_ai_error: "401" }),
    });

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/scan-garment/health" });

    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    const body = res.json().data;
    expect(body.aiServiceAvailable).toBe(true);
    expect(body.ai_status).toBe("failed");
    expect(body.active_engine).toBe("heuristic");
    expect((global.fetch as any).mock.calls[0][0]).toMatch(/\/health$/);
  });

  it("answers 502 AI_UNAVAILABLE when the AI service is unreachable (S7-07)", async () => {
    (global.fetch as any).mockRejectedValue(new Error("connect ECONNREFUSED"));

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/scan-garment/health" });

    expect(res.statusCode).toBe(502);
    const body = res.json();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("AI_UNAVAILABLE");
  });

  it("answers 502 AI_UNAVAILABLE on a non-OK status", async () => {
    (global.fetch as any).mockResolvedValue({ ok: false, status: 503 });

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/scan-garment/health" });

    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe("AI_UNAVAILABLE");
  });

  // The service answered, so it is reachable; its own trouble is not a 502.
  it("stays a 200 success when the tagger answers but cannot tag", async () => {
    (global.fetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({ status: "ok", ai_status: "off", last_ai_error: null }),
    });

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/scan-garment/health" });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.ai_status).toBe("off");
  });
});
