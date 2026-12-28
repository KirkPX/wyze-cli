// Check the current Wyze account through a read-only request.

import { createClient } from "../client-helpers.js";
import { reporter } from "../output.js";

export async function whoamiCommand(
  opts: { json?: boolean; account?: string; baseUrl?: string } = {}
): Promise<void> {
  const me = await createClient(opts).whoami();

  reporter(opts).result(me);
}
