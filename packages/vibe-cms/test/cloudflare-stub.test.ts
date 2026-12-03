import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "vite";

// The editor's dependency optimizer doesn't run plugins, so a packaged plugin's `.server` code reaches it
// untouched and links its `cloudflare:*` imports against the stub. A name the stub lacks is a hard error.
const IMPORTS: Record<string, string[]> = {
  "cloudflare:workers": [
    "DurableObject", "WorkerEntrypoint", "WorkflowEntrypoint", "WorkflowStep", "RpcTarget", "RpcStub",
    "env", "exports", "cache", "tracing", "waitUntil", "withEnv", "withExports", "withEnvAndExports"
  ],
  "cloudflare:workflows": ["NonRetryableError"],
  "cloudflare:sockets": ["connect"],
  "cloudflare:email": ["EmailMessage"],
  "cloudflare:durable-objects": ["retryable"],
  "cloudflare:node": ["httpServerHandler", "handleAsNodeRequest", "connectHandler", "handleAsNodeConnection"],
  "cloudflare:pipelines": ["PipelineTransformationEntrypoint"]
};

test("the editor's cloudflare stub exports every value the Workers runtime modules do", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vcms-cf-stub-"));
  try {
    const stub = path.resolve(import.meta.dir, "../src/vite/cloudflare-stub.ts");
    const source = Object.entries(IMPORTS)
      .map(([specifier, names]) => `import { ${names.join(", ")} } from ${JSON.stringify(specifier)};`)
      .concat(`export const all = [${Object.values(IMPORTS).flat().join(", ")}];`)
      .join("\n");
    fs.writeFileSync(path.join(dir, "entry.ts"), source);
    // Rolldown reports a missing named export as a build error.
    await build({
      root: dir,
      configFile: false,
      logLevel: "silent",
      resolve: { alias: [{ find: /^cloudflare:.*/, replacement: stub }] },
      build: { write: false, minify: false, lib: { entry: path.join(dir, "entry.ts"), formats: ["es"] } }
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
