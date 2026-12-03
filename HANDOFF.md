# Tabula Rasa 3D — Project Handoff

Minimalist cel-shaded 3D AI companion web app (**Three.js + Vite**, ES Modules, **pt-BR**) inspired by `@moopy33_` (*Project Carousel* / *until it stops* / Yumi).

## Run & Verify
```bash
npm install
npm run dev      # http://localhost:5173/
npm test         # 25/25 unit tests across 5 suites (Node built-in test runner)
npm run build    # Production bundle (Vite 8)
```

## Visual & Behavioral Identity (Do Not Break)
- **Aesthetic**: Round white platform surrounded by white void, crisp minimalist cel-shading, ink outlines.
- **Character**: Sleek shoulder-length black hair, pure solid emerald-green eyes (no outline, no white shine dot), no mouth when silent, subtle `flustered` (no `> <` squeeze, short decay), slumped sad posture, no thought bubbles / `'cloud'` marker.
- **Language & Voice**: Natural spoken Brazilian Portuguese (`tá`, `tô`, `tem`, `cinzas`), feminine, lowercase, no emojis, concise (1–2 short sentences), never robotic/assistant-like.
- **Closed World**: Gray blocks/cubes, 1 floating orb, 1 mailbox, 1 wooden bench, 1 drawing easel, 1 carousel music box, edge rocks, plus balls & floor Tic-Tac-Toe when spawned. Player is only a voice/camera (no physical hand/body in the scene).

## Current Files in This Repo
- `src/main.js` — Scene loop, pointer drag/drop, chat flow, slash commands, Tic-Tac-Toe controller, and autonomous projects.
- `src/world.js` — Three.js cel-shaded platform, blocks, props, balls, Tic-Tac-Toe floor grid, and placement ghost.
- `src/character.js` — Rigged minimalist character, facial expressions, gaze/blink, sitting/drawing/holding animations.
- `src/mindEngine.js` — Drives (`curiosity`, `social`, `energy`, `boredom`, `valence`), emotional inertia, `computeWorldSnapshot`, and local reflections.
- `src/aiBrain.js` — Provider orchestration (`ollama`, `gemini`, `openai`, `offline`), memory persistence, prompts, and offline brain.
- `src/surfacePhysics.js`, `src/tictactoe.js`, `src/voice.js`, `src/style.css`.
- `tests/mindAndBrain.test.mjs` — 25 unit tests covering MindEngine, AIBrain, TicTacToe, surface physics, and autonomy.

## Suggested Roadmap / Next Improvements
1. **Closed-loop action outcome tracking** (`lastActionOutcome` on `MindEngine` + live perception prompt).
2. **Specific target & color resolution** (e.g., choosing `"bola azul"` vs `"bola vermelha"`, `point_at` with 3D dotted arrow cue, `admire_object`, `run_around`).
3. **Multi-step action queue** (`plan` up to 3 sequential steps with cancellable sequence scheduler).
4. **Unified structured contract** across Ollama, Gemini, and OpenAI (shared canonical enums, 20s timeout + HTTP 402 handling).
5. **Modularization**: extract `offlineBrain.js`, `tictactoeController.js`, `modalsController.js`, `slashCommands.js`, `actionParser.js`.
6. **Fine expressive control** (`gazeTarget` / `pace`) and **structured episodic memory** (favorite object, promises, player patterns).
