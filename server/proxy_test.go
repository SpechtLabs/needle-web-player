package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"testing/fstest"
)

const token = "0123456789abcdef0123456789abcdef"
const salt = "saltysalt1"

type seen struct {
	method, path string
	query, form  url.Values
	header       http.Header
}

type bench struct {
	calls []seen
	reply func(http.ResponseWriter, *http.Request)
	log   bytes.Buffer
	h     http.Handler
}

func setUp(t *testing.T) *bench {
	t.Helper()
	b := &bench{}
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		b.calls = append(b.calls, seen{r.Method, r.URL.Path, r.URL.Query(), r.PostForm, r.Header})
		if b.reply != nil {
			b.reply(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"subsonic-response":{"status":"ok"}}`)
	}))
	t.Cleanup(up.Close)
	u, err := upstreamURL(up.URL + "/music/")
	if err != nil {
		t.Fatal(err)
	}
	files := fstest.MapFS{"index.html": {Data: []byte("page")}, "assets/a.js": {Data: []byte("js")}, "assets/a.js.gz": {Data: []byte("gz")}}
	b.h = newHandler(u, "", nil, nil, files, slog.New(slog.NewTextHandler(&b.log, nil)), nil)
	return b
}

func signedIn(r *http.Request) *http.Request {
	raw, _ := json.Marshal(session{"demo", token, salt})
	r.AddCookie(&http.Cookie{Name: cookieName, Value: base64.RawURLEncoding.EncodeToString(raw)})
	return r
}

func (b *bench) do(r *http.Request) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	b.h.ServeHTTP(w, r)
	return w
}

func post(path, body string) *http.Request {
	r := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.Header.Set("X-Needle", "1")
	return r
}

func TestRefusesEverythingElse(t *testing.T) {
	b := setUp(t)
	for _, name := range []string{
		"createShare", "updateShare", "deleteShare", "getShares", "savePlayQueue", "savePlayQueueByIndex",
		"createUser", "updateUser", "deleteUser", "changePassword", "getUser", "getUsers", "startScan", "jukeboxControl", "createBookmark", "deleteBookmark",
		"createInternetRadioStation", "reportPlayback", "download", "getLyrics", "tokenInfo", "getStarred", "star.view",
		"stream.view", "Stream", "scrobble.view", "", "../api/user", "ping/../scrobble", "ping%2F..%2Fscrobble", "ping/", "createPlaylist;x",
	} {
		for _, method := range []string{http.MethodGet, http.MethodPost} {
			r := signedIn(httptest.NewRequest(method, "/", nil))
			r.URL = &url.URL{Path: "/rest/" + name}
			r.Header.Set("X-Needle", "1")
			if w := b.do(r); w.Code < 300 {
				t.Errorf("%s %q got %d", method, name, w.Code)
			}
		}
	}
	for _, path := range []string{"/api/user", "/auth/login", "/share/x", "/app/"} {
		if w := b.do(signedIn(httptest.NewRequest(http.MethodGet, path, nil))); w.Code != http.StatusNotFound {
			t.Errorf("%s got %d", path, w.Code)
		}
	}
	if len(b.calls) != 0 {
		t.Errorf("%d calls reached the server: %v", len(b.calls), b.calls)
	}
}

func TestForwardsWhatIsAllowed(t *testing.T) {
	b := setUp(t)
	for name, e := range allowed {
		r := httptest.NewRequest(http.MethodGet, "/rest/"+name, nil)
		if e.kind == writes {
			r = post("/rest/"+name, "")
		}
		b.calls = nil
		if w := b.do(signedIn(r)); w.Code != http.StatusOK {
			t.Errorf("%s got %d", name, w.Code)
		}
		if len(b.calls) != 1 || b.calls[0].path != "/music/rest/"+name+".view" {
			t.Errorf("%s: %v", name, b.calls)
		}
	}
}

func TestAddsTheTokenAndDropsWhatThePageMadeUp(t *testing.T) {
	b := setUp(t)
	b.do(signedIn(httptest.NewRequest(http.MethodGet, "/rest/stream?id=1&format=raw&u=admin&p=x&t=y&s=z&apiKey=k&f=jsonp&callback=x&c=other", nil)))
	want := url.Values{"id": {"1"}, "format": {"raw"}, "u": {"demo"}, "t": {token}, "s": {salt}, "v": {apiVersion}, "c": {clientName}, "f": {"json"}}
	if got := b.calls[0].query.Encode(); got != want.Encode() {
		t.Errorf("sent %s", got)
	}
}

func TestPlaylistChangesTravelInTheBody(t *testing.T) {
	b := setUp(t)
	b.do(signedIn(post("/rest/updatePlaylist", "playlistId=p&songIdToAdd=a&songIdToAdd=b&public=true&comment=x")))
	c := b.calls[0]
	if c.method != http.MethodPost || len(c.query) != 0 {
		t.Errorf("%s with query %v", c.method, c.query)
	}
	if got := c.form["songIdToAdd"]; len(got) != 2 || c.form.Get("t") != token {
		t.Errorf("form %v", c.form)
	}
	if c.form.Has("public") || c.form.Get("comment") != "x" {
		t.Error("sharing went through, or the comment didn't")
	}
	b.calls = nil
	if w := b.do(signedIn(httptest.NewRequest(http.MethodGet, "/rest/deletePlaylist?id=p", nil))); w.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET got %d", w.Code)
	}
	if w := b.do(signedIn(post("/rest/deletePlaylist?id=p", ""))); w.Code != http.StatusBadRequest {
		t.Errorf("query got %d", w.Code)
	}
	if len(b.calls) != 0 {
		t.Error("reached the server")
	}
}

func TestMarksAreForSongsOnly(t *testing.T) {
	b := setUp(t)
	b.do(signedIn(post("/rest/star", "id=a&id=b&albumId=x&artistId=y")))
	b.do(signedIn(post("/rest/scrobble", "id=a&time=5&submission=false")))
	if f := b.calls[0].form; len(f["id"]) != 2 || f.Has("albumId") || f.Has("artistId") {
		t.Errorf("star sent %v", f)
	}
	if f := b.calls[1].form; f.Get("time") != "5" || f.Has("submission") {
		t.Errorf("scrobble sent %v", f)
	}
	if w := b.do(signedIn(httptest.NewRequest(http.MethodGet, "/rest/star?id=a", nil))); w.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET got %d", w.Code)
	}
}

func TestOtherPagesCannotChangeAnything(t *testing.T) {
	b := setUp(t)
	r := signedIn(post("/rest/deletePlaylist", "id=p"))
	r.Header.Del("X-Needle")
	if w := b.do(r); w.Code != http.StatusForbidden {
		t.Errorf("without the header got %d", w.Code)
	}
	r = signedIn(post("/rest/deletePlaylist", "id=p"))
	r.Header.Set("Sec-Fetch-Site", "cross-site")
	if w := b.do(r); w.Code != http.StatusForbidden {
		t.Errorf("from elsewhere got %d", w.Code)
	}
	if len(b.calls) != 0 {
		t.Error("reached the server")
	}
}

func TestNeedsASession(t *testing.T) {
	b := setUp(t)
	for _, v := range []string{"", "!!", base64.RawURLEncoding.EncodeToString([]byte(`{"u":"demo","t":"short","s":"x"}`))} {
		r := httptest.NewRequest(http.MethodGet, "/rest/ping", nil)
		if v != "" {
			r.AddCookie(&http.Cookie{Name: cookieName, Value: v})
		}
		if w := b.do(r); w.Code != http.StatusUnauthorized {
			t.Errorf("%q got %d", v, w.Code)
		}
	}
	if len(b.calls) != 0 {
		t.Error("reached the server")
	}
}

func TestSignIn(t *testing.T) {
	b := setUp(t)
	body := `{"u":"demo","t":"` + token + `","s":"` + salt + `"}`
	r := post("/session", body)
	r.Header.Set("X-Forwarded-Proto", "https")
	w := b.do(r)
	c := w.Result().Cookies()
	if w.Code != http.StatusOK || len(c) != 1 || !c[0].HttpOnly || !c[0].Secure || c[0].SameSite != http.SameSiteStrictMode {
		t.Fatalf("%d %v", w.Code, c)
	}
	if strings.Contains(w.Body.String(), token) {
		t.Error("the token came back to the page")
	}
	b.reply = func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"subsonic-response":{"status":"failed","error":{"code":40}}}`)
	}
	if w := b.do(post("/session", body)); w.Code != http.StatusUnauthorized || len(w.Result().Cookies()) != 0 {
		t.Errorf("wrong password got %d", w.Code)
	}
	b.reply = func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, `<html>`) }
	if w := b.do(post("/session", body)); w.Code != http.StatusBadGateway {
		t.Errorf("another server got %d", w.Code)
	}
}

