package main

// Privacy-friendly analytics: page views and link clicks, counted without cookies, local
// storage or stored IP addresses. A visitor is identified only within one UTC day, by a hash of
// (daily salt, IP, User-Agent). The salt is random, lives only in memory and is replaced each
// day, so visitors can't be followed across days or re-identified from the database.

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	maxEventPath   = 200
	maxEventTarget = 300
	maxEventRef    = 100
	eventRetention = 365 * 24 * time.Hour
)

// visitorHasher turns (IP, User-Agent) into a short id that is stable for one UTC day.
// The zero value is ready to use.
type visitorHasher struct {
	mu   sync.Mutex
	day  string
	salt [32]byte
	now  func() time.Time // for tests; nil means time.Now
}

func (h *visitorHasher) Hash(ip, ua string) string {
	h.mu.Lock()
	now := time.Now
	if h.now != nil {
		now = h.now
	}
	if day := now().UTC().Format("2006-01-02"); day != h.day {
		if _, err := rand.Read(h.salt[:]); err != nil {
			log.Printf("analytics salt: %v", err)
		}
		h.day = day
	}
	salt := h.salt
	h.mu.Unlock()

	sum := sha256.New()
	sum.Write(salt[:])
	sum.Write([]byte(ip))
	sum.Write([]byte{0})
	sum.Write([]byte(ua))
	return hex.EncodeToString(sum.Sum(nil)[:8])
}

