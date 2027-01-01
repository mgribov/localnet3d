# localnet3d

Discovers, monitors and troubleshoots networks, in an interactive 3D environment.

![A made-up network: hosts in groups around the router, with tunnels of traffic to the internet](docs/demo.png)

It draws your network as a space you can fly through, live, from the data of ntopng, NetFlow, Nagios, Home Assistant, your switch and your DHCP server, and from what
devices announce about themselves. A problem lights a beacon that is visible from everywhere, and one key takes you there. It only looks, and
never changes anything on your network.

- **See who talks to whom,** how fast and in what way. Every conversation is a tunnel you can open.
- **See trouble:** failed checks, traffic spikes, slow links and devices that are new.
- **Play captures** from tcpdump or Wireshark in the same space, with pause and single steps.
- **Explore it together.** People who look at the same time can see each other in the space, point and follow. Off by default.
- **Set it up in minutes.** Setup finds devices and sources by itself, and asks before it sends anything.

## Try it

Needs [Node](https://nodejs.org) 22.18 or newer, and a browser with WebGL 2.

    npm install
    npm run build
    npm start -- --demo      # a made-up network, at http://localhost:8420

For your own network, stop the demo with Ctrl+C, then:

    npm run setup            # asks what it needs, and tries each source
    npm start

## Documentation

| | |
|---|---|
| [Getting started](docs/getting-started.md) | from the demo to your own network, step by step |
| [Using it](docs/using.md) | flying, lenses, filters, the internet, captures, and what it notices by itself |
| [Configuration](docs/configuration.md) | every setting, each source, listening through another computer, several networks |
| [On a Raspberry Pi](docs/raspberry-pi.md) | install it on a Pi, or any Debian or Ubuntu, and keep it up to date |
| [Building a release](docs/releasing.md) | make and check the packages |
| [Architecture](docs/architecture.md) | how it is built, its rules, and how to add a data source |

## State

Early, but in daily use: discovery, health, tunnels, lenses, filters, captures, the internet view, spikes, new devices, the event log and the packages all
work. It hasn't been tried on many networks yet. A VR mode is planned.

## Security and privacy

- The page is only open on the computer itself until you choose a password. Setup then offers encryption.
- Settings hold passwords of your sources. They are readable only by you, and never appear on the page or in a log.
- Contents of packets are never stored or shown. A capture you play never leaves your browser.
- The one thing it fetches from the internet is a monthly list of address owners. `owners: false` stops that.
- Only look at networks you are allowed to.

## License

[BSD 3-Clause](LICENSE). For the work of others in it, see [THIRD_PARTY.md](THIRD_PARTY.md). Owners of internet addresses: IP to ASN Lite by
[DB-IP](https://db-ip.com), CC BY 4.0. Icons: [Font Awesome Free](https://fontawesome.com/license/free), CC BY 4.0.
