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
| H | events of the last 7 days |
| O | play a capture |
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
| 10 | hold: the lever flies backward |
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

## The internet

Everything on the internet is behind the ring. **Tab** flies through it, and back, or fly there yourself. Hosts stand together by who owns them, the
largest groups nearest, and owners with one or two hosts share a group. Hosts that somebody monitors have their own place. A click on a host or its
tunnel shows which hosts here talk to it. **/** also finds hosts by their owner. An internet host goes 10 minutes after its last traffic.

The ring has the color of your internet connection, if your monitoring checks that: it takes an internet host called `internet`, `wan`, `isp` or
`uplink`, or the one with `gate: true` in the settings.

Owners come from a list that is fetched once a month, about 7 MB, from [DB-IP](https://db-ip.com). No address is ever looked up online. `owners: false`
in the settings stops it.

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
