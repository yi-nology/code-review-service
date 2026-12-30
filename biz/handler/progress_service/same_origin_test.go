package progress_service

import (
	"testing"

	"github.com/cloudwego/hertz/pkg/app"
)

func TestSameOrigin(t *testing.T) {
	tests := []struct {
		name   string
		origin string
		host   string
		ticket string
		auth   string
		want   bool
	}{
		// Origin 缺失（非浏览器客户端）必须 fail closed：仅当请求携带显式凭据
		//（ticket 或 Authorization，已由全局鉴权中间件核验）时才放行；
		// 零凭据的无 Origin 请求不能靠 sameOrigin 兜底放行。
		{"missing origin without credential rejected", "", "review.example.com", "", "", false},
		{"missing origin empty host without credential rejected", "", "", "", "", false},
		{"missing origin with ticket allowed", "", "review.example.com", "ticket-value", "", true},
		{"missing origin with bearer allowed", "", "review.example.com", "", "Bearer token", true},

		// 精确同源（各 scheme）。
		{"exact http", "http://review.example.com", "review.example.com", "", "", true},
		{"exact https", "https://review.example.com", "review.example.com", "", "", true},
		{"exact with port", "http://localhost:8081", "localhost:8081", "", "", true},
		{"exact ws", "ws://review.example.com", "review.example.com", "", "", true},
		{"exact wss", "wss://review.example.com:9443", "review.example.com:9443", "", "", true},

		// 前缀/后缀伪装必须拒绝（CSWSH 修复点）。
		{"attacker subdomain suffix", "http://review.example.com.attacker.io", "review.example.com", "", "", false},
		{"attacker prefix", "http://attacker-review.example.com", "review.example.com", "", "", false},
		{"attacker contains", "http://review.example.com.attacker.io:8080", "review.example.com", "", "", false},

		// host 部分不一致一律拒绝（即使携带凭据，跨站 Origin 也不能放行）。
		{"different host with ticket still rejected", "http://evil.io", "review.example.com", "ticket-value", "", false},
		{"port mismatch with bearer still rejected", "http://review.example.com:9000", "review.example.com", "", "Bearer token", false},

		// 非法输入 fail closed。
		{"missing host header", "http://review.example.com", "", "", "", false},
		{"origin without scheme", "review.example.com", "review.example.com", "", "", false},
		{"origin null literal", "null", "review.example.com", "", "", false},
		{"origin relative", "//review.example.com", "review.example.com", "", "", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ctx := app.NewContext(8)
			if tt.origin != "" {
				ctx.Request.Header.Set("Origin", tt.origin)
			}
			if tt.host != "" {
				ctx.Request.Header.Set("Host", tt.host)
			}
			if tt.ticket != "" {
				ctx.Request.URI().SetQueryString("ticket=" + tt.ticket)
			}
			if tt.auth != "" {
				ctx.Request.Header.Set("Authorization", tt.auth)
			}
			if got := sameOrigin(ctx); got != tt.want {
				t.Fatalf("sameOrigin(origin=%q, host=%q, ticket=%q, auth=%q) = %v, want %v", tt.origin, tt.host, tt.ticket, tt.auth, got, tt.want)
			}
		})
	}
}
