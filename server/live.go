package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Devices of one account see each other here. Each holds a stream open, tells what it plays, and may ask another one
// to do something. Nothing is written down, no sound passes through, and what the devices say to each other is theirs:
// this server only checks who they belong to and how long it is.

const (
	// A queue of tens of thousands of songs fits.
	maxState = 4 << 20
	// The little that every device gets to see of every other one.
	maxBrief   = 2 << 10
	maxDevices = 32
	maxWaiting = 64
)

var isDevice = regexp.MustCompile(`^[0-9A-Za-z-]{8,64}$`)

// device is one needle that's open somewhere.
type device struct {
	id, name, kind string
	brief          json.RawMessage
	state          json.RawMessage
	stated         time.Time
	seen           time.Time
	follows        string
	wanted         bool
	// out is emptied by the stream. A device that doesn't read is let go instead of holding up the others.
	out  chan []byte
	gone chan struct{}
}

// devices are all that one account has open, by id. Whoever uses them holds live's lock.
type devices map[string]*device

type live struct {
	mu    sync.Mutex
	users map[string]devices
	// beat keeps proxies from closing a quiet stream, patience is how long a device may say nothing.
	beat, patience time.Duration
}

func newLive() *live {
	return &live{users: map[string]devices{}, beat: 20 * time.Second, patience: 75 * time.Second}
}

func event(name string, v any) []byte {
	raw, _ := json.Marshal(v)
	return fmt.Appendf(nil, "event: %s\ndata: %s\n\n", name, raw)
}

func (a devices) send(d *device, e []byte) {
	if d == nil {
		return
	}
	select {
	case d.out <- e:
	default:
		a.drop(d)
	}
}

func (a devices) drop(d *device) {
	if d == nil || a[d.id] != d {
		return
	}
	delete(a, d.id)
	close(d.gone)
}

type listed struct {
	ID   string          `json:"id"`
	Name string          `json:"name"`
	Kind string          `json:"kind"`
	Now  json.RawMessage `json:"now"`
}

// tell sends everybody the list, and each device whether somebody wants to know all about it.
func (a devices) tell() {
	all, wanted := make([]listed, 0, len(a)), map[string]bool{}
	for _, d := range a {
		all = append(all, listed{d.id, d.name, d.kind, d.brief})
		wanted[d.follows] = true
	}
	sort.Slice(all, func(i, j int) bool { return all[i].Name+all[i].ID < all[j].Name+all[j].ID })
	e := event("devices", all)
	for _, d := range a {
		a.send(d, e)
		if wanted[d.id] != d.wanted {
			d.wanted = wanted[d.id]
			if !d.wanted {
				d.state = nil
			}
			a.send(d, event("wanted", d.wanted))
		}
	}
}

// show passes on what a device plays. The clocks of two devices differ, so it says how old the news is.
func (a devices) show(from, to *device) {
	if from == nil || from.state == nil {
		return
	}
	a.send(to, event("state", map[string]any{"from": from.id, "age": time.Since(from.stated).Milliseconds(), "state": from.state}))
}

// sweep forgets devices that fell silent. A phone that was put to sleep doesn't say goodbye.
func (a devices) sweep(patience time.Duration) {
	before := len(a)
	for _, d := range a {
		if time.Since(d.seen) > patience {
			a.drop(d)
		}
	}
	if len(a) != before {
		a.tell()
	}
}

// MARK: handlers

func (h *handler) liveStream(w http.ResponseWriter, r *http.Request) {
	user, _, ok := h.liveUser(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	d := &device{id: q.Get("device"), name: clip(q.Get("name"), 60), kind: clip(q.Get("kind"), 12), seen: time.Now(), out: make(chan []byte, maxWaiting), gone: make(chan struct{})}
	if !isDevice.MatchString(d.id) || d.name == "" {
		refuse(w, http.StatusBadRequest, "device or name is missing")
		return
	}
	l := h.live
	l.mu.Lock()
	mine := l.users[user]
	if mine == nil {
		mine = devices{}
		l.users[user] = mine
	}
	// It may have lost its connection and be back before anybody noticed.
	mine.drop(mine[d.id])
	if len(mine) >= maxDevices {
		l.mu.Unlock()
		refuse(w, http.StatusTooManyRequests, "too many devices")
		return
	}
	mine[d.id] = d
	mine.tell()
	l.mu.Unlock()
	defer func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		mine.drop(d)
		mine.tell()
		// Somebody else may have begun anew since.
		if len(mine) == 0 && len(l.users[user]) == 0 {
			delete(l.users, user)
		}
	}()

	out := w.Header()
	out.Set("Content-Type", "text/event-stream")
	out.Set("Cache-Control", "no-store")
	out.Set("X-Accel-Buffering", "no")
	c := http.NewResponseController(w)
	// The limit for reading a request would end the stream with it.
	_ = c.SetReadDeadline(time.Time{})
	write := func(e []byte) bool {
		_ = c.SetWriteDeadline(time.Now().Add(l.patience))
		if _, err := w.Write(e); err != nil {
			return false
		}
		return c.Flush() == nil
	}
	beat := time.NewTicker(l.beat)
	defer beat.Stop()
	for {
		select {
		case e := <-d.out:
			if !write(e) {
				return
			}
		case <-beat.C:
			l.mu.Lock()
			mine.sweep(l.patience)
			l.mu.Unlock()
			if !write([]byte(": still here\n\n")) {
				return
			}
		case <-d.gone:
			return
		case <-r.Context().Done():
			return
		case <-h.ending:
			return
		}
	}
}

