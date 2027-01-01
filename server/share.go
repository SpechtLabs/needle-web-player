package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"
)

// People share playlists here, each with the persons they name. The playlist stays in Navidrome and stays the owner's. This
// server remembers who may see it, who may add songs, and who added which, in one file.

const (
	listens = "listen"
	adds    = "add"
	// Everybody's needle asks every half minute, and all of them get the same answer for this long.
	freshFor  = 10 * time.Second
	maxAtOnce = 1000
	maxPeople = 200
	maxSongs  = 50_000
	// A song whose file is away for a while comes back as what it was.
	rememberFor = 30 * 24 * time.Hour
	// Nobody waits longer for what somebody else is doing.
	turnLimit  = 8 * time.Second
	shareFile  = "shares.json"
	pluginFile = "plugin-token"
)

var isID = regexp.MustCompile(`^[0-9A-Za-z_-]{1,64}$`)

type member struct {
	User string `json:"user"`
	Role string `json:"role"`
	// Seen are the songs that were there when they last looked. The others are new to them.
	Seen []string `json:"seen"`
}

type addition struct {
	Song string `json:"song"`
	By   string `json:"by"`
	// Missing is since when the song isn't in the playlist. It was taken out, its file is away, or it's only just on its way in.
	Missing time.Time `json:"missing,omitzero"`
}

type shared struct {
	Playlist string     `json:"playlist"`
	Owner    string     `json:"owner"`
	With     []member   `json:"with"`
	Added    []addition `json:"added"`

	now *content
	at  time.Time
}

func (s *shared) member(user string) *member {
	for i := range s.With {
		if s.With[i].User == user {
			return &s.With[i]
		}
	}
	return nil
}

// by says who added each song of a playlist, and an empty name is the owner. If a song is in there twice, the later one came later.
func (s *shared) by(songs []string) []string {
	out, left := make([]string, len(songs)), slices.Clone(s.Added)
	for i, song := range slices.Backward(songs) {
		for k, a := range slices.Backward(left) {
			if a.Song == song {
				out[i] = a.By
				left = slices.Delete(left, k, k+1)
				break
			}
		}
	}
	return out
}

// settle notes which additions are there, and forgets those that have been missing for long. It says whether anything changed.
func (s *shared) settle(c *content) bool {
	n := map[string]int{}
	for _, song := range c.Songs {
		n[song]++
	}
	s.now, s.at = c, time.Now()
	changed := false
	for i, a := range slices.Backward(s.Added) {
		there := n[a.Song] > 0
		n[a.Song]--
		if there != a.Missing.IsZero() {
			changed = true
			s.Added[i].Missing = time.Time{}
			if !there {
				s.Added[i].Missing = s.at
			}
		}
	}
	kept := len(s.Added)
	s.Added = slices.DeleteFunc(s.Added, func(a addition) bool { return !a.Missing.IsZero() && s.at.Sub(a.Missing) > rememberFor })
	return changed || kept != len(s.Added)
}

// forget takes back additions that didn't happen.
func (s *shared) forget(songs []string, by string) {
	for _, song := range songs {
		for i, a := range slices.Backward(s.Added) {
			if a.Song == song && a.By == by && !a.Missing.IsZero() {
				s.Added = slices.Delete(s.Added, i, i+1)
				break
			}
		}
	}
}

type sharing struct {
	// turn holds one word while somebody has it. They have it while the plugin is asked too: two people who change one playlist
	// do it one after the other.
	turn chan struct{}
	book
}

// enter waits for its turn, and not for long.
func (s *sharing) enter(ctx context.Context) bool {
	if s == nil {
		return false
	}
	wait := time.NewTimer(turnLimit)
	defer wait.Stop()
	select {
	case s.turn <- struct{}{}:
		return true
	case <-ctx.Done():
	case <-wait.C:
	}
	return false
}

func (s *sharing) done() { <-s.turn }

// book is what's remembered. Whoever uses it holds sharing's lock.
type book struct {
	plugin *plugin
	path   string
	log    *slog.Logger
	shares []*shared
	// people are all who have opened needle here, by their name in small letters.
	people map[string]string
}

type bookFile struct {
	People map[string]string `json:"people"`
	Shares []*shared         `json:"shares"`
}

// newSharing is nil if there's no folder to remember it in.
func newSharing(folder string, log *slog.Logger) (*sharing, error) {
	if folder == "" {
		return nil, nil
	}
	token, err := pluginToken(filepath.Join(folder, pluginFile))
	if err != nil {
		return nil, errors.New("SHARE_DIR can't be used: " + err.Error())
	}
	s := &sharing{turn: make(chan struct{}, 1)}
	s.book = book{plugin: newPlugin(token, log), path: filepath.Join(folder, shareFile), log: log, people: map[string]string{}}
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	var f bookFile
	// Starting empty would end everybody's sharing with the next change.
	if err := json.Unmarshal(raw, &f); err != nil {
		return nil, errors.New(s.path + " is damaged: " + err.Error())
	}
	s.shares = f.Shares
	if f.People != nil {
		s.people = f.People
	}
	return s, nil
}

