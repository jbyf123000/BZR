import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../../../../");

dotenv.config({ path: path.resolve(projectRoot, ".env") });

const env = {
  APP_ENV: process.env.APP_ENV ?? "development",
  APP_PORT: Number(process.env.APP_PORT ?? 3001),
  APP_BASE_URL: process.env.APP_BASE_URL ?? "http://localhost:3001",
  WEB_ORIGIN: process.env.WEB_ORIGIN ?? "http://localhost:5173",
  APP_VERSION: process.env.APP_VERSION ?? "0.1.0",
  BACKUP_MAX_AGE_HOURS: Number(process.env.BACKUP_MAX_AGE_HOURS ?? 26),

  get DATABASE_URL(): string {
    const raw = process.env.DATABASE_URL ?? "file:./data/app.db";
    if (raw.startsWith("file:")) {
      const filePath = raw.slice(5);
      if (path.isAbsolute(filePath)) return raw;
      return `file:${path.resolve(projectRoot, filePath)}`;
    }
    return raw;
  },
  get AUDIO_STORAGE_DIR(): string {
    return path.resolve(
      projectRoot,
      process.env.AUDIO_STORAGE_DIR ?? "./data/audio",
    );
  },
  get BACKUP_DIR(): string {
    return path.resolve(projectRoot, process.env.BACKUP_DIR ?? "./data/backups");
  },
  get LOG_DIR(): string {
    return path.resolve(projectRoot, process.env.LOG_DIR ?? "./data/logs");
  },

  AUTH_SINGLE_USER_PASSWORD:
    process.env.AUTH_SINGLE_USER_PASSWORD ?? "dev_password_change_me",
  SESSION_SECRET:
    process.env.SESSION_SECRET ?? "dev_session_secret_change_in_production",

  VOLCANO_ASR_APP_ID: process.env.VOLCANO_ASR_APP_ID ?? "",
  VOLCANO_ASR_ACCESS_KEY: process.env.VOLCANO_ASR_ACCESS_KEY ?? "",
  VOLCANO_ASR_SECRET_KEY: process.env.VOLCANO_ASR_SECRET_KEY ?? "",
  VOLCANO_ASR_WS_URL: process.env.VOLCANO_ASR_WS_URL ?? "",
  get VOLCANO_ASR_RESOURCE_ID(): string {
    const raw = (process.env.VOLCANO_ASR_RESOURCE_ID ?? "").trim();
    return raw || "volc.seedasr.sauc.duration";
  },

  TEXT_MODEL_PROVIDER: process.env.TEXT_MODEL_PROVIDER ?? "doubao",
  TEXT_MODEL_API_KEY: process.env.TEXT_MODEL_API_KEY ?? "",
  TEXT_MODEL_ENDPOINT: process.env.TEXT_MODEL_ENDPOINT ?? "",
  TEXT_MODEL_NAME: process.env.TEXT_MODEL_NAME ?? "",

  get S3_ENDPOINT(): string {
    return (process.env.S3_ENDPOINT ?? "").trim();
  },
  get S3_REGION(): string {
    return (process.env.S3_REGION ?? "").trim() || "us-east-1";
  },
  get S3_BUCKET(): string {
    return (process.env.S3_BUCKET ?? "").trim();
  },
  get S3_ACCESS_KEY(): string {
    return (process.env.S3_ACCESS_KEY ?? "").trim();
  },
  get S3_SECRET_KEY(): string {
    return (process.env.S3_SECRET_KEY ?? "").trim();
  },
  get S3_PUBLIC_BASE_URL(): string {
    return (process.env.S3_PUBLIC_BASE_URL ?? "").trim().replace(/\/+$/, "");
  },
  get S3_FORCE_PATH_STYLE(): boolean {
    const raw = (process.env.S3_FORCE_PATH_STYLE ?? "true").trim().toLowerCase();
    return raw !== "false" && raw !== "0";
  },
};

export default env;
