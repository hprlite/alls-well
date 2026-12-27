# How's Everyone

The page for a small group chat and a one-tap "Doing OK" check-in for family and friends.
(The repo is still called `alls-well`, its first name.)

This repo holds only the page's code. No names, numbers or messages live here: they come from the
engine behind the page, and the project's notes are kept elsewhere (card #45 on Dave's Life board).

| File | What it is |
|---|---|
| `index.html`, `app.js` | The app: sign-in, the "Doing OK" button, the group's posts, Need help, My settings (what happens after a missed check-in), and a People box only the person who runs the group sees |
| `preview/` | Samples of the screens with made-up names (`step2.html`: the missed check-in steps). Talk to nothing, send nothing |
| `test/` | Test page 1: what a phone lets the page do (home-screen app, notifications) |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | What makes it a home-screen app. `sw.js` also shows the phone's notifications: the engine sends an empty signal, and this file asks the engine what is going on and picks the line ("<Name> needs help", or the Doing OK reminder). `node test/sw.test.js` checks which line shows |

A push to `main` is live at https://hprlite.github.io/alls-well/ in about a minute.
