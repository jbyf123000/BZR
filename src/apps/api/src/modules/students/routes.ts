import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import {
  listStudents,
  getStudentById,
  createStudent,
  updateStudent,
  deleteStudent,
} from "./service.js";

export async function studentRoutes(app: FastifyInstance) {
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
