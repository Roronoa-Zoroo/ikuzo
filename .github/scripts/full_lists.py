"""Fills Home's lists with shows, for the tests that need lists as long as a real user's."""

import json
import sqlite3
import subprocess
import time
import urllib.request

SIZES = {"watching": 14, "planned": 60, "onHold": 12, "completed": 150, "dropped": 14}


def adb(*args):
    return subprocess.run(["adb", *args], capture_output=True, check=False).stdout.decode(errors="replace")


def shell(command):
    return adb("shell", command)


def shows(count):
    query = """query ($page: Int) { Page(page: $page, perPage: 50) {
      media(type: ANIME, isAdult: false, sort: POPULARITY_DESC) {
        id idMal title { romaji } coverImage { extraLarge } episodes averageScore startDate { year }
      } } }"""
    found = []
    page = 1
    tries = 0
    while len(found) < count:
        body = json.dumps({"query": query, "variables": {"page": page}}).encode()
        headers = {"Content-Type": "application/json", "User-Agent": "ikuzo-test"}
        try:
            with urllib.request.urlopen(urllib.request.Request("https://graphql.anilist.co", body, headers), timeout=30) as answer:
                found += json.load(answer)["data"]["Page"]["media"]
            page += 1
        except OSError:
            tries += 1
            if tries > 3:
                raise
            time.sleep(15)
    return found


def entry(media, status):
    return {
        "addedAt": 1,
        "anime": {
            "airedFrom": f"{media['startDate']['year']}-01-01",
            "episodes": media["episodes"],
            "format": "TV",
            "genres": [],
            "id": media["id"],
            "ids": {"anilist": media["id"], "mal": media["idMal"]},
            "image": media["coverImage"]["extraLarge"],
            "score": (media["averageScore"] or 0) / 10,
            "source": "anilist",
            "status": "finished",
            "synonyms": [],
            "title": media["title"]["romaji"],
        },
        "key": f"anilist:{media['id']}",
        "notify": False,
        "progress": 3,
        "score": 0,
        "status": status,
        "updatedAt": media["id"],
    }


def fill_lists(package):
    """Saves shows the way the first versions of the app did: at the next start it takes them over.

    The app has to have run once, and adb to be root.
    """
    storage = f"/data/data/{package}/files/SQLite/ExpoSQLiteStorage"
    media = iter(shows(sum(SIZES.values())))
    entries = [entry(next(media), status) for status, size in SIZES.items() for _ in range(size)]
    shell(f"am force-stop {package}")
    time.sleep(1)
    adb("pull", storage, "storage")
    adb("pull", f"{storage}-wal", "storage-wal")
    db = sqlite3.connect("storage")
    db.execute("DELETE FROM storage WHERE key = 'ikuzo-db-migrated'")
    library = {"state": {"entries": {show["key"]: show for show in entries}}, "version": 0}
    db.execute("REPLACE INTO storage VALUES ('ikuzo-library', ?)", [json.dumps(library)])
    db.commit()
    db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    db.execute("PRAGMA journal_mode=DELETE")
    db.close()
    adb("push", "storage", "/data/local/tmp/storage")
    # Written into the file that is there, so it still belongs to the app.
    shell(f"cat /data/local/tmp/storage > {storage}; rm -f {storage}-wal {storage}-shm")


def launch(package, wait):
    shell(f"am force-stop {package}")
    time.sleep(1)
    shell(f"am start -W -n {package}/.MainActivity")
    time.sleep(wait)
