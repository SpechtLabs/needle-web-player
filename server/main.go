// needle-web-player serves the page and forwards the few calls it needs to Navidrome.
package main

import (
	"context"
	"embed"
	"errors"
	"flag"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

//go:embed all:dist
var dist embed.FS

// version is set by the release build.
var version = "dev"

func main() {
	health := flag.Bool("health", false, "ask the running server whether it's well, for the container's health check")
	flag.Parse()

	listen := os.Getenv("LISTEN")
	if listen == "" {
		listen = ":8080"
	}
	if *health {
		os.Exit(checkHealth(listen))
	}

	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	header := os.Getenv("USER_HEADER")
	upstream, err := upstreamURL(os.Getenv("NAVIDROME_URL"))
	if err != nil && header == "" {
		log.Error(err.Error())
		os.Exit(2)
	}
	ai, err := newGateway(os.Getenv, log)
	if err != nil {
		log.Error(err.Error())
		os.Exit(2)
	}
	shares, err := newSharing(os.Getenv("SHARE_DIR"), log)
	if err != nil {
		log.Error(err.Error())
		os.Exit(2)
	}
	files, err := fs.Sub(dist, "dist")
	if err != nil {
		log.Error(err.Error())
		os.Exit(2)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	if ai != nil {
		go ai.watch(ctx)
	}
	srv := &http.Server{
		Addr:    listen,
		Handler: newHandler(upstream, header, ai, shares, files, log, ctx.Done()),
		// No limit on writing: a paused song may keep its connection for hours.
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		IdleTimeout:       2 * time.Minute,
		MaxHeaderBytes:    32 << 10,
	}
	go func() {
		<-ctx.Done()
		// Songs that are still being sent don't hold up the end for long.
		wait, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if srv.Shutdown(wait) != nil {
			_ = srv.Close()
		}
	}()
	log.Info("listening", "address", listen, "version", version, "straight", header != "")
	err = srv.ListenAndServe()
	stop()
	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Error(err.Error())
		os.Exit(1)
	}
}

func upstreamURL(s string) (*url.URL, error) {
	if s == "" {
		return nil, errors.New("NAVIDROME_URL is missing, for example http://navidrome:4533")
	}
	return plainURL("NAVIDROME_URL", s)
}

func plainURL(name, s string) (*url.URL, error) {
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, errors.New(name + " isn't an http or https address")
	}
	if u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New(name + " must be the plain address, without a user, a query or a fragment")
	}
	u.Path = strings.TrimSuffix(u.Path, "/")
	return u, nil
}

func checkHealth(listen string) int {
	host, port, err := net.SplitHostPort(listen)
	if err != nil {
		return 1
	}
	if host == "" || host == "0.0.0.0" || host == "::" {
		host = "127.0.0.1"
	}
	c := http.Client{Timeout: 3 * time.Second}
	r, err := c.Get("http://" + net.JoinHostPort(host, port) + "/healthz")
	if err != nil {
		return 1
	}
	defer func() { _ = r.Body.Close() }()
	if r.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}
