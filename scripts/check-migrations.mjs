import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const persistTo = path.join(root, ".wrangler", "migration-check");
const wranglerBin = path.join(root, "node_modules", "wrangler", "bin", "wrangler.js");

// Prove the migration chain applies to a clean local D1, not only to the dev database.
fs.rmSync(persistTo, { recursive: true, force: true });
const result = spawnSync(
  process.execPath,
  [wranglerBin, "d1", "migrations", "apply", "DB", "--local", "--persist-to", persistTo, "--force"],
  { cwd: root, stdio: "inherit", env: { ...process.env, CI: "1" } },
);
fs.rmSync(persistTo, { recursive: true, force: true });
if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
