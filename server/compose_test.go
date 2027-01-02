package main

import (
	"bufio"
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"io"
	"log/slog"
	"maps"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

// studio is needle with a pretend AI gateway behind it that says what the test wants.
type studio struct {
	t       *testing.T
	h       http.Handler
	g       *gateway
	answers []string
	status  int
	headers map[string]string
	asked   []map[string]any
	log     strings.Builder
}

// hasty begins an answer that comes without a thought.
const hasty = "at once: "

func keyFile(t *testing.T, key any) string {
	t.Helper()
	raw, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(t.TempDir(), "key.pem")
	if os.WriteFile(p, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: raw}), 0o600) != nil {
		t.Fatal("can't write the key")
	}
	return p
}

func newStudio(t *testing.T) *studio {
	t.Helper()
	s := &studio{t: t, status: http.StatusOK}
	_, key, _ := ed25519.GenerateKey(rand.Reader)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ey") || !strings.HasPrefix(r.UserAgent(), "needle/") {
			t.Error("the gateway doesn't get a token or a name")
		}
		if r.URL.Path == "/v1/models" {
			_, _ = io.WriteString(w, `{"data":[{"id":"claude-haiku-5-5"},{"id":"claude-sonnet-5-6"}]}`)
			return
		}
		var q map[string]any
		_ = json.NewDecoder(r.Body).Decode(&q)
		s.asked = append(s.asked, q)
		for k, v := range s.headers {
			w.Header().Set(k, v)
		}
		w.WriteHeader(s.status)
		if s.status != http.StatusOK || len(s.answers) == 0 {
			return
		}
		text := s.answers[0]
		s.answers = s.answers[1:]
		say := func(v any) {
			raw, _ := json.Marshal(v)
			_, _ = io.WriteString(w, "event: x\ndata: "+string(raw)+"\n\n")
		}
		say(map[string]any{"type": "message_start", "message": map[string]any{"usage": map[string]int{"input_tokens": 10}}})
		text, isHasty := strings.CutPrefix(text, hasty)
		if !isHasty {
			say(map[string]any{"type": "content_block_start", "content_block": map[string]string{"type": "thinking"}})
		}
		say(map[string]any{"type": "content_block_start", "content_block": map[string]string{"type": "text"}})
		// In pieces that don't care about lines.
		for len(text) > 0 {
			n := min(7, len(text))
			say(map[string]any{"type": "content_block_delta", "delta": map[string]string{"type": "text_delta", "text": text[:n]}})
			text = text[n:]
		}
		say(map[string]any{"type": "message_delta", "delta": map[string]string{"stop_reason": "end_turn"}, "usage": map[string]int{"output_tokens": 5}})
	}))
	t.Cleanup(up.Close)
	env := map[string]string{"AI_GATEWAY_URL": up.URL, "AI_KEY_FILE": keyFile(t, key)}
	log := slog.New(slog.NewTextHandler(&s.log, nil))
	g, err := newGateway(func(k string) string { return env[k] }, log)
	if err != nil {
		t.Fatal(err)
	}
	if err := g.look(t.Context()); err != nil {
		t.Fatal(err)
	}
	g.works.Store(true)
	s.g, s.h = g, newHandler(nil, header, g, nil, fstest.MapFS{"index.html": {Data: []byte("page")}}, log, t.Context().Done())
	return s
}

func TestComposeKeepsArtistsApart(t *testing.T) {
	s := newStudio(t)
	names := []string{"a1", "a2", "a3", "a4", "b1", "b2", "c1"}
	songs := make([]map[string]any, 0, len(names))
	for _, c := range names {
		songs = append(songs, map[string]any{"id": c, "title": c, "artist": c[:1], "seconds": 200})
	}
	order := func(answer string) string {
		s.answers = []string{answer}
		_, got := s.ask(map[string]any{"albums": []map[string]any{{"name": "Mix", "artist": "Many", "songs": songs}}})
		var list []string
		for _, e := range got {
			raw, ok := strings.CutPrefix(e, "add ")
			if !ok {
				continue
			}
			var a struct{ ID, After string }
			_ = json.Unmarshal([]byte(raw), &a)
			at := len(list)
			if a.After != "" {
				at = slices.Index(list, a.After) + 1
			}
			list = slices.Insert(list, at, a.ID)
		}
		return strings.Join(list, " ")
	}
	for answer, want := range map[string]string{
		"+ 1\n+ 2\n+ 5\n+ 3\n+ 7\n":      "a1 b1 a2 c1 a3",
		"+ 5\n+ 7\n+ 1\n+ 2\n":           "b1 a2 c1 a1",
		"+ 1\n+ 2\n+ 3\n+ 4\n":           "a1 a2 a3 a4",
		"+ 1\n+ 2\n":                     "a1 a2",
		"length: 2 songs\n+ 1\n+ 2\n+ 5": "a1 a2",
	} {
		if got := order(answer); got != want {
			t.Errorf("%q became %q instead of %q", answer, got, want)
		}
	}
}

