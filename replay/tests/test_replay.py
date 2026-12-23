import main
from fastapi.testclient import TestClient


def test_saves_a_replay_and_counts_the_win(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "DATA_DIR", tmp_path)
    client = TestClient(main.app)
    round_ = {
        "frames": ["0" * 784, "1" * 400 + "2" * 384],
        "results": [{"seat": 1, "name": "Valerie", "tiles": 400}, {"seat": 2, "name": "Joseph", "tiles": 384}],
    }

    name = client.post("/rounds", json=round_).json()["replay"]

    assert client.get(f"/replays/{name}").content.startswith(b"GIF")
    assert client.get("/leaderboard").json()[0] == {"name": "Valerie", "wins": 1, "best": 400}
    assert client.get("/replays/turf.db").status_code == 404


def test_bots_stay_off_the_leaderboard(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "DATA_DIR", tmp_path)
    client = TestClient(main.app)
    results = [{"seat": 1, "name": "Valerie", "tiles": 90}, {"seat": 2, "name": "Mochi", "tiles": 9, "bot": True}]

    client.post("/rounds", json={"frames": ["0" * 784], "results": results})

    # Valerie only played a bot, so has no win and is not listed
    assert client.get("/leaderboard").json() == []
