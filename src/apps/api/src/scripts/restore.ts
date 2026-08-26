import { restoreBackup } from "../modules/backup/service.js";
import { initDb } from "../db/index.js";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const sourceIndex = args.indexOf("--source");
const targetIndex = args.indexOf("--target");
const sourceDir = sourceIndex >= 0 ? args[sourceIndex + 1] : undefined;
const targetDir = targetIndex >= 0 ? args[targetIndex + 1] : undefined;
if (!sourceDir || !targetDir) {
  console.error("必须提供 --source <备份目录> 与 --target <隔离目录>。");
  process.exitCode = 1;
} else {
  initDb();
  try {
    const result = restoreBackup({ sourceDir, targetDir, dryRun });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "恢复失败。");
    process.exitCode = 1;
  }
}