// The invented library: ten songs of ten minutes each, and one of them twice.
func library() []map[string]any {
	songs := make([]map[string]any, 0, 10)
	for _, c := range "abcdefghij" {
		songs = append(songs, map[string]any{"id": "id-" + string(c), "title": "Song " + string(c), "seconds": 600})
	}
	return []map[string]any{
		{"name": "One", "artist": "Ada", "year": 1999, "genre": "Rock", "songs": songs},
		{"name": "Best of", "artist": "Ada", "songs": []map[string]any{{"id": "id-again", "title": "Song a", "seconds": 600}}},
	}
}

// ask returns what the page hears, without the word that the model is thinking.
func (s *studio) ask(more map[string]any) (int, []string) {
	s.t.Helper()
	q := map[string]any{"mode": "playlist", "wish": "slow", "albums": library()}
	maps.Copy(q, more)
	raw, _ := json.Marshal(q)
	r := httptest.NewRequest(http.MethodPost, "/compose", strings.NewReader(string(raw)))
	r.Header.Set("X-Needle", "1")
	r.Header.Set(header, "ada")
	w := httptest.NewRecorder()
	s.h.ServeHTTP(w, r)
	var out []string
	name := ""
	for lines := bufio.NewScanner(w.Body); lines.Scan(); {
		if n, ok := strings.CutPrefix(lines.Text(), "event: "); ok {
			name = n
		} else if d, ok := strings.CutPrefix(lines.Text(), "data: "); ok && name != "choosing" {
			out = append(out, name+" "+d)
		}
	}
	return w.Code, out
}