func TestRangesAndHeaders(t *testing.T) {
	b := setUp(t)
	b.reply = func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Set-Cookie", "nd=1")
		w.Header().Set("X-Nd-Authorization", "secret")
		w.Header().Set("Content-Type", "audio/flac")
		w.Header().Set("Content-Range", "bytes 5-9/10")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = io.WriteString(w, "56789")
	}
	r := signedIn(httptest.NewRequest(http.MethodGet, "/rest/stream?id=1", nil))
	r.Header.Set("Range", "bytes=5-9")
	w := b.do(r)
	if w.Code != http.StatusPartialContent || w.Body.String() != "56789" || w.Header().Get("Content-Range") == "" {
		t.Errorf("%d %q", w.Code, w.Body)
	}
	if b.calls[0].header.Get("Range") != "bytes=5-9" || b.calls[0].header.Get("Cookie") != "" {
		t.Errorf("sent %v", b.calls[0].header)
	}
	if w.Header().Get("Set-Cookie") != "" || w.Header().Get("X-Nd-Authorization") != "" {
		t.Error("the server's own headers came through")
	}
}

func TestDoesNotFollowRedirects(t *testing.T) {
	b := setUp(t)
	b.reply = func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://127.0.0.1:1/", http.StatusFound)
	}
	if w := b.do(signedIn(httptest.NewRequest(http.MethodGet, "/rest/ping", nil))); w.Code != http.StatusBadGateway || len(b.calls) != 1 {
		t.Errorf("got %d after %d calls", w.Code, len(b.calls))
	}
}

