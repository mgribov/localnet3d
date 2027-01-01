# Using localnet3d

## Flying

You fly like a small spaceship. W A S D and Q E are its thrusters: speed builds up while you hold one, and you glide on when you let go, also while you
turn. The opposite key slows you down, X brakes and Shift boosts. Dragging the background looks around, the wheel moves closer. Click a host to see what it is, double-click to fly to
it. A click on a tunnel shows its speed over the last 10 minutes and every conversation in it. **N** flies to the next problem, **/** searches, **Home** shows everything, **?** explains the colors.

Hosts of one kind stand together in a circle that says how many there are. Drag a host to put it elsewhere, with Shift up or down. Esc while
dragging puts it back. It then stays there, in every browser and after a restart. "Default host arrangement" on the left puts everybody back into
the groups. In a recording, moving hosts only lasts until it is closed.

### Keys

| Key | |
|---|---|
| W A S D, or arrows | thrust forward, left, back, right |
| Q, E | thrust down, up |
| Shift | boost |
| X | brake |
| Drag the background | look around |
| Drag a host | move it, with Shift up or down |
| Wheel | move closer or away |
| Click, double-click | what is this?, fly there |
| N, Shift+N | the next problem, the one before |
| / | search |
| Home | see everything |
| Tab | through the gate, and back |
| Backspace | back to the last place |
| 1 to 4 | lens |
| F | only what the selected host talks to |
| C | show everything again |
| P | pin the panel |
| M | show the others: look here |
| H | events of the last 7 days |
| O | play a capture |
| B | Bluetooth nearby, and back |
| J | joystick: what its buttons do, and which way round it is |
| Esc | close |
| ? | help, with all shapes and colors |

### With a joystick

Plug it into the computer the browser runs on, open the page, and press any button on it: browsers only show a joystick to a page after that. It needs
`https`, or `localhost`. A cross in the middle of the view shows what it points at. The numbers are those on a Logitech Attack 3. Others work too, but their
buttons may be numbered differently.

| | |
|---|---|
| Stick | turn left and right. Pull back to look up, as in an airplane |
| Lever | fly forward. After a flight to somewhere, and at the start, it counts once it is moved |
| 1, the trigger | what is in the cross? Twice: fly there. Hold it on a host: carry the host |
| 2 | close what is in the cross, also a pinned panel. With nothing there, the panel that was opened last |
| 3 | fly to what is in the cross, or open |
| 4, 5 | the problem before, the next one |
| 6, 7 | see everything, through the gate and back |
| 8 | next lens |
| 9 | hold: the stick slides sideways, up and down |
| 10 | "look here!", for the others |
| 11 | shows the joystick board. In a recording: pause |

**J** opens a board that shows live what the joystick reports. If up and down, or the lever, are the wrong way round for you, change it there. The browser
remembers it.

## Tunnels, lenses and filters

There is one tunnel for each pair of hosts, wider the faster it is, with pulses in the direction of the traffic. All that a host does on the
internet is one tunnel to the gate, the large ring. Up close, signs say what travels in it.

| Key | Lens | Shows |
|---|---|---|
| 1 | Traffic | who talks to whom, how fast, and in what way |
| 2 | Services | what each host serves, and who uses it. Tunnels end at the service they use |
| 3 | Wiring | the switch, its cables with speed and errors, and who shares a port |
| 4 | Health | only what has a problem |

The board on the left filters by kind, group and speed. **/** also takes a port or a protocol, such as `443` or `dns`, and **F** shows only what
the selected host talks to. **C** brings everything back. Hosts in trouble are never filtered out. **P** pins a panel, so that it stays while you
open another, and it can be dragged by its head.

## Exploring together

With `together: true` in the settings, or "People at the same time" in setup, everybody who has the page open sees the others, as glowing balls with a name and
a beam where they look. It is off by default. Up to 16 people can be there at once.

- **Who is here** stands at the top left, once somebody else is. Click it for the list, and for giving yourself a name.
- **Fly to** somebody with a click on their ball or name. **follow** next to the name flies along behind them, until you steer yourself.
- **M**, or button 10 of a joystick, puts up a mark that says "look here", for ten seconds, at what you point at.
- A thin ring in somebody's color is around what they have open. A host that somebody carries moves for everybody.
- Whoever has done nothing for 5 minutes, or has the page in a hidden tab, is dimmed and "away".

**A capture together.** The file never leaves a browser, so everybody opens the same file on their own computer. The pages notice that it is the same one.
Then all see the same moment: whoever pauses, jumps or changes the speed does it for everybody. "same moment for everybody" in the list turns that off for you. Those
who look at something else only see that you are in a recording.

