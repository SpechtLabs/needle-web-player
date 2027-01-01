//go:build wasip1

// The needle plugin for Navidrome. It reads and changes playlists that somebody shared in needle, in the name of their owner.
//
// It opens a connection to needle's server and does three things that come in over it: read a playlist, add songs to one, and take
// one out. Each time it checks that the playlist belongs to the person it's supposed to act for. Navidrome itself
// refuses anybody an admin didn't choose for this plugin.
package main

import (
	"encoding/json"
	"errors"
	"net/url"
	"strconv"
	"strings"

	"github.com/navidrome/navidrome/plugins/pdk/go/host"
	"github.com/navidrome/navidrome/plugins/pdk/go/lifecycle"
	"github.com/navidrome/navidrome/plugins/pdk/go/pdk"
	"github.com/navidrome/navidrome/plugins/pdk/go/scheduler"
	"github.com/navidrome/navidrome/plugins/pdk/go/websocket"
)

const line = "needle"

type plugin struct{}

func init() {
	lifecycle.Register(plugin{})
	websocket.Register(plugin{})
	scheduler.Register(plugin{})
}

func main() {}

// needle's server asks something every ten seconds, so a connection that's silent for longer is lost.
const silence = 35

func (plugin) OnInit() error {
	connect()
	// Navidrome doesn't open a lost connection again by itself.
	_, err := host.SchedulerScheduleRecurring("@every 5s", "look", "look")
	return err
}

// OnCallback only looks and never sends. Two words on their way at once would break the connection, and the answers below go out
// one after the other.
func (plugin) OnCallback(scheduler.SchedulerCallbackRequest) error {
	if heard, err := host.CacheHas(line); err == nil && !heard {
		connect()
	}
	return nil
}

func connect() {
	address, _ := pdk.GetConfig("address")
	token, _ := pdk.GetConfig("token")
	u, err := url.Parse(strings.TrimSpace(address))
	if err != nil || u.Host == "" {
		pdk.Log(pdk.LogError, "the address of needle's server is missing, for example http://needle:8080")
		return
	}
	u.Scheme = map[string]string{"https": "wss", "wss": "wss"}[u.Scheme]
	if u.Scheme == "" {
		u.Scheme = "ws"
	}
	// One that's only silent is still there.
	_ = host.WebSocketCloseConnection(line, 1000, "")
	if _, err := host.WebSocketConnect(u.JoinPath("plugin").String(), map[string]string{"Authorization": "Bearer " + strings.TrimSpace(token)}, line); err != nil {
		pdk.Log(pdk.LogWarn, "needle's server doesn't answer: "+err.Error())
		return
	}
	_ = host.CacheSetInt(line, 1, silence)
	pdk.Log(pdk.LogInfo, "connected to needle's server")
}

type person struct {
	User string `json:"user"`
	Name string `json:"name"`
}

// chosen are those an admin chose for this plugin.
func chosen() ([]person, error) {
	all, err := host.UsersGetUsers()
	if err != nil {
		return nil, err
	}
	people := make([]person, 0, len(all))
	for _, u := range all {
		people = append(people, person{u.UserName, u.Name})
	}
	return people, nil
}

func say(v any) error {
	raw, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return host.WebSocketSendText(line, string(raw))
}

type wish struct {
	ID       string   `json:"id"`
	Do       string   `json:"do"`
	User     string   `json:"user"`
	Playlist string   `json:"playlist"`
	Songs    []string `json:"songs"`
	Index    int      `json:"index"`
}

type content struct {
	Owner   string   `json:"owner"`
	Name    string   `json:"name"`
	Comment string   `json:"comment"`
	Changed string   `json:"changed"`
	Songs   []string `json:"songs"`
}

// maxSongs is where a playlist becomes too large to be sent around every half minute.
const maxSongs = 50_000

var (
	errGone  = errors.New("gone")
	errLarge = errors.New("large")
)

func (plugin) OnTextMessage(r websocket.OnTextMessageRequest) error {
	var w wish
	if err := json.Unmarshal([]byte(r.Message), &w); err != nil || w.ID == "" {
		return nil
	}
	_ = host.CacheSetInt(line, 1, silence)
	out := map[string]any{"id": w.ID}
	var err error
	if w.Do == "people" {
		out["people"], err = chosen()
	} else {
		out["playlist"], err = do(w)
	}
	if err != nil {
		out = map[string]any{"id": w.ID, "error": err.Error()}
	}
	return say(out)
}

func do(w wish) (*content, error) {
	// Whatever is asked for, it has to be a playlist of this person.
	c, err := read(w)
	if err != nil {
		return nil, err
	}
	change := url.Values{"playlistId": {w.Playlist}}
	switch w.Do {
	case "get":
		return c, nil
	case "add":
		if len(w.Songs) == 0 {
			return nil, errors.New("no songs")
		}
		if len(c.Songs)+len(w.Songs) > maxSongs {
			return nil, errLarge
		}
		change["songIdToAdd"] = w.Songs
	case "remove":
		if len(w.Songs) != 1 || w.Index < 0 || w.Index >= len(c.Songs) || c.Songs[w.Index] != w.Songs[0] {
			return nil, errors.New("that song isn't there")
		}
		change.Set("songIndexToRemove", strconv.Itoa(w.Index))
	default:
		return nil, errors.New("unknown wish")
	}
	if err := call("updatePlaylist", w.User, change, nil); err != nil {
		return nil, err
	}
	return read(w)
}

func read(w wish) (*content, error) {
	var p struct {
		Owner   string `json:"owner"`
		Name    string `json:"name"`
		Comment string `json:"comment"`
		Changed string `json:"changed"`
		Entry   []struct {
			ID string `json:"id"`
		} `json:"entry"`
	}
	if err := call("getPlaylist", w.User, url.Values{"id": {w.Playlist}}, &p); err != nil {
		return nil, err
	}
	if !strings.EqualFold(p.Owner, w.User) {
		return nil, errGone
	}
	if len(p.Entry) > maxSongs {
		return nil, errLarge
	}
	c := &content{p.Owner, p.Name, p.Comment, p.Changed, make([]string, 0, len(p.Entry))}
	for _, e := range p.Entry {
		c.Songs = append(c.Songs, e.ID)
	}
	return c, nil
}

func call(name, user string, params url.Values, playlist any) error {
	params.Set("u", user)
	raw, err := host.SubsonicAPICall(name + "?" + params.Encode())
	if err != nil {
		return err
	}
	var a struct {
		R struct {
			Status string `json:"status"`
			Error  struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
			Playlist json.RawMessage `json:"playlist"`
		} `json:"subsonic-response"`
	}
	if err := json.Unmarshal([]byte(raw), &a); err != nil {
		return err
	}
	switch {
	case a.R.Error.Code == 70:
		return errGone
	case a.R.Status != "ok":
		return errors.New("Navidrome says: " + a.R.Error.Message)
	case playlist == nil:
		return nil
	}
	return json.Unmarshal(a.R.Playlist, playlist)
}

func (plugin) OnClose(r websocket.OnCloseRequest) error {
	pdk.Log(pdk.LogWarn, "the connection to needle's server ended: "+r.Reason)
	_ = host.CacheRemove(line)
	return nil
}

func (plugin) OnError(r websocket.OnErrorRequest) error {
	pdk.Log(pdk.LogWarn, "the connection to needle's server broke: "+r.Error)
	_ = host.CacheRemove(line)
	return nil
}
