package main

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/coder/websocket"
)

// house is a server with a folder, and a plugin that pretends to sit in Navidrome.
type house struct {
	t      *testing.T
	h      *handler
	url    string
	folder string

	mu    sync.Mutex
	lists map[string]*content
	asked []wish
	// broken is what Navidrome says to everything.
	broken string
	leave  context.CancelFunc
}

func newHouse(t *testing.T, folder string, loud ...string) *house {
	t.Helper()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	s, err := newSharing(folder, log)
	if err != nil {
		t.Fatal(err)
	}
	h := &house{t: t, folder: folder, lists: map[string]*content{
		"loud": {Owner: "Ben", Name: "Kitchen, loud", Songs: loud},
		"own":  {Owner: "anna", Name: "Rain", Songs: []string{"a"}},
	}}
	srv := httptest.NewServer(newHandler(nil, header, nil, s, fstest.MapFS{"index.html": {Data: []byte("page")}}, log, t.Context().Done()))
	t.Cleanup(func() { srv.CloseClientConnections(); srv.Close() })
	h.url = srv.URL
	h.h = &handler{sharing: s}
	h.plug()
	// Everybody has opened needle once.
	for _, u := range []string{"Ben", "Anna", "jonas"} {
		h.get(u)
	}
	return h
}

func (h *house) token() string {
	raw, err := os.ReadFile(filepath.Join(h.folder, pluginFile))
	if err != nil {
		h.t.Fatal(err)
	}
	return strings.TrimSpace(string(raw))
}

