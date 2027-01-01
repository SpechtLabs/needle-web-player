package main

import (
	"bufio"
	"bytes"
	"context"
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
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync/atomic"
	"time"
)

// The AI gateway writes playlists. It's a setting of this server and not of a device: the apps and the page only ever
// talk to needle, and they're told about it only while the gateway answers.

const (
	gatewayAgent   = "needle"
	messagesFormat = "2026-10-21"
	defaultModel   = "claude-sonnet-5-6"
)

// Small models are enough for a playlist, and a large one would be an expensive slip of the keyboard.
var isSmallModel = regexp.MustCompile(`^claude-(haiku|sonnet)-[0-9a-z-]+$`)

type gateway struct {
	url    *url.URL
	model  string
	signer *signer
	client *http.Client
	log    *slog.Logger
	works  atomic.Bool
	// again asks for a look before the next one is due.
	again chan struct{}
}

// newGateway reads the settings. Without an address there's no gateway, and that's no mistake.
func newGateway(env func(string) string, log *slog.Logger) (*gateway, error) {
	if env("AI_GATEWAY_URL") == "" {
		return nil, nil
	}
	u, err := plainURL("AI_GATEWAY_URL", env("AI_GATEWAY_URL"))
	if err != nil {
		return nil, err
	}
	or := func(name, other string) string {
		if v := env(name); v != "" {
			return v
		}
		return other
	}
	g := &gateway{url: u, model: or("AI_MODEL", defaultModel), log: log, again: make(chan struct{}, 1), client: &http.Client{
		// Longer than any playlist may take, which its context ends.
		Timeout: 6 * time.Minute,
		// A redirect would carry the token to wherever it points.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	if !isSmallModel.MatchString(g.model) {
		return nil, fmt.Errorf("AI_MODEL is %q, but needle only uses Haiku and Sonnet models", g.model)
	}
	if env("AI_KEY_FILE") == "" {
		return nil, errors.New("AI_KEY_FILE is missing: the private key needle signs in to the AI gateway with")
	}
	g.signer, err = newSigner(env("AI_KEY_FILE"))
	if err != nil {
		return nil, err
	}
	g.signer.keyID = env("AI_KEY_ID")
	g.signer.issuer = or("AI_TOKEN_ISSUER", "needle")
	g.signer.subject = or("AI_TOKEN_SUBJECT", "needle-server")
	g.signer.audience = or("AI_TOKEN_AUDIENCE", strings.TrimSuffix(env("AI_GATEWAY_URL"), "/"))
	return g, nil
}

// watch keeps looking whether the gateway works, until the server ends.
func (g *gateway) watch(ctx context.Context) {
	for first := true; ; first = false {
		err := g.look(ctx)
		if ctx.Err() != nil {
			return
		}
		if now := err == nil; now != g.works.Swap(now) || (first && !now) {
			if now {
				g.log.Info("the AI gateway answers, playlists from a description are on", "model", g.model)
			} else {
				g.log.Warn("playlists from a description are off", "why", reason(err))
			}
		}
		pause := 5 * time.Minute
		if err != nil {
			pause = time.Minute
		}
		select {
		case <-ctx.Done():
			return
		case <-g.again:
		case <-time.After(pause):
		}
	}
}

func (g *gateway) doubt() {
	select {
	case g.again <- struct{}{}:
	default:
	}
}

// look asks for the models, which costs nothing and says whether the sign-in and the chosen model are fine.
func (g *gateway) look(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	r, err := g.request(ctx, http.MethodGet, "/v1/models", nil)
	if err != nil {
		return err
	}
	res, err := g.client.Do(r)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("the gateway answers with status %d", res.StatusCode)
	}
	var a struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&a) != nil {
		return errors.New("no AI gateway answers at that address")
	}
	for _, m := range a.Data {
		if m.ID == g.model {
			return nil
		}
	}
	return fmt.Errorf("the gateway doesn't offer %s to needle", g.model)
}