// liveSay takes everything a device says: what it plays, whom it follows, and what another one should do.
func (h *handler) liveSay(w http.ResponseWriter, r *http.Request) {
	user, _, ok := h.liveUser(w, r)
	if !ok {
		return
	}
	var say struct {
		Now    json.RawMessage `json:"now"`
		State  json.RawMessage `json:"state"`
		Follow *string         `json:"follow"`
		To     string          `json:"to"`
		Do     json.RawMessage `json:"do"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, maxState)).Decode(&say) != nil || len(say.Now) > maxBrief {
		refuse(w, http.StatusBadRequest, "can't read that")
		return
	}
	l := h.live
	l.mu.Lock()
	defer l.mu.Unlock()
	mine := l.users[user]
	d := mine[r.URL.Query().Get("device")]
	if d == nil {
		refuse(w, http.StatusConflict, "open the stream first")
		return
	}
	d.seen = time.Now()
	// Whoever it's for comes first: nothing else is done if they're gone.
	if say.Do != nil {
		to := mine[say.To]
		if to == nil || to == d {
			refuse(w, http.StatusNotFound, "that device is gone")
			return
		}
		mine.send(to, event("do", map[string]any{"from": d.id, "do": say.Do}))
	}
	changed := false
	if say.Now != nil && !bytes.Equal(say.Now, d.brief) {
		d.brief, changed = say.Now, true
	}
	if say.State != nil && d.wanted {
		d.state, d.stated = say.State, time.Now()
		for _, x := range mine {
			if x.follows == d.id {
				mine.show(d, x)
			}
		}
	}
	if say.Follow != nil && *say.Follow != d.follows && *say.Follow != d.id {
		d.follows, changed = *say.Follow, true
		mine.show(mine[d.follows], d)
	}
	if changed {
		mine.tell()
	}
	w.WriteHeader(http.StatusNoContent)
}

func clip(s string, n int) string {
	r := []rune(strings.TrimSpace(s))
	return string(r[:min(n, len(r))])
}

// MARK: whose device it is

// liveUser says whose device is asking. The proxy in front knows, or else Navidrome does: a name in a cookie or a
// header proves nothing by itself, so it's asked whether the token fits. The second answer is the name as it's written.
func (h *handler) liveUser(w http.ResponseWriter, r *http.Request) (user, name string, ok bool) {
	// Another site could open a stream with what the proxy or the browser adds by itself.
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" {
		refuse(w, http.StatusForbidden, "not from this page")
		return "", "", false
	}
	if h.userHeader != "" {
		if u := r.Header.Get(h.userHeader); u != "" {
			return strings.ToLower(u), u, true
		}
	}
	s, ok := readSession(r)
	if !ok || h.upstream == nil {
		refuse(w, http.StatusUnauthorized, "not signed in")
		return "", "", false
	}
	switch known, err := h.known.check(r.Context(), s, h.fits); {
	case err != nil:
		h.unreachable(w, "ping", err)
		return "", "", false
	case !known:
		refuse(w, http.StatusUnauthorized, "not signed in")
		return "", "", false
	}
	return strings.ToLower(s.User), s.User, true
}

func (h *handler) fits(ctx context.Context, s session) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	res, err := h.ask(ctx, http.MethodGet, "ping", url.Values{}, s, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = res.Body.Close() }()
	var a struct {
		R struct {
			Status string `json:"status"`
		} `json:"subsonic-response"`
	}
	return json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&a) == nil && a.R.Status == "ok", nil
}

// signIns remembers for a while which tokens fit, as sums, so Navidrome isn't asked at every word.
type signIns struct {
	mu    sync.Mutex
	until map[[32]byte]time.Time
}

func (k *signIns) check(ctx context.Context, s session, ask func(context.Context, session) (bool, error)) (bool, error) {
	key := sha256.Sum256([]byte(s.User + "\x00" + s.Token + "\x00" + s.Salt))
	k.mu.Lock()
	until := k.until[key]
	k.mu.Unlock()
	if time.Now().Before(until) {
		return true, nil
	}
	ok, err := ask(ctx, s)
	if err != nil || !ok {
		return false, err
	}
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.until == nil || len(k.until) > 1000 {
		k.until = map[[32]byte]time.Time{}
	}
	k.until[key] = time.Now().Add(10 * time.Minute)
	return true, nil
}
