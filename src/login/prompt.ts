import { createInterface, type Interface } from "node:readline";
import { ask } from "../cli/ask.js";

/**
 * Read a secret from the terminal without echoing it.
 *
 * The prompt goes to stderr. Piped input stays out of the terminal output.
 */
export async function promptSecret(question: string, trim = true): Promise<string> {
  if (!process.stdin.isTTY) {
    // Piped input: read it plainly. There is no terminal to echo to.
    const value = await readAllStdin();
    return trim ? value.trim() : value;
  }

  const rl = createInterface({
    input: process.stdin,
    output: process.stderr,
    terminal: true,
  });

  // readline has no masking, so suppress its echo while the answer is typed.
  const muted = rl as Interface & {
    _writeToOutput?: (text: string) => void;
    output?: NodeJS.WritableStream;
  };
  let masking = false;
  muted._writeToOutput = (text: string) => {
    if (masking) return;
    muted.output?.write(text);
  };

  try {
    const answer = ask(rl, question);
    masking = true;
    const value = await answer;
    return trim ? value.trim() : value;
  } finally {
    // The answer's Enter, or the Ctrl-C, was not echoed: end the line.
    process.stderr.write("\n");
    rl.close();
  }
}

export async function promptLine(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  try {
    return (await ask(rl, question)).trim();
  } finally {
    rl.close();
  }
}

function readAllStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf-8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}
