package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// Navidrome lets nobody but the owner change a playlist, or even read a private one. Its plugin from this repository can do
// that in the owner's name, for the people an admin chose. It opens the connection, so Navidrome needs no open door, and it
// knows three things only: read a playlist, add songs to it, take one out.

var (
	errAway    = errors.New("the plugin isn't connected")
	errGone    = errors.New("no such playlist")
	errRefused = errors.New("refused by Navidrome")
)

// A playlist of tens of thousands of songs fits.
const maxWord = 4 << 20

type person struct {
	User string `json:"user"`
	Name string `json:"name"`
}

// wish is what the plugin is asked for.
type wish struct {
	ID       string   `json:"id"`
	Do       string   `json:"do"`
	User     string   `json:"user"`
	Playlist string   `json:"playlist"`
	Songs    []string `json:"songs,omitempty"`
	// Index is where the one song to take out stands.
	Index int `json:"index,omitempty"`
}

type content struct {
	Owner   string   `json:"owner"`
	Name    string   `json:"name"`
	Comment string   `json:"comment"`
	Changed string   `json:"changed"`
	Songs   []string `json:"songs"`
}

// word is what the plugin says: who it may act for, or the answer to a wish.
type word struct {
	ID       string   `json:"id"`
	Error    string   `json:"error"`
	Playlist *content `json:"playlist"`
	People   []person `json:"people"`
}

type plugin struct {
	token string
	log   *slog.Logger
	// patience is how long it may stay silent, limit how long an answer may take.
	patience, limit time.Duration

	mu      sync.Mutex
	conn    *websocket.Conn
	people  []person
	waiting map[string]chan word
	count   int
}

func newPlugin(token string, log *slog.Logger) *plugin {
	return &plugin{token: token, log: log, patience: 30 * time.Second, limit: 15 * time.Second, waiting: map[string]chan word{}}
}

func (p *plugin) connect(w http.ResponseWriter, r *http.Request) {
	given := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if subtle.ConstantTimeCompare([]byte(given), []byte(p.token)) != 1 {
		refuse(w, http.StatusUnauthorized, "wrong token")
		return
	}
	// The limit for reading a request would end the connection with it.
	_ = http.NewResponseController(w).SetReadDeadline(time.Time{})
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		p.log.Warn("the plugin can't connect", "why", err.Error())
		return
	}
	c.SetReadLimit(maxWord)
	p.mu.Lock()
	old := p.conn
	p.conn, p.people = c, nil
	p.mu.Unlock()
	if old != nil {
		_ = old.CloseNow()
	}
	p.log.Info("the plugin is connected")
	err = p.listen(r.Context(), c)
	_ = c.CloseNow()
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.conn == c {
		p.conn, p.people = nil, nil
		p.log.Warn("the plugin is gone", "why", err.Error())
	}
}

func (p *plugin) listen(ctx context.Context, c *websocket.Conn) error {
	for {
		wait, cancel := context.WithTimeout(ctx, p.patience)
		_, raw, err := c.Read(wait)
		cancel()
		if err != nil {
			return err
		}
		var said word
		if json.Unmarshal(raw, &said) != nil {
			return errors.New("can't read what it says")
		}
		p.mu.Lock()
		if said.ID == "" {
			p.people = said.People
		} else if to := p.waiting[said.ID]; to != nil {
			delete(p.waiting, said.ID)
			to <- said
		}
		p.mu.Unlock()
	}
}

// chosen are the people it may act for. Nil while it isn't connected.
func (p *plugin) chosen() []person {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.people
}

// named finds the exact name Navidrome has for a user.
func (p *plugin) named(user string) (person, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, x := range p.people {
		if strings.EqualFold(x.User, user) {
			return x, true
		}
	}
	return person{}, false
}

func (p *plugin) ask(ctx context.Context, x wish) (*content, error) {
	to := make(chan word, 1)
	p.mu.Lock()
	c := p.conn
	p.count++
	x.ID = strconv.Itoa(p.count)
	if c != nil {
		p.waiting[x.ID] = to
	}
	p.mu.Unlock()
	if c == nil {
		return nil, errAway
	}
	defer func() {
		p.mu.Lock()
		delete(p.waiting, x.ID)
		p.mu.Unlock()
	}()
	owner, ok := p.named(x.User)
	if !ok {
		return nil, errRefused
	}
	x.User = owner.User
	// Somebody who closes the page doesn't end a change halfway, nor the connection with it.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), p.limit)
	defer cancel()
	raw, err := json.Marshal(x)
	if err != nil {
		return nil, err
	}
	if c.Write(ctx, websocket.MessageText, raw) != nil {
		return nil, errAway
	}
	select {
	case said := <-to:
		switch {
		case said.Error == "gone":
			return nil, errGone
		case said.Error != "" || said.Playlist == nil:
			p.log.Warn("the plugin couldn't do it", "do", x.Do, "why", said.Error)
			return nil, errRefused
		case !strings.EqualFold(said.Playlist.Owner, x.User):
			return nil, errGone
		}
		return said.Playlist, nil
	case <-ctx.Done():
		return nil, errAway
	}
}
