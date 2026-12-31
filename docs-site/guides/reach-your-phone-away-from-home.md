---
title: Connect with Tailscale or Cloudflare
description: Use the phone and web apps away from home over Tailscale, a Cloudflare tunnel or your own encrypted relay.
order: 3
---

Your phone reaches your machines directly on your home network. Away from home, use Tailscale if you have it. If you don't, use your own Cloudflare account.

## Tailscale

Install Tailscale on your phone and on the machine running Team Machine, signed in to the same tailnet. Then run this on the machine and scan the code with the phone:

```sh
tm app connect --setup
```

The code includes your Tailscale address and your local one, so the phone connects at home and away without pairing again. If you paired before installing Tailscale, scan a new code. To leave out the local address, use `tm app connect --tailnet`.

Your machines can reach each other over Tailscale too. See [Add a second machine](/guides/add-a-second-machine).

## A Cloudflare tunnel

`tm daemon tunnel` opens a Cloudflare tunnel to the daemon.

```sh
tm daemon tunnel start
tm daemon tunnel status
tm app connect
```

By default this is a quick tunnel on `trycloudflare.com`, with a new address each time. For a fixed address on your own domain, create a tunnel with `cloudflared tunnel create` and `cloudflared tunnel route dns`, then point Team Machine at it (credentials default to `~/.cloudflared/<uuid>.json`):

```sh
tm daemon tunnel setup cloudflare --tunnel-id <uuid> --hostname tm.example.com
tm daemon tunnel setup auto-start yes
```

`tm daemon tunnel setup public-url https://host` sets the address that `tm app connect` advertises. `tm daemon tunnel setup pin <PIN>` sets a PIN, 6 to 128 letters and digits.

Remote pairing is closed by default. To pair your phone, open a 15-minute window:

```sh
tm app relay pair open
```

While the window is open, the designated phone pairs as soon as it registers, and any other device is still refused. The window closes when a device pairs, or early with `tm app relay pair close`.

A device that registers without an open window waits as a pending request. Compare the fingerprint on screen with the one on the phone, then trust or reject it:

```sh
tm app relay device approve <request-id>
tm app relay device deny <request-id>
```

## Self-hosted Cloudflare Workers sync relay

The relay runs on your own Cloudflare account using Workers and Durable Objects (`gui/server/wrangler.cloud.toml`). Session history, project names, tasks and commands are encrypted on your machines (`XChaCha20-Poly1305`) before they leave, so Cloudflare routes the sync without reading it. The relay is off until you turn it on. See [relay and security](/advanced/relay-and-security).

```sh
tm app relay on
tm app relay status
```

## Stop a tunnel

```sh
tm daemon tunnel stop
```
