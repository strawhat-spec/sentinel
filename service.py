from collections import deque
from datetime import datetime
import json
from itertools import groupby

PORT = 8102
ROUTES = {"/api/events": "events", "/api/reviews": "review"}
# helpers
class Invalid(ValueError):
    """A message safe to display in the local UI."""


def field(p, key, limit):
    value = p.get(key)
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise Invalid(f"Enter {key} (1–{limit} characters).")
    return value.strip()


def rows(db, sql, args=()):
    return [dict(row) for row in db.execute(sql, args)]


RULES = {"login_failure": (3, 75), "api_request": (10, 55)}


def timestamp(value):
    if type(value) is int and 0 <= value <= 4102444800:
        return value
    dt = datetime.fromisoformat(str(value))
    if dt.tzinfo is None or not 0 <= dt.timestamp() <= 4102444800:
        raise Invalid("Use Unix seconds or an ISO timestamp with timezone.")
    return int(dt.timestamp())


def detect(db):
    records = db.execute("SELECT * FROM events WHERE kind!='login_success' ORDER BY actor,kind,ts,id")
    for (actor, kind), group in groupby(records, lambda r: (r["actor"], r["kind"])):
        threshold, score = RULES[kind]
        window = deque()
        last = -61
        for event in group:
            now = event["ts"]
            while window and now-window[0]["ts"] > 60:
                window.popleft()
            window.append(event)
            if len(window) >= threshold and now-last > 60:
                existing = db.execute("""SELECT 1 FROM alerts WHERE actor=? AND kind=?
                      AND ts BETWEEN ? AND ?""", (actor, kind, now-60, now+60)).fetchone()
                if existing:
                    last = now
                    continue
                evidence = json.dumps([r["id"] for r in window][-threshold:])
                db.execute("""INSERT OR IGNORE INTO alerts(actor,kind,ts,score,evidence)
                  VALUES (?,?,?,?,?)""", (actor, kind, now, score, evidence))
                last = now


def execute(db, action, p):
    if action == "events":
        batch = p.get("events")
        if not isinstance(batch, list) or not 1 <= len(batch) <= 2000:
            raise Invalid("Supply 1 to 2,000 events.")
        count = 0
        for item in batch:
            if not isinstance(item, dict):
                raise Invalid("Each event must be an object.")
            kind = field(item, "kind", 40)
            if kind not in (*RULES, "login_success"):
                raise Invalid("Unknown event kind.")
            values = (field(item, "id", 80), field(item, "actor", 80), kind, timestamp(item["time"]))
            count += db.execute("INSERT OR IGNORE INTO events VALUES (?,?,?,?)", values).rowcount
        detect(db)
        return {"inserted": count, "duplicates": len(batch)-count}
    if action == "review":
        decision = field(p, "decision", 25)
        if decision not in ("Acknowledged", "False positive", "Open"):
            raise Invalid("Choose a review decision.")
        key = int(p["id"])
        if not db.execute("UPDATE alerts SET status=? WHERE id=?", (decision, key)).rowcount:
            raise Invalid("Unknown alert.")
        db.execute("INSERT INTO reviews(alert,decision,note) VALUES (?,?,?)",
                   (key, decision, field(p, "note", 250)))
        return {"status": decision}
    return {"events": db.execute("SELECT count(*) FROM events").fetchone()[0],
            "alerts": rows(db, "SELECT * FROM alerts ORDER BY ts DESC LIMIT 100"),
            "reviews": rows(db, "SELECT * FROM reviews ORDER BY id DESC LIMIT 30")}
