package middleware

import (
	"crypto/subtle"
	"strings"
	"time"

	"github.com/cloudwego/hertz/pkg/app"
	authdomain "github.com/yi-nology/code-review-service/internal/domain/auth"
)

const (
	progressWSPathPrefix = "/api/v1/reviews/"
	progressWSPathSuffix = "/progress"
)

// progressReviewIDFromPath 从精确进度 WS 路径提取 review ID。
// 仅匹配 /api/v1/reviews/<单段ID>/progress；其他以 /progress 结尾的路径
// （含 /progress/status、多段路径或空 ID）一律不匹配。
func progressReviewIDFromPath(path string) (string, bool) {
	if !strings.HasPrefix(path, progressWSPathPrefix) || !strings.HasSuffix(path, progressWSPathSuffix) {
		return "", false
	}
	rest := strings.TrimSuffix(strings.TrimPrefix(path, progressWSPathPrefix), progressWSPathSuffix)
	if rest == "" || strings.Contains(rest, "/") {
		return "", false
	}
	return rest, true
}

// isProgressWSRequest 判断是否为进度 WS 升级请求：
// 精确路由 GET /api/v1/reviews/{id}/progress 且带 Upgrade: websocket。
func isProgressWSRequest(c *app.RequestContext) bool {
	if !c.IsGet() {
		return false
	}
	if _, ok := progressReviewIDFromPath(string(c.Request.URI().Path())); !ok {
		return false
	}
	return headerContainsToken(string(c.GetHeader("Upgrade")), "websocket")
}

// headerContainsToken 大小写不敏感判断逗号分隔头中是否包含指定 token。
func headerContainsToken(header, want string) bool {
	for _, part := range strings.Split(header, ",") {
		if strings.EqualFold(strings.TrimSpace(part), want) {
			return true
		}
	}
	return false
}

// authorizeProgressWSRequest 校验进度 WS 升级请求（单 token 路径）的凭据：
//   - Authorization: Bearer <token>（非浏览器客户端，兼容既有 Bearer 路径）；
//   - 或 ?ticket= 短时效票据（浏览器，票据绑定路径中的 review ID）。
func authorizeProgressWSRequest(c *app.RequestContext, serviceToken string) bool {
	if bearer := extractBearerToken(c); bearer != "" {
		return serviceToken != "" && subtle.ConstantTimeCompare([]byte(bearer), []byte(serviceToken)) == 1
	}
	reviewID, ok := progressReviewIDFromPath(string(c.Request.URI().Path()))
	if !ok {
		return false
	}
	return authdomain.VerifyProgressTicket(serviceToken, reviewID, string(c.Query("ticket")), time.Now())
}
