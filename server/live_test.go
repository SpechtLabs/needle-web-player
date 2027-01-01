package main

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

const header = "X-User"

type stage struct {
	t   *testing.T
	h   *handler
	url string
}

// room is a server behind a proxy that says who's asking.
func room(t *testing.T) *stage {
	t.Helper()
	h := &handler{userHeader: header, live: newLive(), log: slog.New(slog.NewTextHandler(io.Discard, nil)), ending: t.Context().Done()}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /live", h.liveStream)
	mux.HandleFunc("POST /live", h.liveSay)
	s := httptest.NewServer(guarded(mux))
	t.Cleanup(func() { s.CloseClientConnections(); s.Close() })
	return &stage{t, h, s.URL}
}

type told struct {
	name string
	data string
}

// join opens a device's stream and returns what arrives on it, and a way to leave.
func (s *stage) join(user, id, name string) (<-chan told, func()) {
	s.t.Helper()
	ctx, leave := context.WithCancel(s.t.Context())
	r, _ := http.NewRequestWithContext(ctx, http.MethodGet, s.url+"/live?device="+id+"&kind=web&name="+name, nil)
	r.Header.Set(header, user)
	res, err := http.DefaultClient.Do(r)
	if err != nil || res.StatusCode != http.StatusOK {
		s.t.Fatal("no stream", err, res)
	}
	out := make(chan told, 100)
	go func() {
		defer close(out)
		defer func() { _ = res.Body.Close() }()
		lines, name := bufio.NewScanner(res.Body), ""
		for lines.Scan() {
			if n, ok := strings.CutPrefix(lines.Text(), "event: "); ok {
				name = n
			} else if d, ok := strings.CutPrefix(lines.Text(), "data: "); ok {
				out <- told{name, d}
			}
		}
	}()
	return out, leave
}

func (s *stage) say(user, id, body string) int {
	s.t.Helper()
	r, _ := http.NewRequestWithContext(s.t.Context(), http.MethodPost, s.url+"/live?device="+id, strings.NewReader(body))
	r.Header.Set(header, user)
	r.Header.Set("X-Needle", "1")
	res, err := http.DefaultClient.Do(r)
	if err != nil {
		s.t.Fatal(err)
	}
	_ = res.Body.Close()
	return res.StatusCode
}

// hear waits for a message that has all of these in it.
func (s *stage) hear(from <-chan told, name string, parts ...string) string {
	s.t.Helper()
	for end := time.After(5 * time.Second); ; {
		select {
		case e, ok := <-from:
			if !ok {
				s.t.Fatalf("the stream ended before %s %v", name, parts)
			}
			fits := e.name == name
			for _, p := range parts {
				fits = fits && strings.Contains(e.data, p)
			}
			if fits {
				return e.data
			}
		case <-end:
			s.t.Fatalf("never heard %s %v", name, parts)
		}
	}
}

func TestOneDeviceDoesWhatAnotherOneAsks(t *testing.T) {
	s := room(t)
	tv, _ := s.join("me", "television", "TV")
	phone, _ := s.join("Me", "telephone", "Phone")
	s.hear(tv, "devices", "television", "telephone")
	if c := s.say("me", "television", `{"now":{"title":"Salt Year"},"state":{"x":"nobody asked"}}`); c != http.StatusNoContent {
		t.Fatal(c)
	}
	s.hear(phone, "devices", "Salt Year")

	// Everything about a device is only sent once somebody follows it.
	s.say("me", "telephone", `{"follow":"television"}`)
	s.hear(tv, "wanted", "true")
	s.say("me", "television", `{"state":{"queue":[1,2]}}`)
	if e := s.hear(phone, "state", `"queue":[1,2]`, `"from":"television"`); strings.Contains(e, "nobody asked") {
		t.Fatal(e)
	}
	s.say("me", "telephone", `{"to":"television","do":{"what":"next"}}`)
	s.hear(tv, "do", `"from":"telephone"`, `"what":"next"`)

	// Somebody who starts following later gets the last state at once.
	pad, _ := s.join("me", "tablet-1", "Pad")
	s.say("me", "tablet-1", `{"follow":"television"}`)
	s.hear(pad, "state", `"queue":[1,2]`, `"age":`)
	s.say("me", "tablet-1", `{"follow":""}`)
	s.say("me", "telephone", `{"follow":""}`)
	s.hear(tv, "wanted", "false")
}

