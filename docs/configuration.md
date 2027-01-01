# Configuration

Setup writes all of this for you: `npm run setup`, or `sudo localnet3d setup` for the package. Once there are settings, it shows a list of what can be changed, and saves only at
"Done, save it". This page is for editing by hand.

| | From its folder | As a package |
|---|---|---|
| Settings | `~/.config/localnet3d/networks/NAME/settings.yaml` | `/var/lib/localnet3d/networks/NAME/settings.yaml` |
| What it has learned: known devices, places, events | `state.db` next to it | the same |
| After a change | stop it, and `npm start` | `sudo localnet3d start`, which restarts it |

The file is readable only by its owner, because it holds passwords. Setup keeps the version before as `settings.yaml.old`, because it doesn't keep comments. A
mistake is reported with its line, and never with the value, which could be a password.

## A complete example

```yaml
page: { port: 8420 }
groups:
  - { name: LAN, ranges: [192.168.1.0/24], direct: true }
  - { name: Servers, ranges: [10.0.5.0/24] }
hosts:
  - { match: 192.168.1.1, kind: router }
  - { match: server1, kind: web, shape: tower }
  - { match: phone2, private: true }
  - { match: tv1, sleeper: true }
limits: { spike: 10, unknown: 50, times: 5, learn: 24 }
shapes: { home: cylinder, web: diamond }
owners: true
inputs:
  - { id: discover, type: discover, ranges: [192.168.1.0/24], ask: true, ear: { interface: eth0 } }
  - { id: ntopng, type: ntopng, url: "http://192.168.1.1:3000", user: viewer, password: "secret", interface: 0 }
  - { id: nagios, type: nagios, url: "https://nagios.example.com/nagios", user: viewer, password: "secret" }
  - { id: switch, type: snmp, host: 192.168.1.2, community: public }
```

## page

| Setting | Default | |
|---|---|---|
| `port` | 8420 | |
| `address` | `127.0.0.1` | only this computer. `0.0.0.0` lets others in, and needs a password |
| `password` | none | scrambled. Only setup can make it |
| `https` | off | `true` encrypts the page with a certificate that localnet3d makes and renews itself. Browsers warn once |
| `together` | `false` | `true` lets people who look at the page at the same time see each other in it, as small balls with a name. At most 16 |
| `bluetooth` | `false` | `true` shows the Bluetooth view to visitors from the internet, too. Otherwise only at home |
| `certificate`, `key` | none | files with a certificate of your own. They go together |

## groups

Your local networks. The first one with `direct` is the main one. An address in none of them is shown under "Other local", or as an internet host.

| Setting | |
|---|---|
| `name` | as shown on the page |
| `ranges` | one or more, such as `192.168.1.0/24` |
| `direct` | `true` if it is on the same cable or Wi-Fi as this computer, without a router in between. Only then do hardware addresses tell devices apart |

## hosts

What you know better. `match` is a name, an address or a hardware address.

