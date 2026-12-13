# Grand Thief Asif

A 3D neon city action game set on the streets of Banani, Dhaka. It runs in the browser on a computer or a phone.

**Play:** https://niaz-asif.github.io/grand-thief-asif/

Open the link, type your name and press start. Everyone who opens the same link lands in the same city, so you can fight your friends. No account, sign-in or download is needed.

## Controls

- **Computer:** WASD to move, mouse to look, click to attack, E to jack a ride or get out, 1 to 5 for weapons, H for the horn, M to mute, Esc for the menu.
- **Phone:** left thumb to move, drag the right side to look, small buttons to attack, switch weapons and get in or out of a ride.

## How multiplayer works

There is no game server. Players find each other through free public MQTT brokers and then talk directly over WebRTC. When two players can't link directly (this happens on some mobile networks), the game passes their moves through the brokers instead, a little less smoothly. Only player names, positions and game state are sent, and the brokers are public, so don't use a real name you'd rather keep private.

## Files

- `index.html`: the game
- `p2p.js`: the link-only multiplayer layer
- `three-bundle.js`: three.js 0.172 (MIT licence), bundled
- `thumb.png`: the link preview picture

Made with Claude.
