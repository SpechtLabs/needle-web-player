package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
)

type kind int

const (
	reads  kind = iota // answers with JSON
	media              // answers with a picture or sound
	writes             // changes a playlist, or marks a song
)

// endpoint is one call the page may make, with the parameters that go along. Everything else is refused here,
// whatever the account would be allowed to do on the server.
type endpoint struct {
	kind   kind
	params []string
}

var allowed = map[string]endpoint{
	"ping":          {reads, nil},
	"getScanStatus": {reads, nil},
	"search3":       {reads, []string{"query", "songCount", "songOffset", "albumCount", "albumOffset", "artistCount", "artistOffset"}},
	"getAlbumList2": {reads, []string{"type", "size", "offset"}},
	"getAlbum":      {reads, []string{"id"}},
	"getArtists":    {reads, nil},
	"getArtist":     {reads, []string{"id"}},
	"getSong":       {reads, []string{"id"}},
	"getPlaylists":  {reads, nil},
	"getPlaylist":   {reads, []string{"id"}},
	"getStarred2":   {reads, nil},
	// Navidrome only answers this with a plugin that analyses the music.
	"getSonicSimilarTracks": {reads, []string{"id", "count"}},

	"stream":      {media, []string{"id", "format", "maxBitRate", "timeOffset"}},
	"getCoverArt": {media, []string{"id", "size"}},

	// "public" isn't among the parameters: making a playlist public is sharing it.
	"createPlaylist": {writes, []string{"playlistId", "name", "songId"}},
	"updatePlaylist": {writes, []string{"playlistId", "name", "comment", "songIdToAdd", "songIndexToRemove"}},
	"deletePlaylist": {writes, []string{"id"}},

	// Songs only: albumId and artistId stay out. So does "submission", which would announce a song without counting it.
	"star":      {writes, []string{"id"}},
	"unstar":    {writes, []string{"id"}},
	"setRating": {writes, []string{"id", "rating"}},
	"scrobble":  {writes, []string{"id", "time"}},
}

const (
	cookieName = "needle"
	clientName = "needle-web"
	apiVersion = "1.16.1"
	// A playlist with tens of thousands of songs fits.
	maxForm = 4 << 20
)

type handler struct {
	upstream *url.URL
	// userHeader is where the proxy in front says who's asking. If it's set, that proxy also sends /rest to
	// Navidrome, which checks the same header itself. The name is only for the page to show.
	userHeader string
	client     *http.Client
	log        *slog.Logger
	live       *live
	known      signIns
	// gateway is nil if this server has none.
	gateway *gateway
	// sharing is nil if it has no place to remember things.
	sharing *sharing
	writing writing
	// ending is closed when the server stops, because a stream never ends by itself.
	ending <-chan struct{}
}