// pluginToken reads the plugin's password, or makes one on the first start.
func pluginToken(path string) (string, error) {
	raw, err := os.ReadFile(path) //nolint:gosec // The folder is the admin's choice.
	if err == nil {
		if t := strings.TrimSpace(string(raw)); len(t) >= 20 {
			return t, nil
		}
		return "", errors.New(path + " is too short")
	}
	if !errors.Is(err, fs.ErrNotExist) {
		return "", err
	}
	t := rand.Text() + rand.Text()
	return t, os.WriteFile(path, []byte(t+"\n"), 0o600) //nolint:gosec // The folder is the admin's choice.
}

// save writes a new file and puts it in place of the old one, so that there's always a whole one.
func (b *book) save() error {
	raw, err := json.Marshal(bookFile{b.people, b.shares})
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(b.path), shareFile+"-*")
	if err != nil {
		return err
	}
	_, err = f.Write(raw)
	err = errors.Join(err, f.Sync(), f.Close())
	if err == nil {
		err = os.Rename(f.Name(), b.path)
	}
	if err != nil {
		_ = os.Remove(f.Name())
	}
	return err
}

func (b *book) find(playlist string) *shared {
	for _, x := range b.shares {
		if x.Playlist == playlist {
			return x
		}
	}
	return nil
}

func (b *book) drop(x *shared) {
	b.shares = slices.DeleteFunc(b.shares, func(o *shared) bool { return o == x })
}

// read gets what's in a shared playlist. One that its owner deleted isn't shared any longer.
func (b *book) read(ctx context.Context, x *shared, patience time.Duration) (*content, error) {
	if x == nil {
		return nil, errGone
	}
	if x.now != nil && time.Since(x.at) < patience {
		return x.now, nil
	}
	c, err := b.plugin.ask(ctx, wish{Do: "get", User: x.Owner, Playlist: x.Playlist})
	if errors.Is(err, errGone) {
		b.drop(x)
		return nil, errors.Join(err, b.save())
	}
	if errors.Is(err, errFailed) && x.now != nil && patience > 0 {
		return x.now, nil
	}
	if err != nil {
		return nil, err
	}
	if x.settle(c) {
		err = b.save()
	}
	return c, err
}

func (b *book) nameOf(user string) string {
	if p, ok := b.plugin.named(user); ok && p.Name != "" {
		return p.Name
	}
	if n := b.people[user]; n != "" {
		return n
	}
	return user
}

// MARK: what everybody sees

type seenPerson struct {
	User string `json:"user"`
	Name string `json:"name"`
}

type mineShown struct {
	Playlist string        `json:"playlist"`
	With     []memberShown `json:"with"`
	By       []addition    `json:"by"`
}

type memberShown struct {
	seenPerson
	Role  string `json:"role"`
	Added int    `json:"added"`
}

type theirsShown struct {
	Playlist string     `json:"playlist"`
	Owner    seenPerson `json:"owner"`
	Role     string     `json:"role"`
	Name     string     `json:"name"`
	Comment  string     `json:"comment"`
	Changed  string     `json:"changed"`
	Songs    []string   `json:"songs"`
	// By has a name for each song, and an empty one is the owner.
	By []string `json:"by"`
	// Fresh are places of songs that came in since this person looked.
	Fresh []int `json:"fresh"`
}

type sharesShown struct {
	// CanShare is whether the plugin may act for the one who asks.
	CanShare bool          `json:"canShare"`
	People   []seenPerson  `json:"people"`
	Mine     []mineShown   `json:"mine"`
	Theirs   []theirsShown `json:"theirs"`
}

func (b *book) shown(ctx context.Context, me string) (*sharesShown, error) {
	out := &sharesShown{People: []seenPerson{}, Mine: []mineShown{}, Theirs: []theirsShown{}}
	_, out.CanShare = b.plugin.named(me)
	all := map[string]bool{}
	for u := range b.people {
		all[u] = true
	}
	for _, p := range b.plugin.chosen() {
		all[small(p.User)] = true
	}
	for u := range all {
		if u != me {
			out.People = append(out.People, seenPerson{u, b.nameOf(u)})
		}
	}
	sort.Slice(out.People, func(i, j int) bool { return strings.ToLower(out.People[i].Name) < strings.ToLower(out.People[j].Name) })
	for _, x := range slices.Clone(b.shares) {
		m := x.member(me)
		if m == nil && x.Owner != me {
			continue
		}
		c, err := b.read(ctx, x, freshFor)
		if errors.Is(err, errGone) || errors.Is(err, errRefused) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if m == nil {
			out.Mine = append(out.Mine, b.toOwner(x))
		} else {
			out.Theirs = append(out.Theirs, b.toMember(x, m, c))
		}
	}
	return out, nil
}