// plug connects the plugin. An admin chose Ben and nobody else.
func (h *house) plug() {
	h.t.Helper()
	ctx, leave := context.WithCancel(h.t.Context())
	c, _, err := websocket.Dial(ctx, h.url+"/plugin", &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + h.token()}}})
	if err != nil {
		h.t.Fatal(err)
	}
	h.leave = leave
	go func() {
		for {
			_, raw, err := c.Read(ctx)
			if err != nil {
				return
			}
			said := h.does(raw)
			if said.Error == "silent" {
				continue
			}
			out, _ := json.Marshal(said)
			_ = c.Write(ctx, websocket.MessageText, out)
		}
	}()
	for range 200 {
		if h.h.sharing.plugin.chosen() != nil {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	h.t.Fatal("the plugin didn't get through")
}

func (h *house) does(raw []byte) word {
	h.mu.Lock()
	defer h.mu.Unlock()
	var w wish
	_ = json.Unmarshal(raw, &w)
	if w.Do == "people" {
		return word{ID: w.ID, People: []person{{"Ben", "Ben Example"}}}
	}
	h.asked = append(h.asked, w)
	if h.broken != "" {
		return word{ID: w.ID, Error: h.broken}
	}
	p := h.lists[w.Playlist]
	if p == nil || p.Owner != w.User {
		return word{ID: w.ID, Error: "gone"}
	}
	switch w.Do {
	case "add":
		p.Songs = append(p.Songs, slices.DeleteFunc(slices.Clone(w.Songs), func(s string) bool { return s == "unknown" })...)
	case "remove":
		if p.Songs[w.Index] != w.Songs[0] {
			return word{ID: w.ID, Error: "that song isn't there"}
		}
		p.Songs = slices.Delete(p.Songs, w.Index, w.Index+1)
	}
	c := *p
	c.Songs = slices.Clone(p.Songs)
	return word{ID: w.ID, Playlist: &c}
}

// owner changes a playlist in Navidrome, and half a minute goes by.
func (h *house) owner(songs ...string) {
	h.mu.Lock()
	h.lists["loud"].Songs = songs
	h.mu.Unlock()
	h.h.sharing.turn <- struct{}{}
	defer h.h.sharing.done()
	for _, x := range h.h.sharing.shares {
		x.at = time.Time{}
	}
}

func (h *house) call(method, user, body string) (int, sharesShown) {
	h.t.Helper()
	r, _ := http.NewRequestWithContext(h.t.Context(), method, h.url+"/shares", strings.NewReader(body))
	r.Header.Set(header, user)
	r.Header.Set("X-Needle", "1")
	res, err := http.DefaultClient.Do(r)
	if err != nil {
		h.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	var s sharesShown
	_ = json.NewDecoder(res.Body).Decode(&s)
	return res.StatusCode, s
}

func (h *house) get(user string) sharesShown { h.t.Helper(); _, s := h.call("GET", user, ""); return s }
func (h *house) do(want int, user, body string) sharesShown {
	h.t.Helper()
	code, s := h.call("POST", user, body)
	if code != want {
		h.t.Fatalf("%s wanted %s: %d instead of %d", user, body, code, want)
	}
	return s
}

func (h *house) same(got, want []string) {
	h.t.Helper()
	if !slices.Equal(got, want) {
		h.t.Fatalf("%q instead of %q", got, want)
	}
}

func TestSharedPlaylistStaysInStep(t *testing.T) {
	h := newHouse(t, t.TempDir(), "a", "b", "c")
	if s := h.get("ben"); !s.CanShare || len(s.People) != 2 || s.People[0].Name != "Anna" {
		t.Fatalf("%+v", s)
	}
	mine := h.do(200, "ben", `{"do":"share","playlist":"loud","with":"anna","role":"add"}`).Mine
	if len(mine) != 1 || mine[0].With[0].Name != "Anna" || mine[0].With[0].Role != adds {
		t.Fatalf("%+v", mine)
	}
	theirs := h.get("anna").Theirs
	if len(theirs) != 1 || theirs[0].Owner.Name != "Ben Example" || theirs[0].Name != "Kitchen, loud" || len(theirs[0].Fresh) != 0 {
		t.Fatalf("%+v", theirs)
	}
	h.same(theirs[0].Songs, []string{"a", "b", "c"})
	if s := h.get("jonas"); len(s.Theirs) != 0 {
		t.Fatal("somebody else sees it")
	}

	// What the owner adds arrives, and is new until it was looked at.
	h.owner("a", "b", "c", "d")
	if x := h.get("anna").Theirs[0]; !slices.Equal(x.Fresh, []int{3}) || len(x.Songs) != 4 {
		t.Fatalf("%+v", x)
	}
	if x := h.do(200, "anna", `{"do":"seen","playlist":"loud"}`).Theirs[0]; len(x.Fresh) != 0 {
		t.Fatalf("%+v", x)
	}

	// What she adds arrives at his end, with her name on it. A song Navidrome doesn't know isn't hers.
	x := h.do(200, "anna", `{"do":"add","playlist":"loud","songs":["e","unknown","a"]}`).Theirs[0]
	h.same(x.Songs, []string{"a", "b", "c", "d", "e", "a"})
	h.same(x.By, []string{"", "", "", "", "anna", "anna"})
	if len(x.Fresh) != 0 {
		t.Fatal("her own songs are new to her")
	}
	h.same(h.lists["loud"].Songs, []string{"a", "b", "c", "d", "e", "a"})
	if m := h.get("ben").Mine[0]; m.With[0].Added != 2 || len(m.By) != 2 {
		t.Fatalf("%+v", m)
	}

	// She takes out her own, wherever it is by now, and nobody else's.
	h.do(403, "anna", `{"do":"remove","playlist":"loud","songs":["b"],"index":1}`)
	h.owner("e", "a", "b", "a")
	h.same(h.do(200, "anna", `{"do":"remove","playlist":"loud","songs":["a"],"index":5}`).Theirs[0].Songs, []string{"e", "a", "b"})
	h.do(403, "anna", `{"do":"remove","playlist":"loud","songs":["a"],"index":1}`)
	h.do(409, "anna", `{"do":"remove","playlist":"loud","songs":["d"],"index":1}`)
	// The file of her song is away for a while. It's still hers when it's back.
	h.owner("b")
	if m := h.get("ben").Mine[0]; m.With[0].Added != 0 || len(m.By) != 0 {
		t.Fatalf("%+v", m)
	}
	h.owner("b", "e")
	h.same(h.get("anna").Theirs[0].By, []string{"", "anna"})
	// After a month it isn't.
	h.owner("b")
	h.get("ben")
	h.h.sharing.shares[0].Added[0].Missing = time.Now().Add(-rememberFor - time.Hour)
	h.owner("b")
	h.get("ben")
	h.owner("b", "e")
	h.do(403, "anna", `{"do":"remove","playlist":"loud","songs":["e"],"index":1}`)
}

func TestSharingEnds(t *testing.T) {
	h := newHouse(t, t.TempDir(), "a", "b", "c")
	for _, who := range []string{"anna", "jonas"} {
		h.do(200, "ben", `{"do":"share","playlist":"loud","with":"`+who+`","role":"add"}`)
	}
	h.do(200, "anna", `{"do":"add","playlist":"loud","songs":["z"]}`)
	h.do(403, "anna", `{"do":"stop","playlist":"loud","with":"jonas"}`)
	if s := h.do(200, "anna", `{"do":"leave","playlist":"loud"}`); len(s.Theirs) != 0 {
		t.Fatal("still there after leaving")
	}
	h.do(404, "anna", `{"do":"add","playlist":"loud","songs":["y"]}`)
	h.same(h.lists["loud"].Songs, []string{"a", "b", "c", "z"})
	if s := h.do(200, "ben", `{"do":"stop","playlist":"loud","with":"jonas"}`); len(s.Mine) != 0 {
		t.Fatal("still shared with nobody")
	}
	if len(h.get("jonas").Theirs) != 0 {
		t.Fatal("still there after the end")
	}
	// Deleted by its owner.
	h.do(200, "ben", `{"do":"share","playlist":"loud","with":"anna","role":"listen"}`)
	h.mu.Lock()
	delete(h.lists, "loud")
	h.mu.Unlock()
	h.h.sharing.shares[0].at = time.Time{}
	if len(h.get("anna").Theirs) != 0 || len(h.h.sharing.shares) != 0 {
		t.Fatal("a deleted playlist is still shared")
	}
}

func TestSharingIsOnlyForThoseWhoMay(t *testing.T) {
	h := newHouse(t, t.TempDir(), "a", "b", "c")
	for body, want := range map[string]int{
		`{"do":"share","playlist":"loud","with":"nobody","role":"add"}`: 400,
		`{"do":"share","playlist":"loud","with":"ben","role":"add"}`:    400,
		`{"do":"share","playlist":"loud","with":"anna","role":"all"}`:   400,
		`{"do":"share","playlist":"own","with":"anna","role":"listen"}`: 404,
		`{"do":"share","playlist":"a&u=x","with":"anna","role":"add"}`:  400,
		`{"do":"leave","playlist":"loud"}`:                              404,
		`{"do":"delete","playlist":"loud"}`:                             404,
		`{"do":`:                                                        400,
	} {
		h.do(want, "ben", body)
	}
	// Nobody chose Anna in Navidrome, and Ben's playlist isn't hers.
	h.do(403, "anna", `{"do":"share","playlist":"own","with":"ben","role":"listen"}`)
	h.do(403, "anna", `{"do":"share","playlist":"loud","with":"jonas","role":"listen"}`)
	h.do(200, "ben", `{"do":"share","playlist":"loud","with":"anna","role":"listen"}`)
	h.do(403, "anna", `{"do":"add","playlist":"loud","songs":["x"]}`)
	h.do(400, "anna", `{"do":"rename","playlist":"loud"}`)
	h.do(200, "ben", `{"do":"share","playlist":"loud","with":"anna","role":"add"}`)
	h.do(400, "anna", `{"do":"add","playlist":"loud","songs":["x&u=admin"]}`)
	h.do(400, "anna", `{"do":"add","playlist":"loud","songs":[]}`)
	if code, _ := h.call("GET", "", ""); code != 401 {
		t.Fatal("somebody without a name", code)
	}
	for _, w := range h.asked {
		if w.User != "Ben" {
			t.Fatal("the plugin was asked to act for", w.User)
		}
	}
	// A wrong token opens nothing.
	if _, _, err := websocket.Dial(t.Context(), h.url+"/plugin", &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer wrong"}}}); err == nil {
		t.Fatal("the plugin needs no token")
	}
}

func TestSharesSurviveARestart(t *testing.T) {
	folder := t.TempDir()
	h := newHouse(t, folder, "a", "b", "c")
	h.do(200, "ben", `{"do":"share","playlist":"loud","with":"anna","role":"add"}`)
	h.do(200, "anna", `{"do":"add","playlist":"loud","songs":["z"]}`)
	token := h.token()
	// Without the plugin nobody is told that their playlists are gone.
	h.leave()
	for range 200 {
		if h.h.sharing.plugin.chosen() == nil {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if code, _ := h.call("GET", "anna", ""); code != 503 {
		t.Fatal(code)
	}
	h.do(503, "anna", `{"do":"add","playlist":"loud","songs":["y"]}`)
	h.plug()
	if len(h.get("anna").Theirs) != 1 {
		t.Fatal("gone after the plugin came back")
	}

	again := newHouse(t, folder, "a", "z")
	if again.token() != token {
		t.Fatal("another token")
	}
	x := again.get("anna").Theirs
	if len(x) != 1 || x[0].Role != adds {
		t.Fatalf("%+v", x)
	}
	h.same(x[0].By, []string{"", "anna"})
	if all, _ := filepath.Glob(filepath.Join(folder, "*")); len(all) != 2 {
		t.Fatal("leftovers", all)
	}
	if err := os.WriteFile(filepath.Join(folder, shareFile), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := newSharing(folder, slog.Default()); err == nil {
		t.Fatal("a damaged file counts as an empty one")
	}
}

// Nobody can keep the others from their playlists, and what was done is never said to have failed.
func TestSharingWhenSomethingIsSlowOrBroken(t *testing.T) {
	h := newHouse(t, t.TempDir(), "a", "b")
	h.do(200, "ben", `{"do":"share","playlist":"loud","with":"anna","role":"add"}`)

	// Somebody begins a wish and never ends it.
	c, err := (&net.Dialer{}).DialContext(t.Context(), "tcp", strings.TrimPrefix(h.url, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = c.Close() }()
	_, _ = io.WriteString(c, "POST /shares HTTP/1.1\r\nHost: x\r\n"+header+": jonas\r\nX-Needle: 1\r\nContent-Length: 100\r\n\r\n{")
	time.Sleep(50 * time.Millisecond)
	begun := time.Now()
	if len(h.get("anna").Theirs) != 1 || time.Since(begun) > time.Second {
		t.Fatal("one slow person keeps the others waiting")
	}

	// Navidrome has a bad moment. What was known stays, and nothing counts as added.
	say := func(s string) { h.mu.Lock(); h.broken = s; h.mu.Unlock() }
	say("database is locked")
	h.h.sharing.shares[0].at = time.Time{}
	if len(h.get("anna").Theirs) != 1 {
		t.Fatal("a passing error makes a playlist vanish")
	}
	h.do(503, "anna", `{"do":"add","playlist":"loud","songs":["x"]}`)
	if n := len(h.h.sharing.shares[0].Added); n != 0 {
		t.Fatal("it remembers a song that isn't there", n)
	}

	// A plugin that hangs is found out once, and then everybody hears at once that it's away.
	h.h.sharing.plugin.limit = 50 * time.Millisecond
	say("silent")
	h.do(503, "anna", `{"do":"add","playlist":"loud","songs":["x"]}`)
	for range 200 {
		if h.h.sharing.plugin.chosen() == nil {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	say("")
	h.do(202, "ben", `{"do":"stop","playlist":"loud","with":"anna"}`)
	h.plug()
	if len(h.get("anna").Theirs) != 0 {
		t.Fatal("it was stopped")
	}
}

// The plugin goes away in the middle of a question.
func TestPluginGoesWhileItsAsked(t *testing.T) {
	h := newHouse(t, t.TempDir(), "a")
	h.mu.Lock()
	h.broken = "silent"
	h.mu.Unlock()
	time.AfterFunc(50*time.Millisecond, h.leave)
	begun := time.Now()
	h.do(503, "ben", `{"do":"share","playlist":"loud","with":"anna","role":"add"}`)
	if time.Since(begun) > 3*time.Second {
		t.Fatal("it waits for somebody who's gone", time.Since(begun))
	}
}

func TestNamesAreThoseOfNavidrome(t *testing.T) {
	if small("ÄNNA Ben") != "Änna ben" {
		t.Fatal(small("ÄNNA Ben"))
	}
}

func TestNoFolderNoSharing(t *testing.T) {
	s, err := newSharing("", slog.Default())
	if s != nil || err != nil {
		t.Fatal(s, err)
	}
	w := httptest.NewRecorder()
	(&handler{}).shareAsk(w, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/shares", nil))
	if w.Code != 404 {
		t.Fatal(w.Code)
	}
}
