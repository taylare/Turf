"""Draws the replay of a finished round and keeps the leaderboard. Only the Node app talks to it."""
import os
import re
import sqlite3
import uuid
from contextlib import closing
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from PIL import Image
from pydantic import BaseModel, Field

SIZE = 28
# Screen pixels for each board tile in the replay
SCALE = 10
KEEP_REPLAYS = 50
# Board colours by seat number, matching the browser. Seat 0 is unclaimed ground
COLOURS = ["#2a1d44", "#ff6b6b", "#4dd4ac", "#ffd166", "#6ea8fe", "#f78fd2", "#ff9f45", "#b69cff", "#a8e05f"]
DATA_DIR = Path(os.environ.get("DATA_DIR", Path(__file__).parent.parent / "data"))

app = FastAPI()


class Result(BaseModel):
    seat: int = Field(ge=1, le=8)
    name: str = Field(min_length=1, max_length=14)
    tiles: int = Field(ge=0, le=SIZE * SIZE)
    bot: bool = False


class Round(BaseModel):
    frames: list[str] = Field(min_length=1, max_length=200)
    results: list[Result] = Field(min_length=1, max_length=8)


def database():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATA_DIR / "turf.db")
    connection.execute("CREATE TABLE IF NOT EXISTS players (name TEXT PRIMARY KEY, wins INTEGER, best INTEGER)")
    return connection


def draw(frame):
    """Turn one board, a string of seat numbers, into a picture."""
    if len(frame) != SIZE * SIZE or not set(frame) <= set("012345678"):
        raise HTTPException(422, "That board does not look right.")
    image = Image.new("P", (SIZE, SIZE))
    image.putpalette([int(colour[i : i + 2], 16) for colour in COLOURS for i in (1, 3, 5)])
    image.putdata([int(owner) for owner in frame])
    return image.resize((SIZE * SCALE, SIZE * SCALE), Image.NEAREST)


@app.post("/rounds")
def save_round(round_: Round):
    pictures = [draw(frame) for frame in round_.frames]
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    name = f"{uuid.uuid4().hex}.gif"
    # The last picture is held longer so the final result can be seen
    durations = [90] * (len(pictures) - 1) + [2500]
    pictures[0].save(DATA_DIR / name, save_all=True, append_images=pictures[1:], duration=durations, loop=0)

    # Only the newest replays are kept, so the disk never fills up
    for old in sorted(DATA_DIR.glob("*.gif"), key=lambda path: path.stat().st_mtime, reverse=True)[KEEP_REPLAYS:]:
        old.unlink(missing_ok=True)

    top = max(result.tiles for result in round_.results)
    with closing(database()) as connection, connection:
        people = [result for result in round_.results if not result.bot]
        for result in people:
            # A win needs another person to beat, and no bot finishing ahead
            won = int(len(people) > 1 and result.tiles == top)
            connection.execute(
                "INSERT INTO players VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET "
                "wins = wins + excluded.wins, best = MAX(best, excluded.best)",
                (result.name, won, result.tiles),
            )
    return {"replay": name}


@app.get("/replays/{name}")
def replay(name: str):
    # Only names this service made are accepted, so no other file can be asked for
    if not re.fullmatch(r"[0-9a-f]{32}\.gif", name) or not (DATA_DIR / name).is_file():
        raise HTTPException(404, "That replay is gone.")
    return FileResponse(DATA_DIR / name, media_type="image/gif")


@app.get("/leaderboard")
def leaderboard():
    with closing(database()) as connection:
        rows = connection.execute("SELECT name, wins, best FROM players WHERE wins > 0 ORDER BY wins DESC, best DESC LIMIT 10")
        return [{"name": name, "wins": wins, "best": best} for name, wins, best in rows]
