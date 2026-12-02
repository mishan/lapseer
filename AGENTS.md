# Working on this repo

- **Work on a branch** and open a PR; never commit to `main`. No tool prefixes
  on branch names, no `Co-authored-by` trailers or "generated with" footers.
- **Every bug fix gets a test, and check it fails without the fix.**
- **Before you push:** `npm run typecheck && npm run lint && npm run format:check && npm test && npm run build`, checking each exit code.
- **Keep Assetto Corsa's file formats at the edges.** Reading a car or a track
  and writing a setup are the game's; the lap model and the search work on
  `Car` and `LapTrack`, so another game can be read into them later.
- Comments say why, not what.
