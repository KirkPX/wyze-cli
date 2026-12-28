"use strict";

const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { createSocket } = require("node:dgram");
const { RTCPeerConnection, RTCRtpCodecParameters } = require("werift");
const WebSocket = require("ws");

async function reserveUdpPort() {
  const listener = createSocket("udp4");
  listener.bind(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

function sendSignal(socket, action, payload) {
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify({
    action,
    messagePayload: Buffer.from(JSON.stringify(payload)).toString("base64"),
    recipientClientId: "MASTER",
  }));
}

async function recordVideo({ signalingUrl, iceServers, timeoutMs, seconds }) {
  const port = await reserveUdpPort();
  const sdp = join(tmpdir(), "wyze-video.sdp");
  writeFileSync(sdp, [
    "v=0", "o=- 0 0 IN IP4 127.0.0.1", "s=Wyze video", "c=IN IP4 127.0.0.1", "t=0 0",
    `m=video ${port} RTP/AVP 96`, "a=rtpmap:96 H264/90000", "a=fmtp:96 packetization-mode=1", "",
  ].join("\r\n"), { flag: "wx", mode: 0o600 });

  const connection = new RTCPeerConnection({
    iceServers, codecs: { video: [new RTCRtpCodecParameters({
      mimeType: "video/H264", clockRate: 90000,
      parameters: "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f",
      rtcpFeedback: [{ type: "nack" }, { type: "nack", parameter: "pli" }, { type: "goog-remb" }],
    })] },
  });
  const socket = new WebSocket(signalingUrl, { maxPayload: 1024 * 1024 });
  const sender = createSocket("udp4");
  const ffmpeg = spawn("ffmpeg", [
    "-nostdin", "-loglevel", "error", "-protocol_whitelist", "file,rtp,udp", "-fflags", "+genpts+discardcorrupt",
    "-i", sdp, "-map", "0:v:0", "-c:v", "copy", "-t", String(seconds), "-f", "matroska", "pipe:1",
  ], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  let signalTimer;
  let sessionTimer;
  try {
    const saved = new Promise((resolve, reject) => {
      ffmpeg.once("error", reject);
      ffmpeg.once("close", (code) => code === 0 ? resolve() : reject(new Error("The video process stopped.")));
    });
    ffmpeg.stdout.pipe(process.stdout, { end: false });

    const received = new Promise((resolve, reject) => {
      signalTimer = setTimeout(() => reject(new Error("Timed out waiting for camera video.")), timeoutMs);
      socket.once("error", reject);
      sender.once("error", reject);
      connection.onTrack.subscribe((track) => {
        track.onReceiveRtp.subscribe((rtp) => {
          clearTimeout(signalTimer);
          rtp.header.payloadType = 96;
          sender.send(rtp.serialize(), port, "127.0.0.1", (error) => error ? reject(error) : resolve());
        });
      });
    });

    const candidates = [];
    let haveAnswer = false;
    let signaledOffer = false;
    const local = [];
    const negotiation = new Promise((resolve, reject) => {
      socket.once("error", reject);
      socket.once("close", () => reject(new Error("Camera signaling closed.")));
      socket.on("message", async (raw) => {
        try {
          const envelope = JSON.parse(raw.toString());
          const action = envelope.messageType ?? envelope.action;
          if (action !== "ICE_CANDIDATE" && action !== "SDP_ANSWER") return;
          const data = JSON.parse(Buffer.from(envelope.messagePayload, "base64").toString("utf8"));
          if (action === "SDP_ANSWER") {
            await connection.setRemoteDescription(data);
            haveAnswer = true;
            for (const candidate of candidates) await connection.addIceCandidate(candidate);
            resolve();
          } else if (haveAnswer) await connection.addIceCandidate(data);
          else candidates.push(data);
        } catch (error) {
          reject(error);
        }
      });
      connection.onIceCandidate.subscribe((candidate) => {
        if (!candidate?.candidate) return;
        if (signaledOffer) sendSignal(socket, "ICE_CANDIDATE", candidate);
        else local.push(candidate);
      });
    });
    const start = (async () => {
      await once(socket, "open");
      connection.addTransceiver("video", { direction: "recvonly" });
      const offer = await connection.createOffer();
      await connection.setLocalDescription(offer);
      sendSignal(socket, "SDP_OFFER", { type: "offer", sdp: connection.localDescription.sdp });
      signaledOffer = true;
      for (const candidate of local) sendSignal(socket, "ICE_CANDIDATE", candidate);
    })();
    // Video must arrive before the connection timeout. FFmpeg enforces the recording length.
    await Promise.race([Promise.all([start, negotiation, received]), saved]);
    const deadline = new Promise((_, reject) => {
      sessionTimer = setTimeout(() => reject(new Error("The live feed stopped before the clip was complete.")), (seconds + 20) * 1000);
    });
    await Promise.race([saved, deadline]);
    await new Promise((resolve, reject) => process.stdout.write("", (error) => error ? reject(error) : resolve()));
  } finally {
    clearTimeout(signalTimer);
    clearTimeout(sessionTimer);
    socket.terminate();
    try { sender.close(); } catch {}
    if (ffmpeg.exitCode === null) ffmpeg.kill("SIGKILL");
    await Promise.race([connection.close(), new Promise((resolve) => setTimeout(resolve, 1000))]);
  }
}

module.exports = { recordVideo };