func newHandler(upstream *url.URL, userHeader string, ai *gateway, shares *sharing, files fs.FS, log *slog.Logger, ending <-chan struct{}) http.Handler {
	h := &handler{upstream: upstream, userHeader: userHeader, log: log, live: newLive(), gateway: ai, sharing: shares, ending: ending, client: &http.Client{
		Transport: &http.Transport{
			DialContext: (&net.Dialer{Timeout: 10 * time.Second}).DialContext,
			// The page's own Accept-Encoding goes through, so nothing is unpacked and packed again here.
			DisableCompression:    true,
			MaxIdleConnsPerHost:   16,
			IdleConnTimeout:       90 * time.Second,
			TLSHandshakeTimeout:   10 * time.Second,
			ResponseHeaderTimeout: 60 * time.Second,
			ForceAttemptHTTP2:     true,
		},
		// A redirect would carry the token to wherever it points.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "ok\n") })
	mux.HandleFunc("GET /session", h.whoAmI)
	if userHeader == "" {
		mux.HandleFunc("POST /session", h.signIn)
		mux.HandleFunc("DELETE /session", h.signOut)
		mux.HandleFunc("/rest/", h.rest)
	} else {
		mux.HandleFunc("/rest/", h.misrouted)
	}
	mux.HandleFunc("GET /live", h.liveStream)
	mux.HandleFunc("POST /live", h.liveSay)
	mux.HandleFunc("POST /compose", h.compose)
	mux.HandleFunc("GET /shares", h.shareAsk)
	mux.HandleFunc("POST /shares", h.shareDo)
	if shares != nil {
		mux.HandleFunc("GET /plugin", shares.plugin.connect)
	}
	mux.Handle("/", newStatic(files))
	return h.logged(guarded(mux))
}

// logged writes one line per call. Paths never hold a secret; queries, headers and bodies stay out.
func (h *handler) logged(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		start := time.Now()
		next.ServeHTTP(s, r)
		// Devices talk all the time.
		if r.URL.Path != "/healthz" && (r.URL.Path != "/live" || s.status >= 300) {
			h.log.Info("request", "method", r.Method, "path", r.URL.Path, "status", s.status, "ms", time.Since(start).Milliseconds())
		}
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (s *statusWriter) WriteHeader(c int)           { s.status = c; s.ResponseWriter.WriteHeader(c) }
func (s *statusWriter) Unwrap() http.ResponseWriter { return s.ResponseWriter }

func guarded(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		// Nobody else's page may change anything, even if a browser sent the cookie along.
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			site := r.Header.Get("Sec-Fetch-Site")
			if r.Header.Get("X-Needle") != "1" || (site != "" && site != "same-origin") {
				refuse(w, http.StatusForbidden, "not from this page")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// MARK: who is asking

// session is what the browser keeps instead of the password: Subsonic's token, which is md5(password + salt).
type session struct {
	User  string `json:"u"`
	Token string `json:"t"`
	Salt  string `json:"s"`
}

var (
	isToken = regexp.MustCompile(`^[0-9a-f]{32}$`)
	isSalt  = regexp.MustCompile(`^[0-9A-Za-z]{8,64}$`)
)

func (s session) valid() bool {
	return s.User != "" && len(s.User) <= 255 && isToken.MatchString(s.Token) && isSalt.MatchString(s.Salt)
}

func readSession(r *http.Request) (session, bool) {
	var s session
	// The apps have no cookies. They send the same thing in a header, and only to these paths.
	value := strings.TrimPrefix(r.Header.Get("Authorization"), "Needle ")
	if c, err := r.Cookie(cookieName); err == nil {
		value = c.Value
	} else if !slices.Contains([]string{"/live", "/compose", "/shares"}, r.URL.Path) {
		return s, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil || json.Unmarshal(raw, &s) != nil || !s.valid() {
		return session{}, false
	}
	return s, true
}

// The cookie can't be read by scripts and is only sent from this page, so the token stays out of addresses,
// and out of the logs of whatever stands in front of this server.
func cookie(r *http.Request, value string, age int) *http.Cookie {
	secure := r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
	return &http.Cookie{Name: cookieName, Value: value, Path: "/", MaxAge: age, HttpOnly: true, Secure: secure, SameSite: http.SameSiteStrictMode}
}

func (h *handler) whoAmI(w http.ResponseWriter, r *http.Request) {
	// Nobody is an answer too.
	if h.userHeader != "" {
		answer(w, map[string]any{"user": r.Header.Get(h.userHeader), "straight": true, "compose": h.gateway.isOn()})
		return
	}
	s, _ := readSession(r)
	answer(w, map[string]any{"user": s.User, "compose": h.gateway.isOn()})
}

// misrouted answers calls that the proxy in front should have sent to Navidrome.
func (h *handler) misrouted(w http.ResponseWriter, r *http.Request) {
	h.log.Warn("the proxy in front has to send /rest to Navidrome", "path", r.URL.Path)
	refuse(w, http.StatusBadGateway, "the proxy in front has to send /rest to Navidrome")
}

func (h *handler) signOut(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, cookie(r, "", -1))
	w.WriteHeader(http.StatusNoContent)
}

func (h *handler) signIn(w http.ResponseWriter, r *http.Request) {
	var s session
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&s) != nil || !s.valid() {
		refuse(w, http.StatusBadRequest, "user, token or salt is missing")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	res, err := h.ask(ctx, http.MethodGet, "ping", url.Values{}, s, nil)
	if err != nil {
		h.unreachable(w, "ping", err)
		return
	}
	defer func() { _ = res.Body.Close() }()
	var a struct {
		R struct {
			Status string `json:"status"`
			Error  struct {
				Code int `json:"code"`
			} `json:"error"`
		} `json:"subsonic-response"`
	}
	if json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&a) != nil || a.R.Status == "" {
		refuse(w, http.StatusBadGateway, "no Subsonic server answers there")
		return
	}
	if a.R.Status != "ok" {
		if a.R.Error.Code == 40 {
			refuse(w, http.StatusUnauthorized, "wrong name or password")
		} else {
			refuse(w, http.StatusForbidden, "the server refused the sign-in")
		}
		return
	}
	raw, _ := json.Marshal(s)
	http.SetCookie(w, cookie(r, base64.RawURLEncoding.EncodeToString(raw), 365*24*60*60))
	answer(w, map[string]string{"user": s.User})
}

// MARK: forwarding

func (h *handler) rest(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(r.URL.Path, "/rest/")
	e, ok := allowed[name]
	if !ok {
		refuse(w, http.StatusForbidden, "needle doesn't use this call")
		return
	}
	want := http.MethodGet
	if e.kind == writes {
		want = http.MethodPost
	}
	if r.Method != want {
		w.Header().Set("Allow", want)
		refuse(w, http.StatusMethodNotAllowed, "wrong method")
		return
	}
	s, ok := readSession(r)
	if !ok {
		refuse(w, http.StatusUnauthorized, "not signed in")
		return
	}
	given := r.URL.Query()
	if e.kind == writes {
		if r.URL.RawQuery != "" {
			refuse(w, http.StatusBadRequest, "parameters belong in the body")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, maxForm)
		if r.ParseForm() != nil {
			refuse(w, http.StatusBadRequest, "can't read the form")
			return
		}
		given = r.PostForm
	}
	params := url.Values{}
	for _, p := range e.params {
		if v, ok := given[p]; ok {
			params[p] = v
		}
	}

	res, err := h.ask(r.Context(), want, name, params, s, r.Header)
	if err != nil {
		h.unreachable(w, name, err)
		return
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode >= 300 && res.StatusCode < 400 && res.StatusCode != http.StatusNotModified {
		refuse(w, http.StatusBadGateway, "the server answered with a redirect; check NAVIDROME_URL")
		return
	}
	out := w.Header()
	for _, k := range []string{"Content-Type", "Content-Length", "Content-Range", "Content-Encoding", "Accept-Ranges", "Etag", "Last-Modified"} {
		if v := res.Header.Get(k); v != "" {
			out.Set(k, v)
		}
	}
	// Whatever a tag or a picture on the server contains, it's never a page here.
	out.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	out.Set("Cache-Control", "no-store")
	if e.kind == media {
		if strings.HasPrefix(out.Get("Content-Type"), "text/html") {
			refuse(w, http.StatusBadGateway, "the server sent a page instead of a file")
			return
		}
		if name == "getCoverArt" && res.StatusCode == http.StatusOK && strings.HasPrefix(out.Get("Content-Type"), "image/") {
			out.Set("Cache-Control", "private, max-age=604800")
		}
	} else {
		out.Set("Vary", "Accept-Encoding")
	}
	w.WriteHeader(res.StatusCode)
	pass(w, res.Body, e.kind == media)
}

// pass copies the answer. A song that's converted while it's sent goes on at once instead of waiting for a full buffer.
func pass(w http.ResponseWriter, from io.Reader, flush bool) {
	if !flush {
		_, _ = io.Copy(w, from)
		return
	}
	c := http.NewResponseController(w)
	buf := make([]byte, 32<<10)
	for {
		n, err := from.Read(buf)
		if n > 0 {
			if _, e := w.Write(buf[:n]); e != nil {
				return
			}
			_ = c.Flush()
		}
		if err != nil {
			return
		}
	}
}

func (h *handler) ask(ctx context.Context, method, name string, params url.Values, s session, from http.Header) (*http.Response, error) {
	params.Set("u", s.User)
	params.Set("t", s.Token)
	params.Set("s", s.Salt)
	params.Set("v", apiVersion)
	params.Set("c", clientName)
	params.Set("f", "json")
	u := *h.upstream
	u.Path += "/rest/" + name + ".view"
	var body io.Reader
	if method == http.MethodPost {
		body = strings.NewReader(params.Encode())
	} else {
		u.RawQuery = params.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, u.String(), body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", clientName)
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	for _, k := range []string{"Range", "If-Range", "If-None-Match", "If-Modified-Since", "Accept-Encoding"} {
		if v := from.Get(k); v != "" {
			req.Header.Set(k, v)
		}
	}
	return h.client.Do(req)
}

// unreachable logs why without the address, because a url.Error prints the whole of it, token included.
func (h *handler) unreachable(w http.ResponseWriter, name string, err error) {
	if errors.Is(err, context.Canceled) {
		return
	}
	if u, ok := errors.AsType[*url.Error](err); ok {
		err = u.Err
	}
	h.log.Warn("Navidrome doesn't answer", "call", name, "why", err.Error())
	refuse(w, http.StatusBadGateway, "Navidrome doesn't answer")
}

func answer(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(v)
}

func refuse(w http.ResponseWriter, code int, why string) {
	h := w.Header()
	for _, k := range []string{"Content-Length", "Content-Range", "Content-Encoding", "Etag", "Last-Modified", "Accept-Ranges"} {
		h.Del(k)
	}
	h.Set("Content-Type", "application/json")
	h.Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": why})
}
