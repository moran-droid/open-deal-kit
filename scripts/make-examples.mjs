// Regenerates examples/expected/* by running the built CLI on the examples.
// Run `npm run examples` after changing the kit; a test compares the CLI's
// output against these files, so the README samples cannot go stale.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const runs = JSON.parse(readFileSync(new URL("../examples/expected/manifest.json", import.meta.url), "utf8"));

for (const [file, args] of runs) {
  const out = execFileSync(process.execPath, ["dist/cli.js", ...args], { cwd: root, encoding: "utf8" });
  writeFileSync(new URL(`../examples/expected/${file}`, import.meta.url), out);
  console.log(`examples/expected/${file}  <-  open-deal-kit ${args.join(" ")}`);
}
