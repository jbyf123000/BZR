import type { Student, StudentCandidate } from "@bzr/shared";

export type CapturePurpose = "record" | "query";

export function homeCaptureAction(
  purpose: CapturePurpose,
): "prepare_confirmation" | "query" {
  return purpose === "query" ? "query" : "prepare_confirmation";
}

export function matchStudentsFromTranscript(
  transcript: string,
  students: Student[],
): StudentCandidate[] {
  const candidates: StudentCandidate[] = [];
  const seen = new Set<string>();
  for (const student of students) {
    const hitName = transcript.includes(student.name);
    const hitAlias = student.aliases.find((alias) => alias && transcript.includes(alias));
    if (!hitName && !hitAlias) continue;
    if (seen.has(student.id)) continue;
    seen.add(student.id);
    candidates.push({
      studentId: student.id,
      name: student.name,
      confidence: hitName ? 0.95 : 0.85,
      reason: hitName ? "姓名精确匹配" : `别名匹配：${hitAlias}`,
    });
  }
  return candidates;
}

