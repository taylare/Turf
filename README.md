# Turf

A quick multiplayer game of claiming territory, played in the browser on phones or laptops.

Paint the ground you run over. Fence an area in and everything inside it becomes yours,
even ground a rival had claimed. Whoever holds the most after 90 seconds wins.
Up to eight players join with a four letter code or an invite link.
Short on players? The host can add Easy, Medium or Hard bots. Wins against bots stay off the leaderboard's win count.

- `web/`: Node (Express and WebSockets) runs the live games and serves the page.
- `replay/`: Python (FastAPI and Pillow) draws an animated replay of each round and keeps the leaderboard.

The leaderboard goes by name only, as there are no accounts.

## Run it locally

In one terminal:

```bash
cd replay && python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt && uvicorn main:app --port 8300
```

And in another:

```bash
cd web && npm install && npm start
```

Open http://127.0.0.1:3300

## Controls

Arrow keys or WASD on a keyboard. On a phone, swipe the board or use the arrow buttons.

## Tests

```bash
cd replay && pytest
cd web && npm test
```
