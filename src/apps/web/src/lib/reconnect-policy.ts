// WS 断线重连决策纯函数：从 useVoiceStream 抽取，零 DOM 依赖，可单测
// 决策规则（与 useVoiceStream.ts onclose 内联逻辑一一对应）：
//   用户主动 cancel/stop → ignore（不重连不降级）
//   达到上限或离线 → fallback（降级 Phase 2）
//   否则 → reconnect，指数退避 delay = base * 2^(nextAttempt-1)

export interface ReconnectDecisionInput {
  cancelled: boolean; // 用户已取消
  stopped: boolean; // 用户已主动 stop
  attempt: number; // 已发生的重连次数（0=首次断开）
  online: boolean; // navigator.onLine
  maxAttempts: number; // 最大自动重连次数
  baseDelayMs: number; // 退避基数
}

export type ReconnectDecision =
  | { action: "reconnect"; delayMs: number; nextAttempt: number }
  | { action: "fallback" }
  | { action: "ignore" };

export function decideReconnect(
  input: ReconnectDecisionInput,
): ReconnectDecision {
  if (input.cancelled || input.stopped) {
    return { action: "ignore" };
  }
  if (input.attempt >= input.maxAttempts || !input.online) {
    return { action: "fallback" };
  }
  const nextAttempt = input.attempt + 1;
  const delayMs = input.baseDelayMs * Math.pow(2, nextAttempt - 1);
  return { action: "reconnect", delayMs, nextAttempt };
}
