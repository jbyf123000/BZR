import type { FastifyInstance } from "fastify";
import {
  parseStudentBatchCreateRequest,
  SchemaValidationError,
} from "@bzr/shared";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import {
  listStudents,
  getStudentById,
  createStudent,
  createStudentsBatch,
  updateStudent,
  deleteStudent,
} from "./service.js";
import {
  previewStudentImport,
  StudentImportError,
} from "./import.js";

function parseMultipartParts(
  buffer: Buffer,
  contentTypeHeader: string,
): { fields: Record<string, string>; file?: { body: Buffer; contentType: string } } {
  const boundaryMatch = /boundary\s*=\s*("?)([^";]+)\1/i.exec(contentTypeHeader);
  if (!boundaryMatch) {
    throw new StudentImportError(
      "VALIDATION_ERROR",
      "请粘贴名单或添加图片。",
      400,
    );
  }
  const delim = Buffer.from(`--${boundaryMatch[2]!}`);
  const fields: Record<string, string> = {};
  let file: { body: Buffer; contentType: string } | undefined;
  let start = buffer.indexOf(delim);
  if (start < 0) {
    throw new StudentImportError(
      "VALIDATION_ERROR",
      "请粘贴名单或添加图片。",
      400,
    );
  }
  start += delim.length;
  while (start < buffer.length) {
    if (buffer.subarray(start, start + 2).toString() === "--") break;
    if (buffer.subarray(start, start + 2).toString() === "\r\n") start += 2;
    const next = buffer.indexOf(delim, start);
    if (next < 0) break;
    let part = buffer.subarray(start, next);
    if (part.length >= 2 && part.subarray(part.length - 2).toString() === "\r\n") {
      part = part.subarray(0, part.length - 2);
    }
    start = next + delim.length;
    const headerEnd = part.indexOf(Buffer.from("\r\n\r\n"));
    if (headerEnd < 0) continue;
    const header = part.subarray(0, headerEnd).toString("utf8");
    const nameMatch = /name="([^"]+)"/i.exec(header);
    if (!nameMatch) continue;
    const name = nameMatch[1]!;
    const body = part.subarray(headerEnd + 4);
    if (name === "file") {
      const typeMatch = /Content-Type:\s*([^\r\n]+)/i.exec(header);
      file = {
        body,
        contentType: typeMatch?.[1]?.trim() ?? "",
      };
    } else {
      fields[name] = body.toString("utf8");
    }
  }
  return { fields, file };
}

function mapImportError(error: unknown) {
  if (error instanceof SchemaValidationError) {
    return {
      status: 400,
      body: fail("VALIDATION_ERROR", error.message),
    };
  }
  if (error instanceof StudentImportError) {
    return {
      status: error.statusCode,
      body: fail(error.code, error.message),
    };
  }
  return null;
}

export async function studentRoutes(app: FastifyInstance) {
  app.addContentTypeParser(
    "multipart/form-data",
    { parseAs: "buffer" },
    (_req, body, done) => {
      done(null, body);
    },
  );

  app.get("/api/students", { preHandler: requireAuth }, async (req, reply) => {
    const query = req.query as { classId?: string };
    return reply.send(ok(listStudents(query.classId)));
  });

  app.get(
    "/api/students/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const student = getStudentById(id);
      if (!student) {
        return reply
          .status(404)
          .send(fail("STUDENT_NOT_FOUND", "未找到该学生。"));
      }
      return reply.send(ok(student));
    },
  );

  app.post(
    "/api/students/import/preview",
    { preHandler: requireAuth },
    async (req, reply) => {
      try {
        const header = String(req.headers["content-type"] ?? "");
        let classId = "";
        let text = "";
        let image: { body: Buffer; contentType: string } | undefined;
        if (header.toLowerCase().includes("multipart/form-data")) {
          const parsed = parseMultipartParts(
            Buffer.isBuffer(req.body) ? req.body : Buffer.from([]),
            header,
          );
          classId = (parsed.fields.classId ?? "").trim();
          text = parsed.fields.text ?? "";
          image = parsed.file;
        } else {
          const body = (req.body ?? {}) as { classId?: string; text?: string };
          classId = typeof body.classId === "string" ? body.classId.trim() : "";
          text = typeof body.text === "string" ? body.text : "";
        }
        if (!classId) {
          return reply
            .status(400)
            .send(fail("VALIDATION_ERROR", "班级ID和学生姓名不能为空。"));
        }
        const result = await previewStudentImport({ classId, text, image });
        return reply.send(ok(result));
      } catch (error) {
        const mapped = mapImportError(error);
        if (mapped) return reply.status(mapped.status).send(mapped.body);
        throw error;
      }
    },
  );

  app.post(
    "/api/students/batch",
    { preHandler: requireAuth },
    async (req, reply) => {
      try {
        const body = parseStudentBatchCreateRequest(req.body);
        const created = createStudentsBatch(body.classId, body.students);
        if (created.length === 0) {
          return reply
            .status(404)
            .send(fail("NOT_FOUND", "未找到该班级。"));
        }
        return reply.status(201).send(ok({ students: created }));
      } catch (error) {
        const mapped = mapImportError(error);
        if (mapped) return reply.status(mapped.status).send(mapped.body);
        throw error;
      }
    },
  );

  app.post("/api/students", { preHandler: requireAuth }, async (req, reply) => {
    const body = (req.body ?? {}) as {
      classId?: string;
      name?: string;
      gender?: string;
      studentNo?: string;
      aliases?: string[];
      notes?: string;
    };

    if (!body.classId || !body.name) {
      return reply
        .status(400)
        .send(fail("VALIDATION_ERROR", "班级ID和学生姓名不能为空。"));
    }

    const student = createStudent({
      classId: body.classId,
      name: body.name,
      gender: body.gender,
      studentNo: body.studentNo,
      aliases: body.aliases,
      notes: body.notes,
    });
    return reply.status(201).send(ok(student));
  });

  app.patch(
    "/api/students/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = (req.body ?? {}) as Record<string, unknown>;

      const student = updateStudent(id, {
        name: body.name as string,
        gender: body.gender as string,
        studentNo: body.studentNo as string,
        aliases: body.aliases as string[],
        notes: body.notes as string,
      });

      if (!student) {
        return reply
          .status(404)
          .send(fail("STUDENT_NOT_FOUND", "未找到该学生。"));
      }
      return reply.send(ok(student));
    },
  );

  app.delete(
    "/api/students/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const result = deleteStudent(id);
      if (!result.success) {
        if (result.reason) {
          return reply
            .status(409)
            .send(fail("STUDENT_HAS_RECORDS", result.reason));
        }
        return reply
          .status(404)
          .send(fail("STUDENT_NOT_FOUND", "未找到该学生。"));
      }
      return reply.send(ok({ deleted: true }));
    },
  );
}
