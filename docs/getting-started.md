# Getting started

About 15 minutes: first a made-up network, to learn the controls, then your own. For a Raspberry Pi, or to install it as a service on Debian or Ubuntu,
do part 1 here and then go on with [On a Raspberry Pi](raspberry-pi.md).

## What you need

- A computer on the network you want to see, with Linux, or Windows with WSL, and [Node](https://nodejs.org) 22.18 or newer: `node --version`
- A current Chrome, Edge or Firefox, with hardware acceleration on
- For listening: `tcpdump`. For encryption: `openssl`. Both are optional

macOS isn't supported yet: only the demo and captures work there.

## 1. The demo

    npm install
    npm run build
    npm start -- --demo

Open `http://localhost:8420`. You see a made-up network of 40 devices. Try this:

1. **Fly.** Hold W, then drag the background to look around. The Home key brings everything back into view.
2. **Ask.** Click a host. Its panel shows what it is, why it is taken for that, what it serves and whom it talks to. Click a tunnel to see its conversations.
3. **Search.** Press `/`, type `printer`, then Enter.
4. **Look differently.** The keys 1 to 4 switch between traffic, services, wiring and health.
5. **Go out.** Press Tab to fly through the ring to the internet hosts, and Tab again to come back.
6. **Rearrange.** Drag a host somewhere else. "Default host arrangement" on the left puts everybody back.

`?` shows all keys, shapes and colors. Stop the demo with Ctrl+C in the terminal.

## 2. Your own network

    npm run setup

Only do this on a network you are allowed to look at. Nothing is sent before you say yes, and nothing is saved before the end. Setup asks for:

1. **The network:** its address range and router. The suggestions are usually right.
2. **Listening:** devices announce themselves all the time, and listening to that sends nothing. In WSL or a virtual machine this doesn't work directly, see
   [Listening through another computer](configuration.md#listening-through-another-computer).
3. **Sources:** after your yes, it looks for devices and for sources of data, which takes about 2 minutes. Add each one it finds that you want. It tries every
   source at once, and says what is wrong if one doesn't work.
4. **Devices:** correct what was guessed wrong, and hide names if you like.
5. **The page:** whether other computers may open it. That needs a password.

Then:

    npm start

Open the address it prints. In the first 3 minutes the hosts are arranged anew as more of them are found. After that they stay where they are.

## 3. Is anything missing?

    npm run doctor

It lists what works, what doesn't, and what would complete the picture. The usual reasons:

| What you see | Why | What helps |
|---|---|---|
| Devices, but no tunnels | nobody reports traffic | ntopng on the router, NetFlow from the router, or a mirror port |
| Only tunnels to the internet | the source sits on the router, and devices talk to each other through the switch | a mirror port on the switch |
| Everything is gray-blue | nobody checks the hosts | Nagios |
| Smart home devices without names or rooms | they only say what model they are | Home Assistant |
| The Wiring lens is empty | no switch is connected | turn on SNMP on the switch |
| Many "unknown" pyramids | they announce little about themselves | say what they are in setup, or [in the settings](configuration.md#hosts) |

## 4. Make it yours

Run `npm run setup` again at any time: it shows a list of what can be changed, such as the page, a source or a device. Or edit `~/.config/localnet3d/networks/NAME/settings.yaml`, and start localnet3d again. Three
lines that are worth it:

```yaml
hosts:
  - { match: 192.168.1.10, name: server1, kind: server }    # a name and a kind of your own
  - { match: phone2, private: true }                        # shown without its name
  - { match: server1, link: 1000000000 }                    # warn when its link is slower than 1 Gbit/s
```

## Next

- [Using it](using.md): everything the page can do, such as playing captures
- [Configuration](configuration.md): every setting and source
- [On a Raspberry Pi](raspberry-pi.md): let it run all the time
