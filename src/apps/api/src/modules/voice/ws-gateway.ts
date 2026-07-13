import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import {
  createVoiceSession,
  updateVoiceSession,
} from "./service.js";
import {
  SESSION_COOKIE_NAME,
  isSessionValid,
} from "../auth/service.js";

interface AudioStartMessage {
  type: "start";
  clientSessionId: string;
  audio: {
    format: string;
    sampleRate: number;
  };
}

interface AudioChunkMessage {
  type: "audio_chunk";
  seq: number;
  timestampMs: number;
  dataBase64: string;
}

interface AudioStopMessage {
  type: "stop";
  lastSeq: number;
}

interface AudioCancelMessage {
  type: "cancel";
}

type ClientMessage =
  | AudioStartMessage
  | AudioChunkMessage
  | AudioStopMessage
  | AudioCancelMessage;

function verifyWebSocketAuth(req: FastifyRequest): boolean {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return false;

  const cookies = cookieHeader.split(";").reduce(
    (acc, pair) => {
      const [key, ...rest] = pair.split("=");
      acc[key.trim()] = rest.join("=").trim();
      return acc;
    },
    {} as Record<string, string>,
  );

  return isSessionValid(cookies[SESSION_COOKIE_NAME]);
}

export function registerVoiceWebSocket(app: FastifyInstance) {
  app.get("/api/voice/stream", { websocket: true }, (socket, req) => {
    if (!verifyWebSocketAuth(req)) {
      socket.close(4001, "未授权访问");
      return;
    }

    let serverSessionId: string | null = null;

    socket.on("message", (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        socket.send(
          JSON.stringify({
            type: "error",
            code: "INVALID_MESSAGE",
            message: "消息格式错误。",
          }),
        );
        return;
      }

      switch (msg.type) {
        case "start": {
          const session = createVoiceSession();
          serverSessionId = session.id;
          socket.send(
            JSON.stringify({
              type: "session_started",
              sessionId: session.id,
            }),
          );

          setTimeout(() => {
            if (socket.readyState === 1) {
              socket.send(
                JSON.stringify({
                  type: "partial_transcript",
                  text: "正在听取...",
                  isStable: false,
                }),
              );
            }
          }, 500);
          break;
        }

        case "audio_chunk": {
          socket.send(
            JSON.stringify({
              type: "ack",
              seq: msg.seq,
            }),
          );
          break;
        }

        case "stop": {
          if (serverSessionId) {
            updateVoiceSession(serverSessionId, {
              status: "completed",
              finalTranscript: "（模拟转写）老师刚才说的话会在这里显示。",
            });
          }
          socket.send(
            JSON.stringify({
              type: "final_transcript",
              text: "（模拟转写）老师刚才说的话会在这里显示。",
            }),
          );
          break;
        }

        case "cancel": {
          if (serverSessionId) {
            updateVoiceSession(serverSessionId, {
              status: "cancelled",
            });
          }
          socket.send(
            JSON.stringify({
              type: "cancelled",
            }),
          );
          break;
        }

        default: {
          socket.send(
            JSON.stringify({
              type: "error",
              code: "UNKNOWN_TYPE",
              message: "未知消息类型。",
            }),
          );
        }
      }
    });

    socket.on("close", () => {
      if (serverSessionId) {
        updateVoiceSession(serverSessionId, {
          status: "completed",
        });
      }
    });

    socket.on("error", () => {
      if (serverSessionId) {
        updateVoiceSession(serverSessionId, {
          status: "failed",
          errorCode: "WS_ERROR",
          errorMessage: "WebSocket 连接错误。",
        });
      }
    });
  });
}
