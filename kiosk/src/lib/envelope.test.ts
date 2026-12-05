import { describe, it, expect } from "vitest";
import { ScreenError, isFailure, readData } from "./envelope";

/** Catch a rejection as a `ScreenError`, so its fields are typed. */
async function failureOf(promise: Promise<unknown>): Promise<ScreenError> {
  try {
    await promise;
  } catch (e) {
    return e as ScreenError;
  }
  throw new Error("expected readData to throw");
}

/** A minimal stand-in for `fetch`'s Response: only what `readData` reads. */
function reply(status: number, body: unknown | "not-json"): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === "not-json") throw new SyntaxError("Unexpected token < in JSON");
      return body;
    },
  } as Response;
}

const FALLBACK = "Could not load recommendations. Please speak with a store stylist.";

describe("readData", () => {
  it("returns data from a successful envelope", async () => {
    const data = await readData<{ id: string }>(reply(200, { success: true, data: { id: "abc" } }), FALLBACK);
    expect(data).toEqual({ id: "abc" });
  });

  // S7-07 (DEC-56): the whole point — the server's own words reach the screen.
  it("throws the server's message and code on a failure envelope", async () => {
    const failure = { success: false, error: { code: "SESSION_UNAVAILABLE", message: "This visit has ended. Please start again." } };
    await expect(readData(reply(401, failure), FALLBACK)).rejects.toMatchObject({
      message: "This visit has ended. Please start again.",
      code: "SESSION_UNAVAILABLE",
    });
  });

  it("passes a 409 conflict message through instead of a hardcoded sentence", async () => {
    const failure = { success: false, error: { code: "CONFLICT", message: "A purchase is already recorded for this visit." } };
    await expect(readData(reply(409, failure), FALLBACK)).rejects.toMatchObject({
      message: "A purchase is already recorded for this visit.",
      code: "CONFLICT",
    });
  });

  it("falls back with no code when the body is not JSON (a proxy's HTML page)", async () => {
    const err = await failureOf(readData(reply(502, "not-json"), FALLBACK));
    expect(err).toBeInstanceOf(ScreenError);
    expect(err.message).toBe(FALLBACK);
    // No code: the backend sent none, and an invented one would be quoted as real.
    expect(err.code).toBeNull();
  });

  it("falls back when a 200 body is not an envelope at all", async () => {
    const err = await failureOf(readData(reply(200, { id: "abc" }), FALLBACK));
    expect(err.message).toBe(FALLBACK);
    expect(err.code).toBeNull();
  });

  it("falls back when the failure envelope has no message", async () => {
    const err = await failureOf(readData(reply(500, { success: false, error: { code: "INTERNAL" } }), FALLBACK));
    expect(err.message).toBe(FALLBACK);
    expect(err.code).toBeNull();
  });
});

describe("isFailure", () => {
  it("accepts a failure envelope and rejects everything else", () => {
    expect(isFailure({ success: false, error: { code: "NOT_FOUND", message: "No such thing" } })).toBe(true);
    expect(isFailure({ success: true, data: null })).toBe(false);
    expect(isFailure(null)).toBe(false);
    expect(isFailure("boom")).toBe(false);
    expect(isFailure({ success: false })).toBe(false);
  });
});
