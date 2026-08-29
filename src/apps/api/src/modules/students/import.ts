import {
  SchemaValidationError,
  parseStudentImportOutput,
  tryParseDirectStudentJson,
  type StudentImportDraft,
} from "@bzr/shared";
import { getDb } from "../../db/index.js";
import {
  createTextModelAdapter,
  stripModelFence,
  type TextModelAdapter,
} from "../../adapters/text-model/index.js";
import {
  isAllowedImageType,
  MAX_IMAGE_BYTES,
} from "../../adapters/s3/index.js";
import { listStudents } from "./service.js";

export const STUDENT_IMPORT_PROMPT =
  "你从班主任提供的班级名单中抽取学生。只输出 JSON 对象，形如 {\"students\":[{\"name\":\"张三\",\"gender\":null,\"studentNo\":null,\"aliases\":[]}]}。name 必填。gender 只能是男、女或 null。不要编造名单中没有的人，不要输出解释。";

const MAX_TEXT_CHARS = 20_000;

export class StudentImportError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "StudentImportError";
  }
}

function classExists(classId: string): boolean {
  const row = getDb()
    .prepare("SELECT id FROM classes WHERE id = ?")
    .get(classId) as { id: string } | undefined;
  return Boolean(row);
}

function markExisting(
  classId: string,
  items: Array<{
    name: string;
    gender: string | null;
    studentNo: string | null;
    aliases: string[];
  }>,
): StudentImportDraft[] {
  const existingNames = new Set(
    listStudents(classId).map((student) => student.name),
  );
  return items.map((item) => ({
    ...item,
    existing: existingNames.has(item.name),
  }));
}

function tryParseDelimitedNames(text: string): Array<{
  name: string;
  gender: string | null;
  studentNo: string | null;
  aliases: string[];
}> | null {
  const parts = text
    .split(/[\s,，;；]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length > 80) return null;
  if (parts.some((part) => part.length > 8 || /[。！？]/.test(part))) return null;
  return parts.map((name) => ({
    name,
    gender: null,
    studentNo: null,
    aliases: [],
  }));
}

export async function previewStudentImport(input: {
  classId: string;
  text: string;
  image?: { body: Buffer; contentType: string };
  complete?: TextModelAdapter["complete"];
}): Promise<{ drafts: StudentImportDraft[] }> {
  if (!classExists(input.classId)) {
    throw new StudentImportError("NOT_FOUND", "未找到该班级。", 404);
  }

  const text = input.text.trim();
  if (!text && !input.image) {
    throw new StudentImportError(
      "VALIDATION_ERROR",
      "请粘贴名单或添加图片。",
      400,
    );
  }
  if (text.length > MAX_TEXT_CHARS) {
    throw new StudentImportError(
      "VALIDATION_ERROR",
      "名单文本过长。",
      400,
    );
  }

  if (input.image) {
    if (!isAllowedImageType(input.image.contentType)) {
      throw new StudentImportError(
        "VALIDATION_ERROR",
        "仅支持 JPEG、PNG 或 WebP 图片。",
        400,
      );
    }
    if (input.image.body.byteLength > MAX_IMAGE_BYTES) {
      throw new StudentImportError(
        "VALIDATION_ERROR",
        "图片不能超过 5MB。",
        400,
      );
    }
  }

  if (text && !input.image) {
    const direct = tryParseDirectStudentJson(text) ?? tryParseDelimitedNames(text);
    if (direct) {
      return { drafts: markExisting(input.classId, direct) };
    }
  }

  const complete =
    input.complete ??
    ((payload) => createTextModelAdapter().complete(payload));
  const userMessage = text || "请从图片中抽取学生名单。";
  let raw: string;
  try {
    raw = await complete({
      systemPrompt: STUDENT_IMPORT_PROMPT,
      userMessage,
      task: "student_import",
      images: input.image
        ? [
            {
              contentType: input.image.contentType,
              dataBase64: input.image.body.toString("base64"),
            },
          ]
        : undefined,
    });
  } catch {
    throw new StudentImportError(
      "AI_PREPARE_FAILED",
      "名单识别失败，请改用粘贴文字。",
      502,
    );
  }

  try {
    const parsed = JSON.parse(stripModelFence(raw)) as unknown;
    const drafts = parseStudentImportOutput(parsed);
    return { drafts: markExisting(input.classId, drafts) };
  } catch (error) {
    if (error instanceof SchemaValidationError) {
      throw new StudentImportError("VALIDATION_ERROR", error.message, 400);
    }
    throw new StudentImportError(
      "AI_PREPARE_FAILED",
      "名单识别失败，请改用粘贴文字。",
      502,
    );
  }
}
