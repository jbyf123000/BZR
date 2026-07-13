import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

const procs = [
  spawn("npm", ["run", "dev", "--workspace", "apps/api"], {
    cwd: root,
    stdio: "inherit",
    shell: true,
  }),
  spawn("npm", ["run", "dev", "--workspace", "apps/web"], {
    cwd: root,
    stdio: "inherit",
    shell: true,
  }),
];

process.on("SIGINT", () => {
  for (const p of procs) p.kill("SIGINT");
  process.exit(0);
});

process.on("SIGTERM", () => {
  for (const p of procs) p.kill("SIGTERM");
  process.exit(0);
});

for (const p of procs) {
  p.on("exit", (code) => {
    if (code !== 0) {
      for (const pp of procs) pp.kill("SIGTERM");
      process.exit(code ?? 1);
    }
  });
}
