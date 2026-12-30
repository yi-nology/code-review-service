package middleware

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/cloudwego/hertz/pkg/app"
	authdomain "github.com/yi-nology/code-review-service/internal/domain/auth"
)

// newProgressWSContext 构造一个指向进度 WS 路由的请求上下文。
func newProgressWSContext(path, ticket, bearer string, withUpgrade bool) *app.RequestContext {
	ctx := app.NewContext(16)
	ctx.Request.SetMethod("GET")
	ctx.Request.URI().SetPath(path)
	ctx.Request.URI().SetQueryString("")
	if ticket != "" {
		ctx.Request.URI().SetQueryString("ticket=" + ticket)
	}
	if bearer != "" {
		ctx.Request.Header.Set("Authorization", "Bearer "+bearer)
	}
	if withUpgrade {
		ctx.Request.Header.Set("Upgrade", "websocket")
		ctx.Request.Header.Set("Connection", "Upgrade")
	}
	return ctx
}

// TestProgressWSRequiresCredential 回归 #28：无凭据（无 Origin、无 Bearer、无 ticket）
// 的 WS 升级必须被鉴权中间件 401 拒绝，不能再按 /progress 后缀整体跳过。
func TestProgressWSRequiresCredential(t *testing.T) {
	const fallbackToken = "fallback-secret"
	dbToken := "db-plain-token"
	src := &fakeTokenSource{names: map[string]string{sha256Hex(dbToken): "ci-bot"}}
	multi := MultiTokenAuth(src, fallbackToken)
	single := BearerTokenAuth(fallbackToken)
	now := time.Now()
	validTicket := authdomain.IssueProgressTicket(fallbackToken, "01HX", now)
	otherReviewTicket := authdomain.IssueProgressTicket(fallbackToken, "01HY", now)
	expiredTicket := authdomain.IssueProgressTicket(fallbackToken, "01HX", now.Add(-authdomain.ProgressTicketTTL-time.Minute))

	cases := []struct {
		name   string
		mw     app.HandlerFunc
		path   string
		ticket string
		bearer string
		ws     bool
		wantOK bool
	}{
		{"multi ws no credential rejected", multi, "/api/v1/reviews/01HX/progress", "", "", true, false},
		{"single ws no credential rejected", single, "/api/v1/reviews/01HX/progress", "", "", true, false},
		{"multi ws forged ticket rejected", multi, "/api/v1/reviews/01HX/progress", "9999999999.deadbeef", "", true, false},
		{"single ws forged ticket rejected", single, "/api/v1/reviews/01HX/progress", "9999999999.deadbeef", "", true, false},
		// ticket 不能用于非升级的普通 REST 请求。
		{"multi non-upgrade with ticket rejected", multi, "/api/v1/reviews/01HX/progress", "9999999999.deadbeef", "", false, false},
		{"single non-upgrade with ticket rejected", single, "/api/v1/reviews/01HX/progress", "9999999999.deadbeef", "", false, false},
		// 合法 Bearer 客户端路径保留（非浏览器客户端带 Authorization 升级）。
		{"multi ws valid db bearer passes", multi, "/api/v1/reviews/01HX/progress", "", dbToken, true, true},
		{"multi ws valid fallback bearer passes", multi, "/api/v1/reviews/01HX/progress", "", fallbackToken, true, true},
		{"single ws valid bearer passes", single, "/api/v1/reviews/01HX/progress", "", fallbackToken, true, true},
		{"multi ws wrong bearer rejected", multi, "/api/v1/reviews/01HX/progress", "", "wrong-token", true, false},
		{"single ws wrong bearer rejected", single, "/api/v1/reviews/01HX/progress", "", "wrong-token", true, false},
		// 合法短时效 ticket 路径（浏览器同源 WS 升级）。
		{"multi ws valid ticket passes", multi, "/api/v1/reviews/01HX/progress", validTicket, "", true, true},
		{"single ws valid ticket passes", single, "/api/v1/reviews/01HX/progress", validTicket, "", true, true},
		// ticket 必须绑定 review ID，且过期即拒绝。
		{"multi ws ticket for other review rejected", multi, "/api/v1/reviews/01HX/progress", otherReviewTicket, "", true, false},
		{"single ws ticket for other review rejected", single, "/api/v1/reviews/01HX/progress", otherReviewTicket, "", true, false},
		{"multi ws expired ticket rejected", multi, "/api/v1/reviews/01HX/progress", expiredTicket, "", true, false},
		{"single ws expired ticket rejected", single, "/api/v1/reviews/01HX/progress", expiredTicket, "", true, false},
		// ticket 只能用于 /progress 精确路由，不能用于 /progress/status 等其他路由。
		{"multi ticket not accepted on progress status", multi, "/api/v1/reviews/01HX/progress/status", validTicket, "", false, false},
		{"single ticket not accepted on progress status", single, "/api/v1/reviews/01HX/progress/status", validTicket, "", false, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := newProgressWSContext(tc.path, tc.ticket, tc.bearer, tc.ws)
			tc.mw(context.Background(), ctx)
			passed := !ctx.IsAborted()
			if passed != tc.wantOK {
				t.Fatalf("passed=%v want=%v (status=%d)", passed, tc.wantOK, ctx.Response.StatusCode())
			}
			if !tc.wantOK && ctx.Response.StatusCode() != http.StatusUnauthorized {
				t.Fatalf("expected 401, got %d", ctx.Response.StatusCode())
			}
		})
	}
}