| Setting | |
|---|---|
| `name` | what to call it |
| `kind` | what it is, see [Shapes](#shapes) |
| `shape` | another shape for this host alone |
| `private` | `true` hides its name: it is shown as "phone 1". Its panel still has everything |
| `link` | the speed its link should have, in bit/s. It warns when the link is slower |
| `sleeper` | `true` for a device whose link may be slow while it sleeps |
| `also` | other addresses or hardware addresses of the same device, such as `["00:00:5e:00:53:07"]`. Then it is one host, and not several |
| `bluetooth` | its Bluetooth address, or the number of a beacon it sends, to recognize it in the Bluetooth view |
| `gate` | `true` for an internet host whose checks are about the internet connection itself. Its state then colors the ring |

## Shapes

Each kind has a shape, and `?` on the page shows them all. `shapes` changes them for whole kinds.

- **Kinds:** `router`, `web`, `server`, `storage`, `network`, `computer`, `phone`, `media`, `printer`, `home`, `camera`, `internet`, `unknown`
- **Shapes:** `large-diamond`, `diamond`, `tower`, `discs`, `dome`, `cube`, `tile`, `screen`, `box`, `cylinder`, `cone`, `sphere`, `pyramid`

A host becomes a `web` server only when you say so, because nearly every device has a web page. Hosts of one shape stand together.

## limits

| Setting | Default | |
|---|---|---|
| `spike` | 10 | Mbit/s. Less than this is never a spike |
| `times` | 5 | how many times its usual peak a spike is |
| `unknown` | 50 | Mbit/s, for conversations known for less than a day |
| `learn` | 24 | hours in which every device counts as known |

## owners

`true` fetches a list of who owns which internet address, once a month, about 7 MB, from [DB-IP](https://db-ip.com). No address of yours is ever sent. `false`
stops it, and internet hosts are then not grouped by company.

## network

`router` is the hardware address of your router. Setup writes it, and a network is recognized by it. Remove it only when the router was replaced, and
then run setup.

## inputs

The sources of data. Each has an `id` of your choice, in small letters, digits and dashes, a `type`, and if you like a `title` for the page. When two say different
things about a host, the first one in the list counts. The same type can be there several times, such as for two switches.

### discover: devices that announce themselves

| Setting | Default | |
|---|---|---|
| `ranges` | needed | the networks whose devices count |
| `ear` | none | where to listen: `interface`, and for another computer also `ssh` and `key` |
| `ask` | `false` | `true` also sends questions, at most 50 packets a second to 1024 addresses. It never tries a password |
| `again` | 10 | minutes between looking for new addresses, 0 for only once |

It needs `ear`, `ask`, or both. Listening on this computer needs the right to: `sudo setcap cap_net_raw,cap_net_admin=eip $(which tcpdump)`. The package has a
`tcpdump` of its own for that.

### ntopng: conversations

| Setting | Default | |
|---|---|---|
| `url` | needed | such as `http://192.168.1.1:3000` |
| `user`, `password` | needed | better a user of its own that can't change anything than `admin` |
| `interface` | needed | ntopng's number of the network port it listens on. Setup finds it |
| `seconds` | 5 | between questions |

### netflow: conversations, as reported by a router

NetFlow 5, 9 and IPFIX. Set the active timeout on the router to 60 seconds: the picture waits for the slowest report, and with more than 5 minutes speeds are
wrong.

| Setting | Default | |
|---|---|---|
| `port` | 2055 | |
| `address` | `0.0.0.0` | on which address of this computer |
| `from` | everybody | addresses of your routers. List them, or anybody on the network could send made-up traffic |
| `sampling` | from the router | one packet in how many is counted, if the router doesn't say so |

On a Linux router without NetFlow, `softflowd` does the same:

    softflowd -i eth0 -v 9 -t maxlife=60 -n 192.168.1.5:2055

### listen: conversations, on this computer's own network port

On a mirror port of a switch it sees everything there. On an ordinary port it sees only its own traffic, and says so.

| Setting | Default | |
|---|---|---|
| `interface` | needed | such as `eth0` |
| `look` | 300 | bytes of each packet that are looked at to recognize names. They are not kept |

```yaml
inputs:
  - { id: netflow, type: netflow, port: 2055, from: [192.168.1.1] }
  - { id: listen, type: listen, interface: eth0 }
```

### nagios: health

Nagios Core 4. Either over its page, with `url`, `user` and `password`, for a user in `authorized_for_all_hosts` and `authorized_for_all_services`. Or on the same
computer, with the files `status` (its `status.dat`) and `objects` (its `objects.cache`). `seconds`, 10, is the time between questions.

### snmp: ports of a switch

| Setting | Default | |
|---|---|---|
| `host` | needed | a switch, router or access point |
| `community` | `public` | SNMP version 2c, read-only is enough |
| `seconds` | 10 | between questions |

### homeassistant: what your smart home knows about devices

Names, rooms, models, firmware, and what devices measure, such as power, temperature, battery and ink. It shows in the panel of a host that is on the map already, and a name you gave a
device in Home Assistant becomes its label.

| Setting | Default | |
|---|---|---|
| `url` | needed | such as `http://homeassistant.local:8123` |
| `token` | needed | a long-lived access token: in Home Assistant, your name at the bottom left, then Security, at the very bottom |
| `seconds` | 15 | between questions |

**The token** can do what its user can, such as switch things. Home Assistant has none that can only read. localnet3d never sends anything but four questions, but better make a
user for it that isn't an administrator.

**Recognizing devices:** by hardware address, by the address of their own page, and Matter devices by the name they announce, which needs the `discover` source with an ear or `ask`. Devices
behind a hub, such as Zigbee bulbs, aren't on the network themselves and don't show.

**What stays there:** who is at home, doors, locks, movement, places, cameras' pictures and what somebody watches. Everybody who may open the page sees the rest.

### bluetooth: what is nearby

A Linux computer with a Bluetooth adapter listens, over SSH, with a key that can do nothing else. Several of them are several sources. It needs the packages `bluez` and `tcpdump`, and the login
has to be root. Setup makes the key, and shows the command that puts it in place.

| Setting | Default | |
|---|---|---|
| `ssh` | needed | such as `root@router3`. The computer localnet3d runs on works too, as `root@localhost` |
| `key` | none | made by setup |
| `place` | name of the computer | what to call the place |

- **Take an adapter that isn't used for anything else.** Everything it handles comes along, and is thrown away here. If it was off, it is switched off again afterwards.
- It looks for Bluetooth low energy devices, which sends short questions to them. Older devices that only speak classic Bluetooth aren't heard.
- **Not possible:** seeing who is connected with whom. That takes a special receiver.
- Sensors that Home Assistant hears come from the source `homeassistant`.

**Phones** change their address every few minutes, so that nobody can follow them. To recognize yours, let it send a beacon, such as with "BLE Transmitter" in the app of Home Assistant for Android,
and write its number down: `{ match: phone2, bluetooth: 00010203-0405-0607-0809-0a0b0c0d0e0f }`. The panel of the beacon shows it.

### leases: names from your DHCP server

ISC dhcpd's lease file: either `file`, or a `command` that prints it. `seconds`, 300, is the time between readings.

```yaml
inputs:
  - { id: leases, type: leases, command: [ssh, router3, cat, /var/db/dhcpd/dhcpd.leases] }
```

## Listening through another computer

A virtual machine, WSL, or a computer in another network can't hear devices announce themselves. Your router can, over SSH, with a key that is able to do
nothing but this one kind of listening. What restricts it is the first part of its line in `authorized_keys` there, so the whole line has to get in. Setup
makes the key, shows a command that puts the line in place, and checks that the key can do no more. The line alone comes from:

    npm run ear -- root@router3 eth0      # eth0: the router's port on your network

```yaml
inputs:
  - { id: discover, type: discover, ranges: [192.168.1.0/24], ear: { ssh: root@router3, interface: eth0, key: /home/me/.config/localnet3d/ear_ed25519 } }
```

The contents of packets are never stored.

## Several networks

Each network has settings, devices and places of its own, in a folder of its own. The one you are in is recognized by its router. In a network it doesn't
know, localnet3d doesn't start, and when the computer is carried to another one, it stops: the settings hold passwords, which belong to one network only. A
virtual machine can't see the router, so there the last network is used. To choose: `npm start -- --network=home`

## Without questions

`npm run setup -- --answers FILE --network=home` takes a finished settings file instead of asking. `page.password` in it has to come from an earlier setup.

## Environment

| Variable | |
|---|---|
| `LOCALNET3D_HOME` | another folder for settings, instead of `~/.config/localnet3d` |
| `LOCALNET3D_PAGE` | another built page, for development |
