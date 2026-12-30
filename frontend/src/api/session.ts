import request from './request'
import type {
  ReviewSession,
  ReviewProgress,
  ProgressEvent,
  SessionListResult,
  SessionListOptions,
} from '@/types/session'

export type {
  ReviewSession,
  AgentResult,
  Finding,
  Warning,
  Discussion,
  DiscussionEntry,
  FinalReport,
  Requirements,
  RequirementsCoverage,
  RequirementCoverage,
  SessionMetadata,
  ProgressEvent,
  AgentStatus,
  ReviewProgress,
  PhaseInfo,
  SessionListResult,
  SessionListOptions,
} from '@/types/session'

/**
 * 全局会话列表（跨 review 的所有审查会话）。
 * 独立命名导出，供 Sessions.vue 列表页使用。
 */
export async function listAllSessions(params: SessionListOptions = {}): Promise<SessionListResult> {
  return request.get('/sessions', { params }) as any
}

// Session API（仅保留前端实际使用的读取/创建/取消操作；
// 其余 update*/complete*/fail*/getActiveSession 等是后端写入路径，前端从不调用，已移除。）
export const sessionApi = {
  getSessions(reviewId: string): Promise<{ sessions: ReviewSession[] }> {
    return request.get(`/reviews/${reviewId}/sessions`)
  },

  getSession(reviewId: string, sessionId: string): Promise<ReviewSession> {
    return request.get(`/reviews/${reviewId}/sessions/${sessionId}`)
  },

  createSession(reviewId: string): Promise<ReviewSession> {
    return request.post(`/reviews/${reviewId}/sessions`)
  },

  cancelSession(reviewId: string, sessionId: string): Promise<void> {
    return request.post(`/reviews/${reviewId}/sessions/${sessionId}/cancel`)
  },
}

// Progress API
export const progressApi = {
  async getProgress(reviewId: string): Promise<ReviewProgress | null> {
    try {
      const response: any = await request.get(`/reviews/${reviewId}/progress/status`)
      return response?.progress || response || null
    } catch (error: any) {
      // 404 表示没有活跃的 review，返回 null 而不是抛出错误
      if (error?.response?.status === 404 || error?.message?.includes('no active review')) {
        return null
      }
      throw error
    }
  },

  getActiveReviews(): Promise<{
    reviews: Array<{
      review_id: string
      session_id: string
      round: number
      phase: string
      status: string
      progress: number
      start_time: string
      updated_at: string
    }>
    total: number
  }> {
    return request.get('/progress/active')
  },

  /**
   * 换取进度 WebSocket 握手票据（短时效、绑定 reviewId）。
   * 浏览器 WebSocket 无法携带 Authorization 头，需先经已鉴权的 REST 端点取票。
   */
  async getProgressTicket(reviewId: string): Promise<string> {
    const response: any = await request.get(`/reviews/${reviewId}/progress/ticket`)
    return response?.ticket || ''
  },

  /**
   * 连接 review 实时进度 WebSocket。
   *
   * 先换取短时效 ticket，再以 ?ticket= 发起同源升级（零凭据/跨站升级会被拒绝）。
   * 返回一个控制对象，调用方可通过 close() 主动断开（不会触发 onClose 回调，
   * 避免断开后误重连）。onMessage 收到的是已 JSON.parse 的事件对象。
   */
  connectProgress(
    reviewId: string,
    onMessage: (event: ProgressEvent) => void,
    handlers?: { onClose?: () => void; onError?: () => void },
  ): { close: () => void } {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'

    let closed = false
    let ws: WebSocket | null = null

    const open = (ticket: string) => {
      if (closed) return
      const query = ticket ? `?ticket=${encodeURIComponent(ticket)}` : ''
      const wsUrl = `${protocol}//${window.location.host}/api/v1/reviews/${reviewId}/progress${query}`
      const socket = new WebSocket(wsUrl)
      ws = socket

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data)
          onMessage(data)
        } catch {
          // 忽略无法解析的消息
        }
      }

      socket.onerror = () => {
        handlers?.onError?.()
      }

      socket.onclose = () => {
        if (!closed) handlers?.onClose?.()
      }
    }

    progressApi.getProgressTicket(reviewId).then(
      (ticket) => open(ticket),
      () => {
        if (closed) return
        handlers?.onError?.()
        handlers?.onClose?.()
      },
    )

    return {
      close() {
        closed = true
        if (!ws) return
        ws.onclose = null
        ws.onmessage = null
        ws.onerror = null
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close()
        }
        ws = null
      },
    }
  },
}
