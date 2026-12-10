package main

import (
	"io"
	"strings"
	"testing"
	"time"
)

const firefoxUA = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"

func countEvents(t *testing.T, e *testEnv) int {
	t.Helper()
	var n int
	if err := e.server.store.db.QueryRow(`SELECT COUNT(*) FROM events`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// event posts like analytics.js from a real browser would; headers override (or, set to "",
// remove) the browser's.
func (cl *client) event(body map[string]any, headers map[string]string) int {
	cl.env.t.Helper()
	if _, ok := body["human"]; !ok {
		body["human"] = true
	}
	h := map[string]string{"User-Agent": firefoxUA, "Accept-Language": "en-US,en;q=0.9", "Sec-Fetch-Mode": "cors"}
	for k, v := range headers {
		h[k] = v
	}
	return cl.do("POST", "/api/event", body, h).StatusCode
}

func TestEventRecorded(t *testing.T) {
	e := newTestEnv(t)
	anon := e.anon()

	if got := anon.event(map[string]any{"kind": "view", "path": "/index.html", "ref": "https://www.google.com/search?q=x"}, nil); got != 204 {
		t.Fatalf("view: %d", got)
	}
	if got := anon.event(map[string]any{"kind": "click", "path": "/", "target": "github.com/shantz14"}, nil); got != 204 {
		t.Fatalf("click: %d", got)
	}
	// Our own host as referrer is dropped.
	anon.event(map[string]any{"kind": "view", "path": "/notes/x", "ref": e.srv.URL + "/"}, nil)

	rows, err := e.server.store.db.Query(`SELECT kind, path, target, referrer, device, browser, visitor FROM events ORDER BY id`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	type ev struct{ kind, path, target, ref, device, browser, visitor string }
	var got []ev
	for rows.Next() {
		var v ev
		rows.Scan(&v.kind, &v.path, &v.target, &v.ref, &v.device, &v.browser, &v.visitor)
		got = append(got, v)
	}
	if len(got) != 3 {
		t.Fatalf("got %d events", len(got))
	}
	if got[0].kind != "view" || got[0].path != "/" || got[0].ref != "google.com" || got[0].device != "desktop" || got[0].browser != "Firefox" {
		t.Errorf("view stored as %+v", got[0])
	}
	if got[1].kind != "click" || got[1].target != "github.com/shantz14" || got[1].ref != "" {
		t.Errorf("click stored as %+v", got[1])
	}
	if got[2].ref != "" {
		t.Errorf("self referrer kept: %q", got[2].ref)
	}
	if got[0].visitor == "" || got[0].visitor != got[1].visitor {
		t.Errorf("same visitor hashed differently: %q %q", got[0].visitor, got[1].visitor)
	}
	if strings.Contains(got[0].visitor, "127.0.0.1") {
		t.Error("raw IP stored")
	}
}

func TestEventRejectedOrSkipped(t *testing.T) {
	e := newTestEnv(t)
	anon := e.anon()
	view := map[string]any{"kind": "view", "path": "/"}

	// Validation.
	for _, body := range []map[string]any{
		{"kind": "hover", "path": "/"},
		{"kind": "view", "path": "notes"},
		{"kind": "click", "path": "/"},
	} {
		if got := anon.event(body, nil); got != 400 {
			t.Errorf("%v: got %d, want 400", body, got)
		}
	}
	// Cross-site and non-JSON requests are blocked by the guard.
	if got := anon.event(view, map[string]string{"Origin": "https://evil.example"}); got != 403 {
		t.Errorf("cross-origin: %d", got)
	}
	if got := anon.event(view, map[string]string{"Content-Type": "text/plain"}); got != 415 {
		t.Errorf("text/plain: %d", got)
	}
	// Accepted but not stored: privacy signals, bots, the owner.
	anon.event(view, map[string]string{"Sec-GPC": "1"})
	anon.event(view, map[string]string{"DNT": "1"})
	anon.event(view, map[string]string{"User-Agent": "Googlebot/2.1 (+http://www.google.com/bot.html)"})
	anon.event(view, map[string]string{"User-Agent": ""})
	// Not from analytics.js, or not from a real browser's fetch().
	anon.event(map[string]any{"kind": "view", "path": "/", "human": false}, nil)
	anon.event(view, map[string]string{"Accept-Language": ""})
	anon.event(view, map[string]string{"Sec-Fetch-Mode": ""})
	anon.event(view, map[string]string{"Sec-Fetch-Mode": "navigate"})
	// AI agents and link-preview fetchers that don't say "bot".
	for _, ua := range []string{
		"Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot)",
		"Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)",
		"meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
		"facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
		"Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)",
		"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0 Safari/537.36",
	} {
		anon.event(map[string]any{"kind": "view", "path": "/"}, map[string]string{"User-Agent": ua})
	}
	e.login("shantz14").event(view, nil)
	if n := countEvents(t, e); n != 0 {
		t.Fatalf("stored %d events that should have been skipped", n)
	}
	// Other signed-in visitors are counted.
	e.login("alice").event(view, nil)
	if n := countEvents(t, e); n != 1 {
		t.Fatalf("alice's view: %d events", n)
	}
}

func TestEventRateLimit(t *testing.T) {
	e := newTestEnv(t)
	e.server.eventLimiter = newRateLimiter(3, time.Minute)
	anon := e.anon()
	for i := 0; i < 5; i++ {
		if got := anon.event(map[string]any{"kind": "view", "path": "/"}, nil); got != 204 {
			t.Fatalf("event %d: %d", i, got)
		}
	}
	if n := countEvents(t, e); n != 3 {
		t.Fatalf("stored %d events, want 3", n)
	}
}

func TestVisitorHashRotatesDaily(t *testing.T) {
	day := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	h := &visitorHasher{now: func() time.Time { return day }}
	a := h.Hash("1.2.3.4", "ua")
	if h.Hash("1.2.3.4", "ua") != a {
		t.Fatal("hash changed within a day")
	}
	if h.Hash("1.2.3.5", "ua") == a || h.Hash("1.2.3.4", "other") == a {
		t.Fatal("different visitors collided")
	}
	day = day.Add(24 * time.Hour)
	if h.Hash("1.2.3.4", "ua") == a {
		t.Fatal("hash survived the daily salt rotation")
	}
}

func TestClassifyUA(t *testing.T) {
	cases := []struct{ ua, device, browser string }{
		{firefoxUA, "desktop", "Firefox"},
		{"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1", "mobile", "Safari"},
		{"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0", "desktop", "Edge"},
		{"Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36", "mobile", "Chrome"},
	}
	for _, c := range cases {
		d, b, bot := classifyUA(c.ua)
		if bot || d != c.device || b != c.browser {
			t.Errorf("%s: got %s/%s bot=%v", c.ua, d, b, bot)
		}
	}
	for _, ua := range []string{
		"curl/8.0", "python-requests/2.32", "axios/1.7", "Scrapy/2.11 (+https://scrapy.org)",
		"Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)",
		"Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
		"Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)",
		"Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot)",
		"Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
		"facebookexternalhit/1.1", "WhatsApp/2.23.20.0", "Slackbot-LinkExpanding 1.0",
	} {
		if _, _, bot := classifyUA(ua); !bot {
			t.Errorf("%q not treated as bot", ua)
		}
	}
}

func TestEventRetention(t *testing.T) {
	e := newTestEnv(t)
	st := e.server.store
	st.InsertEvent(Event{Time: time.Now().Add(-400 * 24 * time.Hour), Kind: "view", Path: "/", Visitor: "a", Device: "desktop", Browser: "Firefox"})
	st.InsertEvent(Event{Time: time.Now(), Kind: "view", Path: "/", Visitor: "b", Device: "desktop", Browser: "Firefox"})
	if err := st.DeleteEventsBefore(time.Now().Add(-eventRetention)); err != nil {
		t.Fatal(err)
	}
	if n := countEvents(t, e); n != 1 {
		t.Fatalf("%d events after cleanup, want 1", n)
	}
}

func TestStatsPage(t *testing.T) {
	e := newTestEnv(t)
	e.anon().event(map[string]any{"kind": "view", "path": "/notes/docker", "ref": "https://news.ycombinator.com/item?id=1"}, nil)
	e.anon().event(map[string]any{"kind": "click", "path": "/", "target": "copy:email"}, nil)

	if got := e.anon().do("GET", "/stats", nil, nil).StatusCode; got != 404 {
		t.Errorf("signed out: %d", got)
	}
	if got := e.login("alice").do("GET", "/stats", nil, nil).StatusCode; got != 404 {
		t.Errorf("alice: %d", got)
	}
	resp := e.login("shantz14").expect(200, "GET", "/stats?days=7", nil)
	body, _ := io.ReadAll(resp.Body)
	for _, want := range []string{"/notes/docker", "news.ycombinator.com", "copy:email", `aria-current="true">7d`} {
		if !strings.Contains(string(body), want) {
			t.Errorf("stats page missing %q", want)
		}
	}
}
