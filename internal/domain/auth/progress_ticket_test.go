package auth

import (
	"strings"
	"testing"
	"time"
)

func TestProgressTicketLifecycle(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	ticket := IssueProgressTicket("secret", "01HXREVIEW", now)
	if ticket == "" {
		t.Fatal("expected non-empty ticket")
	}
	if !VerifyProgressTicket("secret", "01HXREVIEW", ticket, now) {
		t.Fatal("expected freshly issued ticket to verify")
	}
	if !VerifyProgressTicket("secret", "01HXREVIEW", ticket, now.Add(ProgressTicketTTL)) {
		t.Fatal("expected ticket valid at expiry boundary")
	}
	if VerifyProgressTicket("secret", "01HXREVIEW", ticket, now.Add(ProgressTicketTTL+time.Second)) {
		t.Fatal("expected expired ticket to be rejected")
	}
}

func TestProgressTicketRejectsBindingMismatch(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	ticket := IssueProgressTicket("secret", "review-A", now)
	dot := strings.Index(ticket, ".")
	sig := ticket[dot+1:]
	cases := []struct {
		name     string
		secret   string
		reviewID string
		ticket   string
	}{
		{"other review id", "secret", "review-B", ticket},
		{"other secret", "other-secret", "review-A", ticket},
		{"tampered signature", "secret", "review-A", ticket + "0"},
		{"tampered expiry", "secret", "review-A", "99999999999." + sig},
		{"missing dot", "secret", "review-A", ticket[:dot]},
		{"empty ticket", "secret", "review-A", ""},
		{"empty secret", "", "review-A", ticket},
		{"empty review id", "secret", "", ticket},
		{"non numeric expiry", "secret", "review-A", "abc.deadbeef"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if VerifyProgressTicket(tc.secret, tc.reviewID, tc.ticket, now) {
				t.Fatalf("expected ticket rejected")
			}
		})
	}
	if IssueProgressTicket("", "review-A", now) != "" {
		t.Fatal("expected empty ticket when secret is empty")
	}
	if IssueProgressTicket("secret", "", now) != "" {
		t.Fatal("expected empty ticket when review id is empty")
	}
}
