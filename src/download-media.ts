import { open, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ConfigError } from "./errors.js";

export async function downloadMedia(value: string, output: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port ||
      !/(?:^|\.)(?:wyzecam\.com|wyze\.com|amazonaws\.com|cloudfront\.net)$/i.test(url.hostname)) {
    throw new ConfigError("Wyze returned an unrecognized media address.");
  }

  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: "error" });
  } catch {
    throw new ConfigError("Could not download media from Wyze. List the events again and retry.");
  }
  if (!response.ok || !response.body) throw new ConfigError(`Wyze media download failed with HTTP ${response.status}.`);
  let file;
  try {
    file = await open(output, "wx", 0o600);
  } catch {
    await response.body.cancel().catch(() => {});
    throw new ConfigError("Could not create the media file. Choose an unused output path in a writable folder.");
  }
  try {
    await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), file.createWriteStream());
  } catch {
    await file.close().catch(() => {});
    await rm(output, { force: true }).catch(() => {});
    throw new ConfigError("The Wyze media transfer stopped before the file was complete.");
  }
}
