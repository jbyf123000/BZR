import fs from "node:fs";
import path from "node:path";
import config from "../config/index.js";
import { scanLogLines } from "../shared/log.js";

const args = process.argv.slice(2);
const codeIndex = args.indexOf("--code");
const requestIndex = args.indexOf("--request-id");
const fileIndex = args.indexOf("--file");
const code = codeIndex >= 0 ? args[codeIndex + 1] : undefined;
const requestId = requestIndex >= 0 ? args[requestIndex + 1] : undefined;
const filePath = fileIndex >= 0 ? args[fileIndex + 1] : path.join(config.LOG_DIR, "app.log");
if ((codeIndex >= 0 && !code) || (requestIndex >= 0 && !requestId) || (fileIndex >= 0 && !filePath)) {
  console.error("用法: query-logs [--code CODE] [--request-id ID] [--file path]");
  process.exitCode = 1;
} else if (!fs.existsSync(filePath)) {
  console.error("日志文件不存在。");
  process.exitCode = 1;
} else {
  const rows = scanLogLines(fs.readFileSync(filePath, "utf8"), { code, requestId });
  console.log(JSON.stringify(rows, null, 2));
}
