package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"strings"
	"time"
)

// ProgressTicketTTL 是进度 WebSocket 握手票据（ticket）的有效期。
// 票据由已鉴权的 REST 接口签发、绑定单个 reviewID；有效期只需覆盖
// 「取票 → 发起 WS 升级」的窗口，越短暴露面越小。
const ProgressTicketTTL = 30 * time.Second

// IssueProgressTicket 为指定 reviewID 签发短时效进度 WS 握手票据。
// 格式为 过期Unix秒 + "." + hex(HMAC-SHA256(secret, reviewID + "\n" + 过期秒))。
// 采用无状态 HMAC：多副本部署无需共享票据存储（各副本共用同一服务密钥）。
// secret 或 reviewID 为空时返回空串（调用方 fail closed）。
func IssueProgressTicket(secret, reviewID string, now time.Time) string {
	if secret == "" || reviewID == "" {
		return ""
	}
	payload := strconv.FormatInt(now.Add(ProgressTicketTTL).Unix(), 10)
	return payload + "." + signProgressTicket(secret, reviewID, payload)
}

// VerifyProgressTicket 校验 ticket 是否由 secret 为 reviewID 签发且未过期。
// 参数为空、格式非法、签名不匹配或已过期一律返回 false（fail closed）。
func VerifyProgressTicket(secret, reviewID, ticket string, now time.Time) bool {
	if secret == "" || reviewID == "" || ticket == "" {
		return false
	}
	payload, sig, ok := strings.Cut(ticket, ".")
	if !ok || payload == "" || sig == "" {
		return false
	}
	exp, err := strconv.ParseInt(payload, 10, 64)
	if err != nil || now.Unix() > exp {
		return false
	}
	want := signProgressTicket(secret, reviewID, payload)
	return hmac.Equal([]byte(sig), []byte(want))
}

func signProgressTicket(secret, reviewID, payload string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(reviewID))
	mac.Write([]byte("\n"))
	mac.Write([]byte(payload))
	return hex.EncodeToString(mac.Sum(nil))
}