func (b *book) toOwner(x *shared) mineShown {
	if x == nil {
		return mineShown{}
	}
	n := map[string]int{}
	out := mineShown{Playlist: x.Playlist, By: []addition{}}
	for _, a := range x.Added {
		if a.Missing.IsZero() {
			n[a.By]++
			out.By = append(out.By, a)
		}
	}
	for _, w := range x.With {
		out.With = append(out.With, memberShown{seenPerson{w.User, b.nameOf(w.User)}, w.Role, n[w.User]})
	}
	return out
}

func (b *book) toMember(x *shared, m *member, c *content) theirsShown {
	if x == nil || m == nil || c == nil {
		return theirsShown{}
	}
	by, known, fresh := x.by(c.Songs), map[string]int{}, []int{}
	for _, song := range m.Seen {
		known[song]++
	}
	for i, song := range c.Songs {
		known[song]--
		if known[song] < 0 && by[i] != m.User {
			fresh = append(fresh, i)
		}
	}
	return theirsShown{x.Playlist, seenPerson{x.Owner, b.nameOf(x.Owner)}, m.Role, c.Name, c.Comment, c.Changed, append([]string{}, c.Songs...), by, fresh}
}

// MARK: what can be done

// shareWish is one thing somebody wants: share, stop, leave, add, remove or seen.
type shareWish struct {
	Do       string   `json:"do"`
	Playlist string   `json:"playlist"`
	With     string   `json:"with"`
	Role     string   `json:"role"`
	Songs    []string `json:"songs"`
	Index    int      `json:"index"`
}

var (
	errWrong  = errors.New("can't read that")
	errNotYou = errors.New("that isn't yours to do")
	errMoved  = errors.New("that song isn't there any longer")
)

func (b *book) act(ctx context.Context, me string, d shareWish) error {
	d.With = small(d.With)
	if !isID.MatchString(d.Playlist) || len(d.Songs) > maxAtOnce || slices.ContainsFunc(d.Songs, func(x string) bool { return !isID.MatchString(x) }) {
		return errWrong
	}
	x := b.find(d.Playlist)
	if d.Do == "share" {
		return b.share(ctx, me, x, d)
	}
	if x == nil {
		return errGone
	}
	if d.Do == "stop" {
		if x.Owner != me {
			return errNotYou
		}
		return b.without(x, d.With)
	}
	m := x.member(me)
	if m == nil {
		return errGone
	}
	switch d.Do {
	case "leave":
		return b.without(x, me)
	case "seen":
		c, err := b.read(ctx, x, freshFor)
		if err != nil || slices.Equal(m.Seen, c.Songs) {
			return err
		}
		m.Seen = slices.Clone(c.Songs)
		return b.save()
	case "add":
		if m.Role != adds {
			return errNotYou
		}
		if len(d.Songs) == 0 {
			return errWrong
		}
		return b.add(ctx, me, x, d.Songs)
	case "remove":
		if len(d.Songs) != 1 {
			return errWrong
		}
		return b.remove(ctx, me, x, d.Songs[0], d.Index)
	}
	return errWrong
}

func (b *book) share(ctx context.Context, me string, x *shared, d shareWish) error {
	if d.Role != listens && d.Role != adds {
		return errWrong
	}
	_, chosen := b.plugin.named(d.With)
	if d.With == me || (!chosen && b.people[d.With] == "") {
		return errWrong
	}
	// Whether it's theirs is for Navidrome to say, every time.
	c, err := b.plugin.ask(ctx, wish{Do: "get", User: me, Playlist: d.Playlist})
	if err != nil {
		return err
	}
	if x == nil || x.Owner != me {
		if x != nil {
			b.drop(x)
		}
		x = &shared{Playlist: d.Playlist, Owner: me}
		b.shares = append(b.shares, x)
	}
	x.settle(c)
	if m := x.member(d.With); m != nil {
		m.Role = d.Role
	} else {
		x.With = append(x.With, member{d.With, d.Role, slices.Clone(c.Songs)})
	}
	return b.save()
}

func (b *book) without(x *shared, user string) error {
	if x == nil {
		return errGone
	}
	x.With = slices.DeleteFunc(x.With, func(m member) bool { return m.User == user })
	if len(x.With) == 0 {
		b.drop(x)
	}
	return b.save()
}