func (g *gateway) request(ctx context.Context, method, path string, body []byte) (*http.Request, error) {
	u := *g.url
	u.Path += path
	r, err := http.NewRequestWithContext(ctx, method, u.String(), bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	token, err := g.signer.token(time.Now())
	if err != nil {
		return nil, err
	}
	r.Header.Set("Authorization", "Bearer "+token)
	r.Header.Set("User-Agent", gatewayAgent+"/"+version)
	r.Header.Set("Anthropic-Version", messagesFormat)
	if body != nil {
		r.Header.Set("Content-Type", "application/json")
	}
	return r, nil
}

// The codes that come up in more than one place.
const (
	codeAway   = "away"
	codeFailed = "failed"
)

// trouble is why there's no answer, as a word the page and the apps have a sentence for.
type trouble struct {
	code, why string
}

func (t *trouble) Error() string { return t.code + ": " + t.why }

type part struct {
	Type  string        `json:"type"`
	Text  string        `json:"text"`
	Cache *cacheControl `json:"cache_control,omitempty"`
}

type cacheControl struct {
	Type string `json:"type"`
}

type message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// lineReader puts lines together from the pieces a model answers in.
type lineReader struct {
	line strings.Builder
	take func(line string) bool
}

// add returns false once whoever takes the lines has enough.
func (l *lineReader) add(text string) bool {
	for {
		before, after, ended := strings.Cut(text, "\n")
		l.line.WriteString(before)
		if !ended {
			return true
		}
		line := l.line.String()
		l.line.Reset()
		if !l.take(line) {
			return false
		}
		text = after
	}
}

func (l *lineReader) end() {
	if l.line.Len() > 0 {
		l.take(l.line.String())
	}
}

// enough is why an answer ends when needle stops listening.
const enough = "enough"

// reply is what the model has said so far, and what it cost.
type reply struct {
	all             strings.Builder
	lines           lineReader
	in, cached, out int
	stop            string
	// think is called once, when the model has read everything and starts to weigh it up.
	think func()
	// mustThink refuses an answer that comes without a thought before it.
	mustThink bool
}

// errHasty is an answer that began at once. Such lists have seven songs in a row by one artist.
var errHasty = errors.New("the model didn't think")

// hear takes one event of the answer.
func (a *reply) hear(data []byte) error {
	var e struct {
		Type    string `json:"type"`
		Message struct {
			Usage usage `json:"usage"`
		} `json:"message"`
		Delta struct {
			Type string `json:"type"`
			Text string `json:"text"`
			Stop string `json:"stop_reason"`
		} `json:"delta"`
		Block struct {
			Type string `json:"type"`
		} `json:"content_block"`
		Usage usage `json:"usage"`
		Error struct {
			Type string `json:"type"`
		} `json:"error"`
	}
	if json.Unmarshal(data, &e) != nil {
		return nil
	}
	switch e.Type {
	case "message_start":
		u := e.Message.Usage
		a.in, a.cached = u.In+u.Written+u.Cached, u.Cached
	case "content_block_start":
		if e.Block.Type != "thinking" {
			return nil
		}
		a.mustThink = false
		if a.think != nil {
			a.think()
			a.think = nil
		}
	case "message_delta":
		a.stop, a.out = e.Delta.Stop, e.Usage.Out
	case "error":
		return &trouble{codeFailed, "the provider broke off: " + clip(e.Error.Type, 60)}
	case "content_block_delta":
		if e.Delta.Type != "text_delta" {
			return nil
		}
		if a.mustThink {
			a.stop = "hasty"
			return errHasty
		}
		a.all.WriteString(e.Delta.Text)
		if !a.lines.add(e.Delta.Text) {
			a.stop = enough
		}
	}
	return nil
}

// end says whether the answer is a whole one.
func (a *reply) end() error {
	switch a.stop {
	case enough:
		return nil
	case "refusal":
		return &trouble{"refused", "the model declined"}
	case "":
		return &trouble{codeFailed, "the answer broke off"}
	case "model_context_window_exceeded":
		return &trouble{tooLarge, "the library doesn't fit"}
	}
	a.lines.end()
	return nil
}

// question is what the model is asked, and who listens.
type question struct {
	system   []part
	messages []message
	effort   string
	// take gets the answer line by line, and returns false once it has enough.
	take  func(line string) bool
	think func()
	// mustThink gives up on an answer that comes without a thought, before anybody hears of it.
	mustThink bool
}

func (g *gateway) stream(ctx context.Context, q question) (string, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	body, err := json.Marshal(map[string]any{
		"model": g.model, "max_tokens": 16000, "stream": true, "system": q.system, "messages": q.messages,
		"output_config": map[string]any{"effort": q.effort},
	})
	if err != nil {
		return "", err
	}
	r, err := g.request(ctx, http.MethodPost, "/v1/messages", body)
	if err != nil {
		return "", err
	}
	start := time.Now()
	res, err := g.client.Do(r)
	if err != nil {
		g.doubt()
		return "", &trouble{codeAway, reason(err)}
	}
	defer func() { _ = res.Body.Close() }()
	id := res.Header.Get("X-Aigw-Request-Id")
	if res.StatusCode != http.StatusOK {
		return "", g.refusal(res)
	}

	said := reply{lines: lineReader{take: q.take}, think: q.think, mustThink: q.mustThink}
	// Whatever ends this, what it cost is known up to here.
	defer func() {
		g.log.Info("asked the model", "model", g.model, "request", id, "ms", time.Since(start).Milliseconds(), "in", said.in, "cached", said.cached, "out", said.out, "chars", said.all.Len(), "stop", said.stop)
	}()
	events := bufio.NewScanner(res.Body)
	events.Buffer(make([]byte, 64<<10), 4<<20)
	for said.stop != enough && events.Scan() {
		data, ok := strings.CutPrefix(events.Text(), "data:")
		if !ok {
			continue
		}
		if err := said.hear([]byte(data)); err != nil {
			return said.all.String(), err
		}
	}
	if err := events.Err(); err != nil && said.stop != enough {
		return said.all.String(), &trouble{codeAway, reason(err)}
	}
	return said.all.String(), said.end()
}

type usage struct {
	In      int `json:"input_tokens"`
	Written int `json:"cache_creation_input_tokens"`
	Cached  int `json:"cache_read_input_tokens"`
	Out     int `json:"output_tokens"`
}

func (g *gateway) refusal(res *http.Response) error {
	why := fmt.Sprintf("status %d, request %s", res.StatusCode, res.Header.Get("X-Aigw-Request-Id"))
	switch c := res.StatusCode; {
	case c == http.StatusTooManyRequests && res.Header.Get("X-Should-Retry") == "false", c == http.StatusPaymentRequired:
		return &trouble{"budget", why}
	case c == http.StatusTooManyRequests, c == 529:
		return &trouble{"busy", why}
	case c == http.StatusRequestEntityTooLarge:
		return &trouble{tooLarge, why}
	case c == http.StatusUnauthorized, c == http.StatusForbidden, c == http.StatusNotFound, c == http.StatusBadGateway, c == http.StatusServiceUnavailable, c == http.StatusGatewayTimeout:
		g.doubt()
		return &trouble{codeAway, why}
	}
	return &trouble{codeFailed, why}
}

// reason leaves out the address, which is nobody's business in a log that gets passed around.
func reason(err error) string {
	if u, ok := errors.AsType[*url.Error](err); ok {
		err = u.Err
	}
	return err.Error()
}

// MARK: signing in

// signer makes the short-lived tokens needle signs in with. The gateway only knows the public half of the key.
type signer struct {
	key                              crypto.Signer
	keyID, issuer, subject, audience string
}

func newSigner(path string) (*signer, error) {
	raw, err := os.ReadFile(path) //nolint:gosec // the path comes from whoever runs the server
	if err != nil {
		// The error names the path and nothing of the content.
		return nil, fmt.Errorf("AI_KEY_FILE: %w", err)
	}
	bad := errors.New("AI_KEY_FILE has to be an Ed25519 or P-256 private key as PKCS#8 in PEM")
	block, _ := pem.Decode(raw)
	if block == nil {
		return nil, bad
	}
	key, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, bad
	}
	switch k := key.(type) {
	case ed25519.PrivateKey:
		return &signer{key: k}, nil
	case *ecdsa.PrivateKey:
		if k.Curve == elliptic.P256() {
			return &signer{key: k}, nil
		}
	}
	return nil, bad
}

