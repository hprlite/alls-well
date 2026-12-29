# How's Everyone

The page for a small group chat and a one-tap "Doing OK" check-in for family and friends.
(The repo is still called `alls-well`, its first name.)

This repo holds only the page's code. No names, numbers or messages live here: they come from the
engine behind the page, and the project's notes are kept elsewhere (card #45 on Dave's Life board).

| File | What it is |
|---|---|
| `index.html`, `app.js` | The app: sign-in, the "Doing OK" button, the group's posts, Need help, My settings (what happens after a missed check-in, Private Check-Ins, and a personal link so a phone can check its person in by itself), a row of group names for someone in more than one, a People box only a group's organizer sees, and a Groups box only the app's owner sees |
| `preview/` | Samples of the screens with made-up names (`step2.html`: the missed check-in steps). Talk to nothing, send nothing |
| `test/` | Test page 1: what a phone lets the page do (home-screen app, notifications) |
| `sw.js`, `manifest.webmanifest`, `icon.svg`, `icon-*.png` (iPhones need a PNG) | What makes it a home-screen app. `sw.js` also shows the phone's notifications: the engine sends an empty signal, and this file asks the engine what is going on and picks the line ("<Name> is urgently asking for help", "<Name> hasn't checked in", or your own reminder). `node test/sw.test.js` checks which line shows |

A push to `main` is live at https://hprlite.github.io/alls-well/ in about a minute.
