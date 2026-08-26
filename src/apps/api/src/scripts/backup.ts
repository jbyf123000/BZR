import { createBackup } from "../modules/backup/service.js";
import { initDb } from "../db/index.js";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const targetIndex = args.indexOf("--target");
const targetDir = targetIndex >= 0 ? args[targetIndex + 1] : undefined;
if (targetIndex >= 0 && !targetDir) {
  console.error("缺少 --target 目录。");
  process.exitCode = 1;
} else {
  initDb();
  try {
    const result = createBackup({ dryRun, targetDir });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "备份失败。");
    process.exitCode = 1;
  }
}