// clientIP returns the visitor's address. Behind a reverse proxy, set TRUSTED_PROXY_HEADER to
// the header it fills in (X-Forwarded-For, CF-Connecting-IP, X-Real-IP, ...).
func (s *Server) clientIP(r *http.Request) string {
	if s.proxyHeader != "" {
		if v := r.Header.Get(s.proxyHeader); v != "" {
			first, _, _ := strings.Cut(v, ",")
			return strings.TrimSpace(first)
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// botMarkers are lower-case User-Agent substrings of crawlers, AI agents, link-preview fetchers
// and scripting tools. Generic words catch most; the rest are named because their UAs don't
// contain "bot", "crawl" or "spider".
var botMarkers = []string{
	// Generic.
	"bot", "crawl", "spider", "slurp", "preview", "headless", "monitor", "lighthouse",
	// AI agents and fetchers.
	"chatgpt-user", "oai-searchbot", "claude-user", "claude-searchbot", "anthropic-ai",
	"perplexity-user", "cohere-ai", "meta-externalagent", "meta-externalfetcher", "bytespider",
	"diffbot", "mistralai-user", "duckassistbot", "google-extended", "google-cloudvertexbot",
	"amazonbot", "applebot",
	// Link previews.
	"facebookexternalhit", "whatsapp", "iframely", "embedly",
	// Scripts, HTTP libraries and browser automation.
	"curl", "wget", "python", "go-http", "java/", "httpclient", "scrapy", "axios", "node-fetch",
	"okhttp", "httpx", "aiohttp", "phantomjs", "puppeteer", "playwright", "selenium",
}

// classifyUA buckets a User-Agent into a coarse device and browser, and spots obvious bots.
func classifyUA(ua string) (device, browser string, bot bool) {
	l := strings.ToLower(ua)
	if l == "" {
		return "", "", true
	}
	for _, m := range botMarkers {
		if strings.Contains(l, m) {
			return "", "", true
		}
	}
	device = "desktop"
	if strings.Contains(l, "mobi") || strings.Contains(l, "android") || strings.Contains(l, "iphone") || strings.Contains(l, "ipad") {
		device = "mobile"
	}
	switch {
	case strings.Contains(l, "edg/"):
		browser = "Edge"
	case strings.Contains(l, "opr/") || strings.Contains(l, "opera"):
		browser = "Opera"
	case strings.Contains(l, "firefox/") || strings.Contains(l, "fxios/"):
		browser = "Firefox"
	case strings.Contains(l, "chrome/") || strings.Contains(l, "crios/") || strings.Contains(l, "chromium/"):
		browser = "Chrome"
	case strings.Contains(l, "safari/"):
		browser = "Safari"
	default:
		browser = "Other"
	}
	return device, browser, false
}

// fromRealBrowser reports whether the request carries headers every browser's fetch() sends but
// simple scripts rarely bother to fake.
func fromRealBrowser(r *http.Request) bool {
	return r.Header.Get("Accept-Language") != "" && r.Header.Get("Sec-Fetch-Mode") == "cors"
}

// optedOut reports whether the browser asks not to be tracked (Global Privacy Control or DNT).
func optedOut(r *http.Request) bool {
	return r.Header.Get("Sec-GPC") == "1" || r.Header.Get("DNT") == "1"
}

// eventPath normalizes a page path: no query or fragment, cleaned, "/index.html" -> "/".
func eventPath(raw string) (string, bool) {
	if i := strings.IndexAny(raw, "?#"); i >= 0 {
		raw = raw[:i]
	}
	if !strings.HasPrefix(raw, "/") || len(raw) > maxEventPath {
		return "", false
	}
	p := path.Clean(raw)
	if path.Base(p) == "index.html" {
		p = path.Dir(p)
	}
	if strings.HasSuffix(raw, "/") && p != "/" {
		p += "/"
	}
	return p, true
}

// referrerHost keeps only the host of an external referrer.
func (s *Server) referrerHost(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return ""
	}
	host := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
	if host == strings.TrimPrefix(strings.ToLower(s.baseURL.Hostname()), "www.") || len(host) > maxEventRef {
		return ""
	}
	return host
}

type eventRequest struct {
	Kind   string `json:"kind"`
	Path   string `json:"path"`
	Target string `json:"target"`
	Ref    string `json:"ref"`
	Human  bool   `json:"human"` // set by analytics.js once a person is evidently there
}

// handleEvent records one page view or link click. Anything we choose not to count still gets
// 204, so the client can't tell (and needn't care).
func (s *Server) handleEvent(w http.ResponseWriter, r *http.Request) {
	var req eventRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	p, ok := eventPath(req.Path)
	if !ok || (req.Kind != "view" && req.Kind != "click") {
		writeError(w, http.StatusBadRequest, "invalid event")
		return
	}
	target := strings.TrimSpace(req.Target)
	if req.Kind == "click" && target == "" {
		writeError(w, http.StatusBadRequest, "invalid event")
		return
	}
	if len(target) > maxEventTarget {
		target = target[:maxEventTarget]
	}

	ua := r.Header.Get("User-Agent")
	device, browser, bot := classifyUA(ua)
	// Only real people are counted; anything else is accepted and dropped, never stored.
	if bot || !req.Human || !fromRealBrowser(r) || optedOut(r) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if v := s.viewer(r); v != nil && s.isOwner(*v) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	visitor := s.hasher.Hash(s.clientIP(r), ua)
	if s.eventLimiter != nil && !s.eventLimiter.Allow(visitor) {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	ev := Event{
		Time: time.Now(), Kind: req.Kind, Path: p, Target: target,
		Visitor: visitor, Device: device, Browser: browser,
	}
	if req.Kind == "view" {
		ev.Referrer = s.referrerHost(req.Ref)
	}
	if err := s.store.InsertEvent(ev); err != nil {
		s.serverError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ── Storage ──

type Event struct {
	Time                                                   time.Time
	Kind, Path, Target, Referrer, Visitor, Device, Browser string
}

func (s *Store) InsertEvent(e Event) error {
	_, err := s.db.Exec(`INSERT INTO events (ts, kind, path, target, referrer, visitor, device, browser)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		e.Time.Unix(), e.Kind, e.Path, e.Target, e.Referrer, e.Visitor, e.Device, e.Browser)
	return err
}

func (s *Store) DeleteEventsBefore(t time.Time) error {
	_, err := s.db.Exec(`DELETE FROM events WHERE ts < ?`, t.Unix())
	return err
}

// ── Dashboard ──

type statRow struct {
	Label    string
	Count    int
	Visitors int
	Pct      int // share of the largest row, for the bar width
}

type statDay struct {
	Date        string
	Views       int
	Visitors    int
	ViewsPct    int
	VisitorsPct int
}

type statsPage struct {
	Days                    int
	Ranges                  []int
	Views, Visitors, Clicks int
	Daily                   []statDay
	Pages, Referrers, Links []statRow
	Devices, Browsers       []statRow
}

// Stats gathers everything the dashboard shows for events since `since`. Daily rows cover every
// day in the range, including empty ones, so the chart has no gaps.
func (s *Store) Stats(since time.Time, days int) (*statsPage, error) {
	out := &statsPage{Days: days}
	from := since.Unix()

	// Unique visitors only make sense per day (the salt changes daily), so the total is the sum
	// of daily uniques.
	err := s.db.QueryRow(`
		SELECT
			COALESCE(SUM(kind = 'view'), 0),
			COALESCE(SUM(kind = 'click'), 0),
			(SELECT COUNT(*) FROM (SELECT DISTINCT date(ts, 'unixepoch'), visitor FROM events WHERE ts >= ?1))
		FROM events WHERE ts >= ?1`, from).Scan(&out.Views, &out.Clicks, &out.Visitors)
	if err != nil {
		return nil, fmt.Errorf("totals: %w", err)
	}

	byDay := map[string]statDay{}
	rows, err := s.db.Query(`
		SELECT date(ts, 'unixepoch') AS d, SUM(kind = 'view'), COUNT(DISTINCT visitor)
		FROM events WHERE ts >= ? GROUP BY d`, from)
	if err != nil {
		return nil, fmt.Errorf("daily: %w", err)
	}
	for rows.Next() {
		var d statDay
		if err := rows.Scan(&d.Date, &d.Views, &d.Visitors); err != nil {
			rows.Close()
			return nil, err
		}
		byDay[d.Date] = d
	}
	rows.Close()
	maxDay := 1
	for day := since.UTC(); !day.After(time.Now().UTC()); day = day.AddDate(0, 0, 1) {
		key := day.Format("2006-01-02")
		d := byDay[key]
		d.Date = key
		out.Daily = append(out.Daily, d)
		maxDay = max(maxDay, d.Views, d.Visitors)
	}
	for i := range out.Daily {
		out.Daily[i].ViewsPct = out.Daily[i].Views * 100 / maxDay
		out.Daily[i].VisitorsPct = out.Daily[i].Visitors * 100 / maxDay
	}

	top := func(query string, limit int) ([]statRow, error) {
		rows, err := s.db.Query(query, from, limit)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var list []statRow
		for rows.Next() {
			var r statRow
			if err := rows.Scan(&r.Label, &r.Count, &r.Visitors); err != nil {
				return nil, err
			}
			list = append(list, r)
		}
		if len(list) > 0 {
			for i := range list {
				list[i].Pct = list[i].Count * 100 / max(list[0].Count, 1)
			}
		}
		return list, rows.Err()
	}
	const group = ` COUNT(*) AS n, COUNT(DISTINCT date(ts, 'unixepoch') || visitor) FROM events WHERE ts >= ? `
	queries := []struct {
		dst   *[]statRow
		sql   string
		limit int
	}{
		{&out.Pages, `SELECT path,` + group + `AND kind = 'view' GROUP BY path ORDER BY n DESC LIMIT ?`, 20},
		{&out.Referrers, `SELECT referrer,` + group + `AND kind = 'view' AND referrer != '' GROUP BY referrer ORDER BY n DESC LIMIT ?`, 15},
		{&out.Links, `SELECT target,` + group + `AND kind = 'click' GROUP BY target ORDER BY n DESC LIMIT ?`, 25},
		{&out.Devices, `SELECT device,` + group + `AND kind = 'view' GROUP BY device ORDER BY n DESC LIMIT ?`, 5},
		{&out.Browsers, `SELECT browser,` + group + `AND kind = 'view' GROUP BY browser ORDER BY n DESC LIMIT ?`, 8},
	}
	for _, q := range queries {
		list, err := top(q.sql, q.limit)
		if err != nil {
			return nil, fmt.Errorf("top: %w", err)
		}
		*q.dst = list
	}
	return out, nil
}

var statRanges = []int{7, 30, 90, 365}

// handleStats serves the owner-only dashboard. Everyone else gets a plain 404.
func (s *Server) handleStats(w http.ResponseWriter, r *http.Request) {
	v := s.viewer(r)
	if v == nil || !s.isOwner(*v) {
		http.NotFound(w, r)
		return
	}
	days := 30
	if d, err := strconv.Atoi(r.URL.Query().Get("days")); err == nil {
		for _, allowed := range statRanges {
			if d == allowed {
				days = d
			}
		}
	}
	today := time.Now().UTC().Truncate(24 * time.Hour)
	page, err := s.store.Stats(today.AddDate(0, 0, -(days-1)), days)
	if err != nil {
		log.Printf("stats: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	page.Ranges = statRanges
	w.Header().Set("Cache-Control", "no-store")
	s.renderTemplate(w, http.StatusOK, "stats.html", page)
}
