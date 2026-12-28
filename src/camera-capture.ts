import { spawn } from "node:child_process";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { ConfigError } from "./errors.js";

type Ice = { url?: string | string[]; urls?: string | string[]; username?: string; credential?: string };
type Stream = { signaling_url: string; ice_servers?: Ice[] };

function sessionOptions(stream: Stream, relay: boolean, timeoutMs: number) {
  let signalingUrl = stream.signaling_url;
  try {
    if (signalingUrl.includes("%25")) signalingUrl = decodeURIComponent(signalingUrl);
  } catch {
    throw new ConfigError("Wyze returned an invalid live camera address.");
  }
  const url = URL.parse(signalingUrl);
  const host = /(?:^|\.)kinesisvideo\.[a-z0-9-]+\.amazonaws\.com$/i;
  if (!url || url.protocol !== "wss:" || !host.test(url.hostname) || url.username || url.password || url.port || url.hash) {
    throw new ConfigError("Wyze returned an unrecognized live camera address.");
  }
  const iceServers = (stream.ice_servers ?? []).flatMap((server) => {
    const urls = [server.urls ?? server.url ?? []].flat().filter((address) => {
      const match = /^(stun|stuns|turn|turns):([a-z0-9.-]+)(?::\d+)?(?:\?transport=(?:tcp|udp))?$/i.exec(address);
      return match && host.test(match[2]!) && (relay || /^stun/i.test(match[1]!));
    });
    return urls.length ? [{ urls, username: server.username, credential: server.credential }] : [];
  });
  return { signalingUrl, iceServers, timeoutMs };
}

type Capture = { relay: boolean; timeoutMs: number; seconds?: number };
export async function saveLiveMedia(getStream: () => Promise<Stream>, output: string, capture: Capture) {
  const file = await open(output, "wx", 0o600).catch(() => {
    throw new ConfigError("Could not create the camera file. Choose an unused output path in a writable folder.");
  });
  let complete = false;
  try {
    const options = { ...sessionOptions(await getStream(), capture.relay, capture.timeoutMs), seconds: capture.seconds };
    const scratch = await mkdtemp(join(tmpdir(), "wyze-camera-"));
    try {
      await captureMedia(options, scratch, file);
      complete = true;
    } finally {
      await rm(scratch, { force: true, recursive: true }).catch(() => {});
    }
  } finally {
    if (!complete) {
      await file.close().catch(() => {});
      await rm(output, { force: true }).catch(() => {});
    }
  }
}

type MediaOptions = ReturnType<typeof sessionOptions> & { seconds?: number };
async function captureMedia(options: MediaOptions, scratch: string, file: Awaited<ReturnType<typeof open>>) {
  const runner = fileURLToPath(new URL("../native/wyze-camera.cjs", import.meta.url));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(path|systemroot)$/i.test(name)));
  Object.assign(env, { TMPDIR: scratch, TEMP: scratch, TMP: scratch });
  const grouped = process.platform !== "win32";
  const child = spawn(process.execPath, [runner], { stdio: ["pipe", "pipe", "ignore"], env, windowsHide: true, detached: grouped });
  const stop = () => {
    if (!child.pid) return;
    try {
      process.kill(grouped ? -child.pid : child.pid, "SIGKILL");
    } catch {
      // The worker may already have exited.
    }
  };
  const timeout = setTimeout(stop, options.timeoutMs + (options.seconds ? (options.seconds + 22) * 1000 : 3000));
  const status = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error("The camera capture worker stopped.")));
  });
  let first = Buffer.alloc(0);
  let last = Buffer.alloc(0);
  let size = 0;
  const measure = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (!options.seconds && size > 16 * 1024 * 1024) {
        callback(new Error("The JPEG exceeds the size limit."));
        return;
      }
      if (first.length < 4) first = Buffer.concat([first, chunk.subarray(0, 4)]).subarray(0, 4);
      last = Buffer.concat([last, chunk.subarray(Math.max(0, chunk.length - 2))]).subarray(-2);
      callback(null, chunk);
    },
  });
  child.stdin.on("error", stop);
  child.stdin.end(JSON.stringify(options));
  try {
    await Promise.all([status, pipeline(child.stdout, measure, file.createWriteStream())]);
    if (size < 4 || (options.seconds ? first.readUInt32BE(0) !== 0x1a45dfa3 :
      first.readUInt16BE(0) !== 0xffd8 || last.readUInt16BE(0) !== 0xffd9)) {
      throw new ConfigError("The camera did not produce a complete recording.");
    }
  } catch {
    stop();
    throw new ConfigError("Could not capture live video. Check that the camera supports Wyze Web View and FFmpeg is on PATH.");
  } finally {
    clearTimeout(timeout);
  }
}