func TestLogsHoldNoSecrets(t *testing.T) {
	b := setUp(t)
	b.do(signedIn(httptest.NewRequest(http.MethodGet, "/rest/search3?query=private&t="+token, nil)))
	b.do(post("/session", `{"u":"demo","t":"`+token+`","s":"`+salt+`"}`))
	// A server that hangs up makes an error that prints the whole address.
	b.reply = func(w http.ResponseWriter, _ *http.Request) { panic(http.ErrAbortHandler) }
	b.do(signedIn(httptest.NewRequest(http.MethodGet, "/rest/ping", nil)))
	log := b.log.String()
	if !strings.Contains(log, "doesn't answer") || !strings.Contains(log, "/rest/search3") {
		t.Fatalf("log: %s", log)
	}
	for _, secret := range []string{token, salt, "private", "demo"} {
		if strings.Contains(log, secret) {
			t.Errorf("%q is in the log:\n%s", secret, log)
		}
	}
}

func TestPage(t *testing.T) {
	b := setUp(t)
	w := b.do(httptest.NewRequest(http.MethodGet, "/", nil))
	if w.Body.String() != "page" || !strings.Contains(w.Header().Get("Content-Security-Policy"), "script-src 'self'") {
		t.Errorf("%q %v", w.Body, w.Header())
	}
	r := httptest.NewRequest(http.MethodGet, "/assets/a.js", nil)
	r.Header.Set("Accept-Encoding", "gzip")
	if w := b.do(r); w.Body.String() != "gz" || w.Header().Get("Content-Encoding") != "gzip" {
		t.Errorf("%q %v", w.Body, w.Header())
	}
}

func TestUpstreamAddress(t *testing.T) {
	for _, s := range []string{"", "navidrome:4533", "ftp://x", "http://", "http://a:b@x", "http://x?y=1"} {
		if _, err := upstreamURL(s); err == nil {
			t.Errorf("%q was accepted", s)
		}
	}
}

func TestBehindAProxyThatSignsPeopleIn(t *testing.T) {
	b := setUp(t)
	b.h = newHandler(nil, "Tailscale-User-Login", nil, nil, fstest.MapFS{"index.html": {Data: []byte("page")}}, slog.New(slog.NewTextHandler(&b.log, nil)), nil)

	r := httptest.NewRequest(http.MethodGet, "/session", nil)
	r.Header.Set("Tailscale-User-Login", "ada@example.com")
	if got := strings.TrimSpace(b.do(r).Body.String()); got != `{"compose":false,"straight":true,"user":"ada@example.com"}` {
		t.Errorf("got %s", got)
	}
	// Without the header it's nobody, whatever a cookie says.
	if got := strings.TrimSpace(b.do(signedIn(httptest.NewRequest(http.MethodGet, "/session", nil))).Body.String()); got != `{"compose":false,"straight":true,"user":""}` {
		t.Errorf("got %s", got)
	}
	if w := b.do(httptest.NewRequest(http.MethodGet, "/", nil)); w.Code != http.StatusOK || w.Body.String() != "page" {
		t.Errorf("the page: %d %q", w.Code, w.Body.String())
	}
	if w := b.do(signedIn(httptest.NewRequest(http.MethodGet, "/rest/ping", nil))); w.Code != http.StatusBadGateway {
		t.Errorf("a call that belongs to Navidrome: %d", w.Code)
	}
	if w := b.do(post("/session", `{"u":"demo"}`)); w.Code < 400 {
		t.Errorf("signing in: %d", w.Code)
	}
	if len(b.calls) != 0 {
		t.Errorf("%d calls went out", len(b.calls))
	}
}
