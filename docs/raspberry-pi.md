# On a Raspberry Pi, step by step

For Raspberry Pi OS (64-bit), Debian 12 and 13, and Ubuntu 24.04. The package brings everything it needs. It uses about 120 MB of memory for a home network.

It has been tried on PCs with Debian and Ubuntu. On a real Pi it is new: please report how it goes.

 Replace `USER` with your login on the Pi, `PI` with its address, and `VERSION` with the number in the file name.

## 1. Get the package

Take `localnet3d_VERSION_arm64.deb` from a release, or build it, on a PC with this folder:

    npm ci
    npm run package -- arm64    # about a minute

The result is in `dist/`, about 31 MB. More about it in [Building a release](releasing.md). For a PC with Debian or Ubuntu, take `amd64` instead of `arm64`, and
begin with step 4.

## 2. Prepare the Pi (skip this if it runs a 64-bit system already)

1. Start Raspberry Pi Imager on your PC, with the SD card in it. **This erases the card.**
2. Choose your model, then **Raspberry Pi OS (64-bit)**. With desktop if a screen or TV will be connected to the Pi, otherwise Lite.
3. In its settings, set a host name, a user and password, your time zone, and turn on SSH. Wi-Fi only if there is no cable.
4. Write the card, put it in the Pi, connect the network cable, then the power. The first start takes a few minutes.

## 3. Check it

    ssh USER@PI                 # the address, or NAME.local
    uname -m                    # must say aarch64
    cat /etc/os-release         # Debian 12 (bookworm) or 13 (trixie)
    timedatectl                 # "System clock synchronized: yes"
    sudo apt update && sudo apt full-upgrade
    sudo reboot

If `uname -m` says `armv7l`, the system is 32-bit and the package can't be installed. Go back to step 2.

## 4. Copy and install

On the PC:

    scp dist/localnet3d_VERSION_arm64.deb USER@PI:

On the Pi:

    sudo apt install ./localnet3d_VERSION_arm64.deb

The `./` matters. A note that the download was "performed unsandboxed as root" is harmless. At the end it says that nothing runs yet.

## 5. Set it up

    sudo localnet3d setup

It asks, in this order:

| Question | Usual answer |
|---|---|
| Name of the network | `home` |
| Address range, and the router | as suggested |
| Other local networks | empty, or `Name=range` |
| How may I listen? | On this computer's network port `eth0` |
| May I look for devices and sources? | yes, on your own network. Takes about 2 minutes |
| Sources | choose each one it found, then "Done, continue". Each is tried at once |
| Is anything wrong or missing? | correct a device, or "Done, continue" |
| Devices to show without their name | empty, or names |
| List of address owners | yes |
| Open it from other computers too? | **yes**, or only the Pi itself can show the page |
| Password, and encrypt it? | at least 8 characters, and yes |

Nothing is saved before the end. It then starts, also after every restart of the Pi, and shows the address of the page.

## 6. Open the page

On another computer, open `https://PI:8420`. The browser warns once, because the certificate was made on the Pi. Continue, and enter the password.

    sudo localnet3d doctor      # what works, and what is missing from the picture
    sudo localnet3d log         # what it says while it runs. Ctrl+C ends it
    systemctl status localnet3d

## Later

- **Change something:** `sudo localnet3d setup` again shows a list of what can be changed. Or edit `/var/lib/localnet3d/networks/home/settings.yaml` with sudo, then
  `sudo localnet3d start`, which restarts it.
- **Update:** get or build a package with a higher number, then step 4. Settings and what it has learned stay. To install the same version
  again: `sudo apt install --reinstall ./localnet3d_VERSION_arm64.deb`
- **Back up:** `sudo tar -czf localnet3d-backup.tgz -C /var/lib localnet3d`. It holds passwords.
- **Remove:** `sudo apt remove localnet3d`. Settings stay in `/var/lib/localnet3d`.

## How it is installed

It runs as a user of its own, `localnet3d`, that can't log in. Only its own copy of `tcpdump` may listen to the network. Settings, passwords and what it has
learned are in `/var/lib/localnet3d`, and stay there when the package is removed. `sudo localnet3d` lists all commands.

## When something doesn't work

| What you see | What to do |
|---|---|
| The page doesn't open | `systemctl status localnet3d`, then the log. Is it `https://`, with port 8420? |
| "Open it as localhost, or run setup to choose a password" | Run setup again, and say yes to "Open it from other computers too?" |
| It can't listen any more | `sudo dpkg-reconfigure localnet3d` |
| A source fails | Run setup, remove it and add it again. It says why it fails |

## A mirror port, if you want one

On an ordinary port, the Pi sees only its own traffic and what is sent to everybody. If another source, such as ntopng on the router, already reports the
traffic with the internet, you only miss what devices say to each other directly through a switch.

A managed switch can copy that to the Pi's port. Be careful: some switches drop **real** traffic when the copies are more than that port can carry. Mirror one or two
ports, not all. The Pi then needs Wi-Fi for its page, because many switches don't let a mirror port talk. In setup, add "Own network port" with `eth0`.
