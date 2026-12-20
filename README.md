# NaughtyGameDeck

NaughtyGameDeck (NGD) is a free desktop launcher for games you already own. It opens local Twine / HTML files and desktop games, adds hands-free controls, and can sync optional hardware through Intiface Central or Manual Dial.

## Local games only

NGD never bundles, mirrors, or scrapes game files. Players link their own local copy of each game. Official page links are stored only as URLs the player or creator provides.

## Hardware

NGD can talk to Lovense, Kiiroo, The Handy, and 750+ other devices through Intiface Central over `ws://127.0.0.1:12345`. Device support is listed at [https://iostindex.com](https://iostindex.com). Manual Dial remains available when Intiface is not in use.

Safety limits stay on the device: intensity, BPM, and stroke range are capped before any output is sent.

## Request a game profile

Use the plain-text GitHub issue template [Request an Approved Game Profile](.github/ISSUE_TEMPLATE/request-game-profile.yml). The form asks only for:

- Game Title
- Creator Name
- Official Creator Page or TFindex Link
- Game Engine
- Optional Notes

Do not upload game files, archives, or artwork. **Request a Game** in the library opens [the same template on GitHub](https://github.com/NaughtyDice/NaughtyGameDeck/issues/new?template=request-game-profile.yml). Approved profiles sync from `https://raw.githubusercontent.com/NaughtyDice/NaughtyGameDeck/main/approved-profiles/manifest.json`.

## Windows build

Run `npm run dist:win` to create the NSIS installer and portable `.exe` in `release/`. Local maintainer launches use `Start-NGD-Dev.bat`.

## Attribution

Third-party notices, including the Buttplug.io BSD 3-Clause license, are in [LICENSE-THIRD-PARTY.md](LICENSE-THIRD-PARTY.md).