func (s *studio) expect(got []string, want ...string) {
	s.t.Helper()
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		s.t.Errorf("got\n%s\nwanted\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

func TestComposeWritesAPlaylist(t *testing.T) {
	s := newStudio(t)
	// Chatter, an unknown number, a repetition, and the same song from another album.
	s.answers = []string{"Here you go!\nunderstood: Slow songs for tea.\nname: \"Tea\"\nlacks: No harps.\n+ 2\n+ 99\n+ 1\n+ 2\n+ 11\n+ 3"}
	_, got := s.ask(nil)
	s.expect(got, `understood {"text":"Slow songs for tea."}`, `name {"text":"Tea"}`, `lacks {"text":"No harps."}`,
		`add {"id":"id-b"}`, `add {"id":"id-a"}`, `add {"id":"id-c"}`, `done {}`)
	raw, _ := json.Marshal(s.asked[0])
	if strings.Contains(string(raw), "id-a") || strings.Contains(string(raw), "ada") || !strings.Contains(string(raw), "1 Song a 10:00") {
		t.Error("the model sees ids or a name, or no library:", string(raw))
	}
	if strings.Contains(s.log.String(), "slow") || strings.Contains(s.log.String(), "Bearer") {
		t.Error("the log says too much")
	}
}

func TestComposeAsksAgainWithoutAThought(t *testing.T) {
	s := newStudio(t)
	effort := func(i int) any { return s.asked[i]["output_config"].(map[string]any)["effort"] }
	s.answers = []string{hasty + "name: Bad\n+ 1\n+ 2\n", "name: Good\n+ 3\n"}
	_, got := s.ask(nil)
	s.expect(got, `name {"text":"Good"}`, `add {"id":"id-c"}`, `done {}`)
	if effort(0) != "medium" || effort(1) != "high" {
		t.Error("the second try isn't more thorough", effort(0), effort(1))
	}
	// Only once, then it's what it is.
	s.answers = []string{hasty + "+ 1\n", hasty + "+ 2\n", "+ 3\n"}
	_, got = s.ask(nil)
	s.expect(got, `add {"id":"id-b"}`, `done {}`)
	// A small change needs no thought.
	s.answers = []string{hasty + "+ 2\n"}
	_, got = s.ask(map[string]any{"list": []string{"id-a"}})
	s.expect(got, `add {"id":"id-b"}`, `done {}`)
}

// The model says the language first, so that it keeps to it. That's between the two of them.
func TestComposeKeepsTheLanguageToItself(t *testing.T) {
	s := newStudio(t)
	rules := func(i int) string {
		return s.asked[i]["system"].([]any)[1].(map[string]any)["text"].(string)
	}
	s.answers = []string{"language: English\nunderstood: Songs for tea.\nname: Tea\n+ 1\n"}
	_, got := s.ask(nil)
	s.expect(got, `understood {"text":"Songs for tea."}`, `name {"text":"Tea"}`, `add {"id":"id-a"}`, `done {}`)
	s.answers = []string{"language: German\nunderstood: Mehr davon.\n+ 2\n"}
	_, got = s.ask(map[string]any{"list": []string{"id-a"}})
	s.expect(got, `understood {"text":"Mehr davon."}`, `add {"id":"id-b"}`, `done {}`)
	if !strings.HasSuffix(rules(0), thinkRule) || strings.Contains(rules(1), thinkRule) {
		t.Error("only a new list is thought over")
	}
}

func TestComposeKeepsToTheLength(t *testing.T) {
	s := newStudio(t)
	s.answers = []string{"length: 40 minutes\n+ 1\n+ 2\n", "+ 3\n+ 4\n+ 5\n+ 6\n"}
	_, got := s.ask(nil)
	s.expect(got, `length {"minutes":40}`, `add {"id":"id-a"}`, `add {"id":"id-b"}`, `more {}`, `add {"id":"id-c"}`, `add {"id":"id-d"}`, `done {}`)
	raw, _ := json.Marshal(s.asked[1]["messages"])
	if !strings.Contains(string(raw), "20 minutes long now, and 40 were asked for") {
		t.Error("the model isn't told how long it is:", string(raw))
	}
	// The library has no more: no endless asking.
	s.answers = []string{"length: 20 songs\n+ 1\n", "Sorry.\n", "+ 2\n"}
	if _, got = s.ask(nil); len(got) != 4 || len(s.answers) != 1 {
		t.Error("asked on without a reason", got)
	}
	// One that's filled up ends where it should, even if the model says nothing about the length and goes on.
	s.answers = []string{"+ 3\n+ 4\n+ 5\n+ 6\n"}
	_, got = s.ask(map[string]any{"list": []string{"id-a", "id-b"}, "goesOn": true, "minutes": 40})
	s.expect(got, `add {"id":"id-c"}`, `add {"id":"id-d"}`, `done {}`)
}

func TestComposeChangesAPlaylist(t *testing.T) {
	s := newStudio(t)
	s.answers = []string{"understood: Less of it.\n+ 4 after 1\n- 2\n+ 5 first\n+ 6 after 77\n- 9\n"}
	_, got := s.ask(map[string]any{"list": []string{"id-a", "id-b", "id-c", "gone"}, "before": []string{"tea"}})
	s.expect(got, `understood {"text":"Less of it."}`, `add {"after":"id-a","id":"id-d"}`, `remove {"id":"id-b"}`,
		`add {"after":"","id":"id-e"}`, `add {"id":"id-f"}`, `done {}`)
	s.answers = []string{"new\n+ 3\n+ 1\n"}
	_, got = s.ask(map[string]any{"list": []string{"id-a", "id-c"}})
	s.expect(got, `clear {}`, `add {"id":"id-c"}`, `add {"id":"id-a"}`, `done {}`)
}

func TestComposeSuggests(t *testing.T) {
	s := newStudio(t)
	s.answers = []string{"+ 1 | in already\n+ 4 | slow piano.\n+ 5 | brushes\n+ 6 | too many\n"}
	_, got := s.ask(map[string]any{"mode": "suggest", "wish": "", "count": 2, "list": []string{"id-a"}})
	s.expect(got, `add {"id":"id-d","why":"slow piano"}`, `add {"id":"id-e","why":"brushes"}`, `done {}`)
}

func TestComposeSaysWhyNot(t *testing.T) {
	s := newStudio(t)
	for _, c := range []struct {
		status  int
		headers map[string]string
		code    string
	}{
		{http.StatusTooManyRequests, map[string]string{"X-Should-Retry": "false"}, "budget"},
		{http.StatusTooManyRequests, nil, "busy"},
		{http.StatusUnauthorized, nil, "away"},
		{http.StatusBadRequest, nil, "failed"},
	} {
		s.status, s.headers = c.status, c.headers
		_, got := s.ask(nil)
		s.expect(got, `error {"code":"`+c.code+`"}`)
	}
	s.g.works.Store(false)
	if code, _ := s.ask(nil); code != http.StatusServiceUnavailable {
		t.Error("offers what doesn't work", code)
	}
	s.g.works.Store(true)
	if code, _ := s.ask(map[string]any{"wish": " "}); code != http.StatusBadRequest {
		t.Error("takes an empty wish", code)
	}
	r := httptest.NewRequest(http.MethodPost, "/compose", strings.NewReader("{}"))
	r.Header.Set("X-Needle", "1")
	w := httptest.NewRecorder()
	if s.h.ServeHTTP(w, r); w.Code != http.StatusUnauthorized {
		t.Error("writes for nobody", w.Code)
	}
}

func TestSessionSaysWhetherItWrites(t *testing.T) {
	s := newStudio(t)
	for _, on := range []bool{true, false} {
		s.g.works.Store(on)
		w := httptest.NewRecorder()
		s.h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/session", nil))
		if strings.Contains(w.Body.String(), `"compose":true`) != on {
			t.Error("says the wrong thing", on, w.Body.String())
		}
	}
}

func TestGatewaySettings(t *testing.T) {
	_, ed, _ := ed25519.GenerateKey(rand.Reader)
	good := keyFile(t, ed)
	p384, _ := ecdsa.GenerateKey(elliptic.P384(), rand.Reader)
	for _, env := range []map[string]string{
		{"AI_GATEWAY_URL": "ai.example.com", "AI_KEY_FILE": good},
		{"AI_GATEWAY_URL": "https://ai.example.com"},
		{"AI_GATEWAY_URL": "https://ai.example.com", "AI_KEY_FILE": good + "x"},
		{"AI_GATEWAY_URL": "https://ai.example.com", "AI_KEY_FILE": keyFile(t, p384)},
		{"AI_GATEWAY_URL": "https://ai.example.com", "AI_KEY_FILE": good, "AI_MODEL": "claude-opus-5-5"},
	} {
		if _, err := newGateway(func(k string) string { return env[k] }, nil); err == nil {
			t.Error("takes", env)
		}
	}
	if g, err := newGateway(func(string) string { return "" }, nil); g != nil || err != nil || g.isOn() {
		t.Error("no address is fine")
	}
}

func TestTokens(t *testing.T) {
	pub, ed, _ := ed25519.GenerateKey(rand.Reader)
	ec, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	for _, key := range []crypto.Signer{ed, ec} {
		s, err := newSigner(keyFile(t, key))
		if err != nil {
			t.Fatal(err)
		}
		s.keyID, s.issuer, s.subject, s.audience = "k1", "needle", "needle-server", "https://ai.example.com"
		token, err := s.token(time.Unix(1000, 0))
		if err != nil {
			t.Fatal(err)
		}
		p := strings.Split(token, ".")
		sig, _ := base64.RawURLEncoding.DecodeString(p[2])
		text := []byte(p[0] + "." + p[1])
		ok := ed25519.Verify(pub, text, sig)
		if _, isEC := key.(*ecdsa.PrivateKey); isEC {
			sum := sha256.Sum256(text)
			ok = len(sig) == 64 && ecdsa.Verify(&ec.PublicKey, sum[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:]))
		}
		raw, _ := base64.RawURLEncoding.DecodeString(p[1])
		var c struct {
			Iss, Sub, Aud, Jti string
			Iat, Exp           int64
		}
		if json.Unmarshal(raw, &c) != nil || !ok || c.Iss != "needle" || c.Sub != "needle-server" || c.Aud != "https://ai.example.com" || c.Jti == "" || c.Exp-c.Iat != 300 {
			t.Error("a bad token", ok, string(raw))
		}
		if head, _ := base64.RawURLEncoding.DecodeString(p[0]); !strings.Contains(string(head), `"kid":"k1"`) {
			t.Error("no kid", string(head))
		}
	}
}

func TestASongIsTheSameAsSingleAndOnTheAlbum(t *testing.T) {
	one := askedSong{Title: "Low Lights", Artist: "Halftide Society feat. Nima Solterra"}
	for _, by := range []string{"Halftide Society", "Halftide Society & Nima Solterra", "halftide society, Nima Solterra & Pavo"} {
		if two := (askedSong{Title: "low lights", Artist: by}); one.same() != two.same() {
			t.Errorf("%q should be the same song", by)
		}
	}
	for _, other := range []askedSong{{Title: "Low Lights", Artist: "Nima Solterra"}, {Title: "Low Lights (Live)", Artist: "Halftide Society"}} {
		if one.same() == other.same() {
			t.Errorf("%q by %q should be another song", other.Title, other.Artist)
		}
	}
}
