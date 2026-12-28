"use strict";

const { captureStreamFrame } = require("wyze-node/src/cameraStream.js");

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const options = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (options.seconds) {
    const { recordVideo } = require("./wyze-video.cjs");
    await recordVideo(options);
    return;
  }
  const frame = await captureStreamFrame(options);
  await new Promise((resolve, reject) => process.stdout.write(frame, (error) => error ? reject(error) : resolve()));
}

main().then(() => process.exit(0), () => process.exit(1));
