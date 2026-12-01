import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

const appRoot = resolve(process.cwd(), "app");
const secretPattern = /process\.env\.(?:OPENAI_API_KEY|TAVILY_API_KEY|MAGIC_HOUR_API_KEY)/;

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(fullPath));
    else if (/\.(?:ts|tsx|js|jsx)$/.test(entry.name)) files.push(fullPath);
  }
  return files;
}

const routeChecks = [
  {
    path: "app/api/chat/route.ts",
    checks: [
      "isSameOrigin(request)",
      "rateLimit(request,",
      'contentType !== "application/json"',
      "new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES",
      "typeof message.content !== \"string\"",
      "content.length > MAX_MESSAGE_LENGTH",
      "AbortSignal.timeout("
    ]
  },
  {
    path: "app/api/research/route.ts",
    checks: [
      "isSameOrigin(request)",
      "rateLimit(request,",
      'contentType !== "application/json"',
      "new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES",
      "typeof query !== \"string\"",
      "trimmedQuery.length > 500",
      "AbortSignal.timeout("
    ]
  }
];

const violations = [];
for (const route of routeChecks) {
  const source = await readFile(resolve(process.cwd(), route.path), "utf8");
  for (const check of route.checks) {
    if (!source.includes(check)) violations.push(route.path + " missing guard: " + check);
  }
}

const files = (await walk(appRoot)).filter(file => !file.includes("/app/api/"));
for (const file of files) {
  const source = await readFile(file, "utf8");
  if (secretPattern.test(source)) violations.push(file + " references a server secret outside API routes");
}

if (violations.length) {
  console.error("API hardening / secret scan failed:");
  for (const violation of violations) console.error("- " + violation);
  process.exitCode = 1;
} else {
  console.log("OK: API validation, origin/rate-limit checks, byte limits, timeouts and secret scan verified.");
}
