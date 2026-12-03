# Tabula Rasa 3D — Project Handoff

Minimalist cel-shaded 3D AI companion web app (**Three.js + Vite**, ES Modules, **pt-BR**) inspired by `@moopy33_` (*Project Carousel* / *until it stops* / Yumi).

## Run & Verify
```bash
npm install
npm run dev      # http://localhost:5173/
npm test         # 53/53 unit tests across 13 suites (Node built-in test runner)
npm run build    # Production bundle (Vite 8)
```

## Visual & Behavioral Identity (Do Not Break)
- **Aesthetic**: Round white platform surrounded by white void, crisp minimalist cel-shading, ink outlines.
- **Character**: Sleek shoulder-length black hair, pure solid emerald-green eyes (no outline, no white shine dot), no mouth when silent, subtle `flustered` (`chevronWeight: 0`, 7s decay), slumped sad posture, no thought bubbles / `'cloud'` marker.
- **Language & Voice**: Natural spoken Brazilian Portuguese (`tá`, `tô`, `tem`, `cinzas`), feminine, lowercase, no emojis, concise (1–2 short sentences), never robotic/assistant-like.
- **Closed World**: 5 initial gray blocks/cubes (`block_0..block_4`), 1 floating orb, 1 mailbox, 1 wooden bench, 1 drawing easel, 1 carousel music box, 5 edge rocks, plus balls & floor Tic-Tac-Toe when spawned. Player is only a voice/camera (no physical hand/body in the scene).

## Architecture Overview
- `src/main.js` — Scene loop, pointer drag/drop + 3D placement ghost preview, chat flow, action execution, `actionQueue`, and `sequenceScheduler`.
- `src/world.js` — Three.js cel-shaded platform, 5 blocks, props, balls, Tic-Tac-Toe floor grid, placement ghost.
- `src/character.js` — Rigged minimalist character, facial expressions, gaze/blink, crouch, purposeful jog, 3D `pointAt` with dotted arrow cue.
- `src/mindEngine.js` — Drives (`curiosity`, `social`, `energy`, `boredom`, `valence`), emotional inertia, `computeWorldSnapshot`, closed-loop `recordActionOutcome`, and local reflections.
- `src/aiBrain.js` — Provider orchestration (`ollama`, `gemini`, `openai`, `offline`), memory persistence, live perception block, unified contract guards.
- `src/providers/`:
  - `ollamaSchemas.js` — Single source of truth for canonical enums (`EMOTION_ENUM`, `MARKER_ENUM`, `MOVE_TO_ENUM`, `CANONICAL_ACTIONS`, `AUTONOMOUS_GOALS`) and JSON schemas (`OLLAMA_CHAT_SCHEMA`, `OLLAMA_AUTO_SCHEMA`, `OLLAMA_ACTION_TOOLS`).
  - `providerContract.js` — Unified prompt enum formatting, `normalizeAutonomousResult`, and `applyUnifiedChatGuards` shared by Ollama, Gemini, and OpenAI.
  - `ollamaProvider.js`, `geminiHelpers.js`, `offlineBrain.js`.
- `src/ai/`: `actionParser.js`, `textUtils.js`.
- `src/actions/`: `actionQueue.js` (2–3 step compound action plans), `slashCommands.js`, `tictactoeController.js`.
- `src/scene/`: `vision.js` (512px JPEG readback with pre-render), `surfaceApproach.js`, `sequenceScheduler.js`, `targetResolver.js` (color/ID ball & prop resolution).
- `src/prompts/promptBlocks.js` — Shared closed-world, personality, and action rules.
- `src/ui/modalsController.js` — Memory, scene, Ollama model chips, and settings UI.

## Completed Upgrades
1. Closed-loop action outcome tracking (`lastActionOutcome` in snapshot, prompts, and offline replies).
2. Specific target & color resolution (`resolveBallTarget`, `resolveSceneTarget`, `ball:azul`, `bench|azul`, `moveTo: 'ball' | 'edge'`).
3. Multi-step action plans (`plan` up to 3 steps + cancellable `createActionQueue`).
4. Unified structured contract across Ollama, Gemini, and OpenAI (shared enums + safety guards + 20s Gemini timeout & HTTP 402 handling).
5. Full unit test coverage (53/53 passing across 13 suites).

## Suggested Next Steps
- **Fine expressive control**: optional `gazeTarget` and `pace` (`slow` / `normal` / `brisk`) in the AI contract.
- **Structured episodic memory**: favorite object tracking, player promises/commitments, and player pattern summary injected compactly into prompts.