func (b *book) add(ctx context.Context, me string, x *shared, songs []string) error {
	// What the owner changed a moment ago mustn't be taken for an addition.
	before, err := b.read(ctx, x, 0)
	if err != nil || x == nil {
		return err
	}
	if len(before.Songs)+len(songs) > maxSongs {
		return errWrong
	}
	// Written down first. If something breaks in between, the songs are still theirs once they turn up.
	now := time.Now()
	for _, song := range songs {
		x.Added = append(x.Added, addition{song, me, now})
	}
	if err := b.save(); err != nil {
		x.forget(songs, me)
		return err
	}
	c, err := b.plugin.ask(ctx, wish{Do: "add", User: x.Owner, Playlist: x.Playlist, Songs: songs})
	if err != nil {
		x.at = time.Time{}
		if !errors.Is(err, errAway) {
			x.forget(songs, me)
			return errors.Join(err, b.save())
		}
		return err
	}
	// Navidrome leaves out songs it doesn't know.
	more := map[string]int{}
	for _, song := range c.Songs {
		more[song]++
	}
	for _, song := range before.Songs {
		more[song]--
	}
	x.forget(slices.DeleteFunc(slices.Clone(songs), func(song string) bool { more[song]--; return more[song] >= 0 }), me)
	x.settle(c)
	return b.save()
}

func (b *book) remove(ctx context.Context, me string, x *shared, song string, index int) error {
	c, err := b.read(ctx, x, 0)
	if err != nil || x == nil {
		return err
	}
	by := x.by(c.Songs)
	is := func(i int) bool { return i >= 0 && i < len(c.Songs) && c.Songs[i] == song && by[i] == me }
	// Somebody may have changed the order since this person looked.
	if !is(index) {
		index = -1
		for i := range c.Songs {
			if is(i) {
				index = i
			}
		}
	}
	if index < 0 {
		if slices.Contains(c.Songs, song) {
			return errNotYou
		}
		return errMoved
	}
	c, err = b.plugin.ask(ctx, wish{Do: "remove", User: x.Owner, Playlist: x.Playlist, Songs: []string{song}, Index: index})
	if err != nil {
		x.at = time.Time{}
		return err
	}
	for i, a := range slices.Backward(x.Added) {
		if a.Song == song && a.By == me && a.Missing.IsZero() {
			x.Added = slices.Delete(x.Added, i, i+1)
			break
		}
	}
	x.settle(c)
	return b.save()
}

// MARK: handlers

func (h *handler) shareAsk(w http.ResponseWriter, r *http.Request) { h.withShares(w, r, nil) }

func (h *handler) shareDo(w http.ResponseWriter, r *http.Request) {
	h.withShares(w, r, func() (*shareWish, error) {
		var d shareWish
		return &d, json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&d)
	})
}

// withShares finds out who asks, does what they want, and answers with all that they share then. Nobody has their turn while
// something comes in or goes out: that can take as long as the other end likes.
func (h *handler) withShares(w http.ResponseWriter, r *http.Request, want func() (*shareWish, error)) {
	if h.sharing == nil {
		refuse(w, http.StatusNotFound, "this server doesn't share playlists")
		return
	}
	me, name, ok := h.liveUser(w, r)
	if !ok {
		return
	}
	var d *shareWish
	if want != nil {
		var err error
		if d, err = want(); err != nil {
			refuse(w, http.StatusBadRequest, errWrong.Error())
			return
		}
	}
	if !h.sharing.enter(r.Context()) {
		refuse(w, http.StatusServiceUnavailable, "busy")
		return
	}
	all, did, err := h.sharing.serve(r.Context(), me, name, d)
	h.sharing.done()
	switch {
	case err == nil:
		answer(w, all)
	case did:
		// It's done, and only the lists can't be read right now.
		w.WriteHeader(http.StatusAccepted)
	case errors.Is(err, errAway), errors.Is(err, errFailed):
		refuse(w, http.StatusServiceUnavailable, err.Error())
	case errors.Is(err, errWrong):
		refuse(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, errNotYou), errors.Is(err, errRefused):
		refuse(w, http.StatusForbidden, err.Error())
	case errors.Is(err, errMoved):
		refuse(w, http.StatusConflict, err.Error())
	case errors.Is(err, errGone):
		refuse(w, http.StatusNotFound, errGone.Error())
	default:
		h.sharing.log.Error("can't remember who shares what", "why", err.Error())
		refuse(w, http.StatusInternalServerError, "the server can't remember that")
	}
}

// serve says whether the wish was carried out, also if there's an error afterwards.
func (b *book) serve(ctx context.Context, me, name string, d *shareWish) (all *sharesShown, did bool, err error) {
	if b.people[me] == "" && len(b.people) < maxPeople {
		b.people[me] = name
		if err := b.save(); err != nil {
			b.log.Error("can't remember who shares what", "why", err.Error())
		}
	}
	if d != nil {
		if err := b.act(ctx, me, *d); err != nil {
			return nil, false, err
		}
		did = true
	}
	if b.plugin.chosen() == nil {
		return nil, did, errAway
	}
	all, err = b.shown(ctx, me)
	return all, did, err
}
