# Spritez

A small, friendly 3D game maker with Claude built in.

## Getting started

Made for Windows. You need [Node.js](https://nodejs.org), plus [Git](https://git-scm.com) for checkpoints and [Claude Code](https://claude.com/claude-code) for the Claude buttons.

Download this folder, open a terminal in it, and run:

```
npm install
npm start
```

Your games are saved in `Documents\Spritez Games`, one folder each.

Every game has its own window. Click the spritez logo and pick another game, or start Spritez again, to have several open. Going to the list of games
closes nothing: Claude and your terminals keep working until you close the window.

**Export** makes one HTML file that plays in any browser. **Publish** puts that file on the game's GitHub repo as a release, and gives you
a link to share. The repo has to be public, and you have to be able to push to it. [Spritezer](https://github.com/aebrowne42/spritezer), the app for players, only lists the games of aebrowne42.

| Key | Does |
| --- | --- |
| F5 / F6 | Play or stop / pause |
| W E R Q | Move, rotate, resize, select only |
| F | Focus on the selected object |
| Right-drag + WASD | Fly around the scene |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Ctrl+D, Delete | Duplicate, delete |
| Ctrl+S | Save code (scenes save themselves) |