What the others are told: your name, where you are and look, what you have open or carry, and in the same recording its moment. It goes through your server only to people who are
logged in, and nothing of it is kept. Names are free to choose, so somebody could call themselves like another.

### Addresses of visitors

Pages never connect to each other, only to your server, and it doesn't tell anybody an address of the others. But a visitor is on the network, too: a source that sees
the internet's side of your router reports their traffic like any other. So localnet3d leaves out the traffic of whoever has the page open, and for an hour longer. That also
means that **you** don't see it on the map.

- Behind a proxy on the same computer, the proxy has to say who it is, in `X-Real-IP`. For nginx: `proxy_set_header X-Real-IP $remote_addr;`
- A visitor inside your own network is one of its devices, and stays on the map. Only their connection to the page is left out.
- Between opening the login and being logged in, somebody is a stranger like any other, and can be seen.
- A capture holds what it holds. One that was made at your router while visitors were there has their addresses in it.
- Your server always knows them, and so does the log of a proxy. Who doesn't want that can use a VPN or Tor. And visitors know the address of your server.

### Addresses that never answer

Devices ask for more than what is there: a VPN app tries the other addresses of a computer far away, and a phone looks for a server it knew elsewhere. Such addresses outside of your networks stand as outlines in a
circle of their own, "Never answered", with a tunnel from whoever asks. Their panel says who that was, and the panel of that device lists them. Once one answers, it moves to the other hosts. They go
after 7 days.

## The internet

Everything on the internet is behind the ring. **Tab** flies through it, and back, or fly there yourself. Hosts stand together by who owns them, the
largest groups nearest, and owners with one or two hosts share a group. Hosts that somebody monitors have their own place. A click on a host or its
tunnel shows which hosts here talk to it. **/** also finds hosts by their owner. An internet host goes 10 minutes after its last traffic.

The ring has the color of your internet connection, if your monitoring checks that: it takes an internet host called `internet`, `wan`, `isp` or
`uplink`, or the one with `gate: true` in the settings.

Owners come from a list that is fetched once a month, about 7 MB, from [DB-IP](https://db-ip.com). No address is ever looked up online. `owners: false`
in the settings stops it.

## Bluetooth nearby

With a source for it, **B** or "Bluetooth nearby" on the left opens a view of its own. In the middle of each circle is a place that listens, and around it is what it hears: closer means a stronger
signal, which is no distance in meters, because walls and pockets weaken it. What is silent for 3 minutes goes. **B** leads back.

If a device is certainly one of your network, by its address, its name or a beacon, the panels on both sides say so.

Most of what is heard belongs to neighbors and people who walk by. So nothing of it is stored, addresses are never shown, nobody is followed through changing addresses, and visitors from the internet don't
get this view, unless the settings say `bluetooth: true`.

## What it notices by itself

- **Spikes.** Traffic between two hosts, or of one host with the internet, that averages at least 10 Mbit/s over a minute and 5 times its usual peak. Usual
  is what it stayed under 95% of the time in the last 7 days, or reached on 3 different days, so a nightly backup is only unusual twice or three times.
  What it has known for less than a day needs 50 Mbit/s. A spike is over after 5 minutes under half of that.
- **New devices.** A hardware address never seen before. In the first 24 hours everything counts as known. A new device keeps its yellow-green ring until
  you open its panel and choose "I know this one", which only changes localnet3d's own list.
- **Taken addresses.** An address that one device had for 3 days, and that another one suddenly answers.

**H** opens the events of the last 7 days: problems and recoveries, spikes, devices that are new or have been silent for a day, links that change, and
sources that failed. What came after your last visit is marked. A click leads to the host. In a recording, the same rules mark the timeline, and **N**
goes from one mark to the next.

## Playing a capture

Drop a file from tcpdump or Wireshark on the page, or press **O**. pcap and pcapng both work, also gzipped, up to 1 GB or 5 million packets. The file
is read inside the browser and never leaves the computer. While it plays, the floor, the frame and the clock at the top are amber.

| Key | |
|---|---|
| Space | pause, and go on. Paused, everything can still be selected, searched and filtered |
| ← → | a second back or forward, with Shift by one packet |
| , . | slower, faster: 0.01 to 100 times |
| L | back to live |

Slower than real time, and while paused, every pulse in a tunnel is one real packet. A tunnel's panel lists the packets around the moment, and copies a
filter that shows them in Wireshark. Contents of packets are never shown. A capture says nothing about health, so hosts are gray-blue.

To make one on a router, without your own login in it (`-s 256` keeps enough to recognize names, and little of the contents):

    ssh root@router 'timeout 60 tcpdump -i eth0 -U -s 256 -w - "not port 22"' > router.pcap

Larger files can be split: `editcap -c 1000000 big.pcapng part.pcapng`
