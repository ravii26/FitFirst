import { FastifyInstance } from "fastify";
import FormData from "form-data";
import { sniffImageMime } from "../imageSniff";
import { aiServiceUrl } from "../lib/config";
import { ok } from "../lib/envelope";
import { aiUnavailable } from "../lib/errors";

/**
 * Shown to staff when the tagger cannot be reached, so they know the scan is
 * not coming and what to do instead. Display text: never matched on.
 */
const AI_DOWN_MESSAGE = "AI scanner microservice unavailable. Please select attributes manually.";

export async function scanGarmentRoutes(app: FastifyInstance) {
  // GET /api/scan-garment/health — is AI tagging actually working? The
  // dashboard uses this to show an "AI off" banner instead of letting scans
  // quietly fall back to guesses.
  app.get("/scan-garment/health", async (_request, reply) => {
    try {
      const aiResponse = await fetch(`${aiServiceUrl()}/health`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!aiResponse.ok) {
        throw new Error(`AI microservice returned HTTP ${aiResponse.status}`);
      }
      const health = (await aiResponse.json()) as Record<string, unknown>;
      return reply.send(ok({ aiServiceAvailable: true, ...health }));
    } catch (err: any) {
      app.log.warn(`AI health check failed (${err.message}).`);
      // A failure answers as a failure: 502 AI_UNAVAILABLE (S7-07, DEC-54).
      // It used to be a 200 carrying `error` in the body, which every caller
      // had to remember to look inside or quietly treat as working.
      throw aiUnavailable(AI_DOWN_MESSAGE);
    }
  });

  // POST /api/scan-garment — proxy image scan request to Python AI service
  app.post("/scan-garment", async (request, reply) => {
    const data = await request.file();
    if (!data) {
      return reply.badRequest("No image file provided for AI scan");
    }

    const buffer = await data.toBuffer();

    // Don't trust the client-supplied Content-Type — verify the actual bytes.
    const sniffedMime = sniffImageMime(buffer);
    if (!sniffedMime) {
      return reply.badRequest("Invalid image type. Supported: JPEG, PNG, WEBP, AVIF");
    }

    try {
      const formData = new FormData();
      formData.append("file", buffer, {
        filename: data.filename,
        contentType: sniffedMime,
      });

      const aiResponse = await fetch(`${aiServiceUrl()}/scan`, {
        method: "POST",
        // Send the encoded multipart bytes: Node's built-in fetch cannot read a
        // `form-data` object and would send the text "[object FormData]".
        body: formData.getBuffer(),
        headers: formData.getHeaders(),
      });

      if (!aiResponse.ok) {
        throw new Error(`AI microservice returned HTTP ${aiResponse.status}`);
      }

      const scanResult = await aiResponse.json();
      return reply.send(ok({
        aiServiceAvailable: true,
        predictions: scanResult,
      }));
    } catch (err: any) {
      app.log.warn(`AI Scan service connection failed (${err.message}).`);
      // See the health route above: 502 AI_UNAVAILABLE (S7-07, DEC-54).
      throw aiUnavailable(AI_DOWN_MESSAGE);
    }
  });
}