func TestNobodySeesSomebodyElsesDevices(t *testing.T) {
	s := room(t)
	mine, _ := s.join("me", "television", "TV")
	hers, _ := s.join("her", "telephone", "Phone")
	if e := s.hear(hers, "devices"); strings.Contains(e, "television") {
		t.Fatal(e)
	}
	if c := s.say("her", "telephone", `{"to":"television","do":{"what":"pause"}}`); c != http.StatusNotFound {
		t.Fatal("a stranger reached it:", c)
	}
	s.say("her", "telephone", `{"follow":"television","now":{"title":"Hers"}}`)
	// Nor can somebody speak for a device that isn't theirs.
	if c := s.say("her", "television", `{"now":{}}`); c != http.StatusConflict {
		t.Fatal(c)
	}
	s.say("me", "television", `{"now":{"title":"Mine"}}`)
	s.hear(mine, "devices", "Mine")
	for {
		select {
		case e := <-mine:
			t.Fatal("heard", e)
		case e := <-hers:
			if strings.Contains(e.data, "Mine") || e.name == "state" {
				t.Fatal("heard", e)
			}
			continue
		case <-time.After(200 * time.Millisecond):
		}
		return
	}
}

func TestDevicesComeAndGo(t *testing.T) {
	s := room(t)
	s.h.live.beat, s.h.live.patience = 20*time.Millisecond, 400*time.Millisecond
	tv, _ := s.join("me", "television", "TV")
	_, leave := s.join("me", "telephone", "Phone")
	s.hear(tv, "devices", "telephone")
	leave()
	if e := s.hear(tv, "devices"); strings.Contains(e, "telephone") {
		t.Fatal(e)
	}
	// The same device again, before its old stream is known to be dead.
	old, _ := s.join("me", "telephone", "Phone")
	again, _ := s.join("me", "telephone", "Phone")
	s.hear(again, "devices", "telephone")
	for e := range old {
		_ = e
	}
	// It stays silent, as one does that was put to sleep. The television keeps talking.
	for range 12 {
		time.Sleep(50 * time.Millisecond)
		s.say("me", "television", `{}`)
	}
	for range again {
	}
	s.h.live.mu.Lock()
	defer s.h.live.mu.Unlock()
	if n := len(s.h.live.users["me"]); n != 1 {
		t.Fatal(n, "devices are left")
	}
}

func TestLiveRefuses(t *testing.T) {
	s := room(t)
	ask := func(method, query, user, site string) int {
		r, _ := http.NewRequestWithContext(t.Context(), method, s.url+"/live"+query, strings.NewReader("{}"))
		r.Header.Set("X-Needle", "1")
		if user != "" {
			r.Header.Set(header, user)
		}
		if site != "" {
			r.Header.Set("Sec-Fetch-Site", site)
		}
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		_ = res.Body.Close()
		return res.StatusCode
	}
	for _, x := range []struct {
		method, query, user, site string
		want                      int
	}{
		{"GET", "?device=television&name=TV", "", "", http.StatusUnauthorized},
		{"GET", "?device=television&name=TV", "me", "cross-site", http.StatusForbidden},
		{"GET", "?device=television", "me", "", http.StatusBadRequest},
		{"GET", "?device=x&name=TV", "me", "", http.StatusBadRequest},
		{"POST", "?device=television", "me", "", http.StatusConflict},
	} {
		if c := ask(x.method, x.query, x.user, x.site); c != x.want {
			t.Error(x, c)
		}
	}
}

// Without a proxy that knows people, Navidrome is asked whether the token fits, and not at every word.
func TestLiveAsksNavidrome(t *testing.T) {
	b := setUp(t)
	raw, _ := json.Marshal(session{"demo", token, salt})
	ask := func(path string) int {
		r := post(path, "{}")
		r.Header.Set("X-Needle", "1")
		r.Header.Set("Authorization", "Needle "+base64.RawURLEncoding.EncodeToString(raw))
		return b.do(r).Code
	}
	for range 2 {
		if c := ask("/live?device=television"); c != http.StatusConflict {
			t.Fatal(c)
		}
	}
	if len(b.calls) != 1 || b.calls[0].query.Get("t") != token {
		t.Fatal("asked", len(b.calls), "times")
	}
	if c := ask("/rest/deletePlaylist"); c != http.StatusUnauthorized {
		t.Fatal("the header opens more than /live:", c)
	}
	b = setUp(t)
	b.reply = func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"subsonic-response":{"status":"failed","error":{"code":40}}}`)
	}
	if c := ask("/live?device=television"); c != http.StatusUnauthorized {
		t.Fatal("a wrong token got in:", c)
	}
}

// With a name from the proxy, nothing in the cookie counts.
func TestTheProxysNameWins(t *testing.T) {
	h := newHandler(nil, header, nil, nil, fstest.MapFS{"index.html": {Data: []byte("page")}}, slog.New(slog.NewTextHandler(io.Discard, nil)), nil)
	r := signedIn(post("/live?device=television", "{}"))
	r.Header.Set("X-Needle", "1")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusUnauthorized {
		t.Fatal(w.Code)
	}
}
