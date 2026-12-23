# airwhisper

Send encrypted messages between phones with sound or QR codes. It needs no internet, no Bluetooth, no app store and no account.

**[Open it](https://said-17x.github.io/airwhisper/)**, once, while you have internet. After that it opens without it.

![airwhisper showing a QR code for another phone to scan](docs/preview.png)

Type a message and a shared password, then press **Play as sound**. Any phone nearby with the page open and **Listen** pressed receives it. For a noisy place or a longer text, show a QR code and let the other phone scan it.

| | Sound | QR code |
|---|---|---|
| Longest message | about 145 letters with a password | about 880 letters |
| Time | 3 to 9 seconds | instant |
| Reaches | everyone within earshot | whoever sees the screen |

## Be clear about what it protects

- **The text is locked** with AES-256-GCM. The key is made from your password with PBKDF2 (600,000 rounds).
- **A weak password can be guessed.** Anyone who records the sound can try passwords for as long as they like. Use four or more random words, and agree on them in person.
- **It does not hide that you are sending.** The sound is audible, and the length of the message can be worked out from it.
- **A recording can be played again later** and will be accepted again. Put the time in the message if that matters.
- **There is no forward secrecy.** If the password leaks, every recorded message can be read.
- It has not been reviewed by a security professional. Do not trust your life to it.

## How far does the sound reach?

In simulation it survives noise twice as loud as the message, strong echo, distortion and cheap microphones. Those tests use calculated sound. Phones and rooms differ, so expect a metre or two and try it before you need it.

## How it works

A rising whistle marks the start. After it come chords of four notes, each one of 16 pitches between 1.5 and 4.5 kHz, so every chord carries two bytes. A third or more of the bytes are spare ones (Reed-Solomon), which repair whatever was heard wrong. The sound code is in [`docs/sound.js`](docs/sound.js), the repair in [`docs/repair.js`](docs/repair.js) and the encryption in [`docs/lock.js`](docs/lock.js).

The page has a content security policy that stops it connecting to any other site.

## Run it yourself

```
npm install
npm start
```

`npm test` checks the logic. `npm run test:browser` plays a real message into the microphone of a second browser, and holds a real QR code in front of its camera.

## Licence

MIT. Uses [jsQR](https://github.com/cozmo/jsQR) (Apache 2.0) and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT).