func (s *signer) token(now time.Time) (string, error) {
	head := map[string]string{"typ": "JWT", "alg": "EdDSA"}
	if _, ok := s.key.(*ecdsa.PrivateKey); ok {
		head["alg"] = "ES256"
	}
	if s.keyID != "" {
		head["kid"] = s.keyID
	}
	h, err := json.Marshal(head)
	if err != nil {
		return "", err
	}
	c, err := json.Marshal(map[string]any{
		"iss": s.issuer, "sub": s.subject, "aud": s.audience, "jti": rand.Text(),
		"iat": now.Unix(), "exp": now.Add(5 * time.Minute).Unix(),
	})
	if err != nil {
		return "", err
	}
	b := base64.RawURLEncoding
	text := b.EncodeToString(h) + "." + b.EncodeToString(c)
	var sig []byte
	switch k := s.key.(type) {
	case ed25519.PrivateKey:
		sig = ed25519.Sign(k, []byte(text))
	case *ecdsa.PrivateKey:
		sum := sha256.Sum256([]byte(text))
		x, y, err := ecdsa.Sign(rand.Reader, k, sum[:])
		if err != nil {
			return "", err
		}
		sig = make([]byte, 64)
		x.FillBytes(sig[:32])
		y.FillBytes(sig[32:])
	}
	return text + "." + b.EncodeToString(sig), nil
}
