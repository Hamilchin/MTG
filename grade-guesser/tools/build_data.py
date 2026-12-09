#!/usr/bin/env python3
"""Build grade-guesser/cards.json from 17Lands' public data dumps for the Star Trek set (TRK).

17Lands publishes per-game and per-pick data under CC BY 4.0 at
https://www.17lands.com/public_datasets. This script downloads the Premier Draft
dumps, works out each card's win rates, pick order and letter grade the same way
the Card Data page on 17lands.com does, adds card images from Scryfall, and
writes one JSON file the page loads.

    python3 grade-guesser/tools/build_data.py [cache_dir]

It needs pandas and numpy. Downloads are cached in cache_dir (default: a temp
folder), so a rerun only fetches files that changed.
"""

import gzip
import io
import json
import math
import os
import sys
import tempfile
import time
import urllib.request
from datetime import date

import numpy as np
import pandas as pd

SET = "TRK"
EVENT = "PremierDraftCombined"
DUMP = "https://data.17landscapes.com/analysis_data/{kind}_data/{kind}_data_public.{set}.{event}.csv.gz"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "cards.json")

PAIRS = ["WU", "UB", "BR", "RG", "WG", "WB", "UR", "BG", "WR", "UG"]
GRADES = ["F", "D-", "D", "D+", "C-", "C", "C+", "B-", "B", "B+", "A-", "A", "A+"]
# 17Lands only shows a win rate once a card has this many games in hand, and
# grades a card against every other card that shows one.
MIN_GIH = 500
# Color-pair numbers come from far fewer games, so the bar is lower there; the
# page marks anything under PAIR_SOLID as a small sample.
MIN_PAIR = 50
PAIR_SOLID = 200

UA = {"User-Agent": "mtg-grade-guesser/1.0", "Accept": "application/json"}


def fetch(url, cache_dir):
    path = os.path.join(cache_dir, url.rsplit("/", 1)[1])
    # 17Lands replaces the dumps in place as games come in, so a cached copy is
    # only trusted for half a day.
    if not os.path.exists(path) or time.time() - os.path.getmtime(path) > 12 * 3600:
        print("downloading", url, file=sys.stderr)
        req = urllib.request.Request(url, headers={"User-Agent": UA["User-Agent"]})
        with urllib.request.urlopen(req) as r, open(path + ".part", "wb") as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        os.rename(path + ".part", path)
    return path


def read_dump(path, prefixes, base):
    """Read only the base columns and the card columns with the given prefixes."""
    with gzip.open(path, "rt", newline="") as f:
        header = pd.read_csv(f, nrows=0).columns
    card_cols = [c for c in header if c.startswith(prefixes)]
    print("reading", os.path.basename(path), file=sys.stderr)
    df = pd.read_csv(path, usecols=list(base) + card_cols, dtype={c: np.int8 for c in card_cols})
    print(f"  {len(df):,} rows", file=sys.stderr)
    return df, card_cols


def grade(z):
    if z is None:
        return None
    i = math.floor(3 * (z + 2 - 1 / 6))
    return GRADES[max(0, min(len(GRADES) - 1, i))]


def zscores(values):
    """Mean and population standard deviation, as 17Lands computes them."""
    v = np.array(values, dtype=float)
    if len(v) < 15:
        return None, None
    return float(v.mean()), float(v.std())


def game_stats(cache_dir):
    games, cols = read_dump(fetch(DUMP.format(kind="game", set=SET, event=EVENT), cache_dir),
                            ("deck_", "drawn_", "opening_hand_"),
                            ("main_colors", "won", "game_time"))
    names = [c[len("deck_"):] for c in cols if c.startswith("deck_")]
    won = games["won"].astype(bool).to_numpy()
    colors = games["main_colors"].fillna("").to_numpy()
    # 17Lands spells pairs in WUBRG order; normalize so both spellings match.
    order = "WUBRG"
    norm = {"".join(sorted(p, key=order.index)): p for p in PAIRS}
    colors_norm = np.array(["".join(sorted(c, key=order.index)) if c else "" for c in colors])
    pair_masks = {norm[k]: colors_norm == k for k in norm}

    archetypes = {}
    for p, m in pair_masks.items():
        archetypes[p] = {"games": int(m.sum()), "wr": float(won[m].mean()) if m.any() else None}

    def wr(mask):
        n = int(mask.sum())
        return (float(won[mask].mean()) if n else None), n

    stats = {}
    for name in names:
        deck = games["deck_" + name].to_numpy() > 0
        oh = games["opening_hand_" + name].to_numpy() > 0
        drawn = games["drawn_" + name].to_numpy() > 0
        gih = oh | drawn
        gns = deck & ~gih
        gp_wr, gp_n = wr(deck)
        oh_wr, oh_n = wr(oh)
        gd_wr, gd_n = wr(drawn)
        gih_wr, gih_n = wr(gih)
        gns_wr, gns_n = wr(gns)
        pairs = {}
        for p, m in pair_masks.items():
            pw, pn = wr(gih & m)
            if pn:
                pairs[p] = {"wr": pw, "n": pn}
        stats[name] = {
            "gp_wr": gp_wr, "gp_n": gp_n,
            "oh_wr": oh_wr, "oh_n": oh_n,
            "gd_wr": gd_wr, "gd_n": gd_n,
            "gih_wr": gih_wr, "gih_n": gih_n,
            "gns_wr": gns_wr, "gns_n": gns_n,
            "iwd": (gih_wr - gns_wr) if gih_wr is not None and gns_wr is not None else None,
            "pairs": pairs,
        }
    meta = {
        "games": int(len(games)),
        "first_game": str(games["game_time"].min())[:10],
        "last_game": str(games["game_time"].max())[:10],
        "overall_wr": float(won.mean()),
    }
    return stats, archetypes, meta


def draft_stats(cache_dir):
    picks, cols = read_dump(fetch(DUMP.format(kind="draft", set=SET, event=EVENT), cache_dir),
                            ("pack_card_",),
                            ("draft_id", "pack_number", "pick_number", "pick"))
    names = [c[len("pack_card_"):] for c in cols]
    pick_no = picks["pick_number"].to_numpy()
    # The same physical pack comes back every eight picks, so (draft, pack,
    # pick mod 8) names one pack; a card's "last seen" pick is the latest pick
    # it was still in that pack.
    key = pd.factorize(pd.MultiIndex.from_arrays(
        [picks["draft_id"], picks["pack_number"], pick_no % 8]))[0]
    picked = picks["pick"].to_numpy()
    out = {}
    for name in names:
        present = picks["pack_card_" + name].to_numpy() > 0
        if present.any():
            last = pd.Series(pick_no[present]).groupby(key[present]).max()
            alsa = float(last.mean()) + 1
            seen = int(len(last))
        else:
            alsa, seen = None, 0
        taken = picked == name
        ata = float(pick_no[taken].mean()) + 1 if taken.any() else None
        out[name] = {"alsa": alsa, "seen": seen, "ata": ata, "picked": int(taken.sum())}
    return out, int(picks["draft_id"].nunique())


def scryfall_json(url, body=None):
    time.sleep(0.12)  # Scryfall asks for no more than ~10 requests a second.
    data = json.dumps(body).encode() if body is not None else None
    headers = dict(UA)
    if data:
        headers["Content-Type"] = "application/json"
    with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=headers)) as r:
        return json.load(r)


def norm(name):
    """Names differ in punctuation between sources ("Things . . ." vs "Things...")."""
    return "".join(ch for ch in name.lower() if ch.isalnum())


def scryfall_cards(names):
    """Map each 17Lands card name to its Scryfall printing, preferring TRK's."""
    found = {}
    url = "https://api.scryfall.com/cards/search?q=set%3Atrk&unique=cards&order=set"
    while url:
        page = scryfall_json(url)
        for c in page["data"]:
            found.setdefault(norm(c["name"]), c)
            found.setdefault(norm(c["name"].split(" // ")[0]), c)
        url = page.get("next_page")
    missing = [n for n in names if norm(n) not in found]
    for i in range(0, len(missing), 75):
        res = scryfall_json("https://api.scryfall.com/cards/collection",
                            {"identifiers": [{"name": n} for n in missing[i:i + 75]]})
        for c in res["data"]:
            found.setdefault(norm(c["name"]), c)
            found.setdefault(norm(c["name"].split(" // ")[0]), c)
        for nf in res.get("not_found", []):
            print("not on Scryfall:", nf, file=sys.stderr)
    return {n: found[norm(n)] for n in names if norm(n) in found}


def card_info(c):
    faces = c.get("card_faces") or [c]
    def img(o):
        return (o.get("image_uris") or {}).get("normal")
    front = img(c) or img(faces[0])
    back = img(faces[1]) if len(faces) > 1 and not c.get("image_uris") else None
    colors = c.get("colors")
    if colors is None:
        colors = sorted({x for f in faces for x in f.get("colors", [])})
    return {
        "rarity": c["rarity"],
        "colors": "".join(x for x in "WUBRG" if x in colors),
        "cost": c.get("mana_cost") or faces[0].get("mana_cost", ""),
        "cmc": c.get("cmc"),
        "type": c.get("type_line", ""),
        "img": front,
        "img_back": back,
        "scryfall": c.get("scryfall_uri"),
        "guest": c.get("set") != "trk",
    }


def main():
    cache_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "trek-17lands")
    os.makedirs(cache_dir, exist_ok=True)
    gstats, archetypes, meta = game_stats(cache_dir)
    dstats, drafts = draft_stats(cache_dir)
    names = sorted(set(gstats) | set(dstats))
    sf = scryfall_cards(names)

    graded = [n for n in names if gstats.get(n, {}).get("gih_n", 0) >= MIN_GIH]
    mean, sd = zscores([gstats[n]["gih_wr"] for n in graded])

    pair_stats = {}
    for p in PAIRS:
        vals = [gstats[n]["pairs"][p]["wr"] for n in names
                if gstats.get(n, {}).get("pairs", {}).get(p, {}).get("n", 0) >= PAIR_SOLID]
        pair_stats[p] = zscores(vals)

    cards = []
    for n in names:
        if n not in sf:
            continue
        info = card_info(sf[n])
        if "Basic Land" in info["type"]:
            continue
        g = gstats.get(n, {})
        d = dstats.get(n, {})
        z = (g["gih_wr"] - mean) / sd if n in graded and sd else None
        pairs = {}
        for p, v in g.get("pairs", {}).items():
            if v["n"] < MIN_PAIR:
                continue
            pm, ps = pair_stats[p]
            pz = (v["wr"] - pm) / ps if pm is not None and ps else None
            pairs[p] = {"wr": round(v["wr"], 4), "n": v["n"],
                        "grade": grade(pz) if v["n"] >= PAIR_SOLID else None}
        r4 = lambda x: None if x is None else round(x, 4)
        cards.append({
            "name": n, **info,
            "grade": grade(z), "z": r4(z),
            "gih_wr": r4(g.get("gih_wr")), "gih_n": g.get("gih_n", 0),
            "gp_wr": r4(g.get("gp_wr")), "gp_n": g.get("gp_n", 0),
            "oh_wr": r4(g.get("oh_wr")), "gd_wr": r4(g.get("gd_wr")),
            "gns_wr": r4(g.get("gns_wr")), "iwd": r4(g.get("iwd")),
            "alsa": r4(d.get("alsa")), "ata": r4(d.get("ata")),
            "seen": d.get("seen", 0), "picked": d.get("picked", 0),
            "pairs": pairs,
        })

    out = {
        "set": SET, "set_name": "Star Trek", "event": EVENT,
        "built": date.today().isoformat(),
        "source": "https://www.17lands.com/public_datasets",
        "games": meta["games"], "drafts": drafts,
        "first_game": meta["first_game"], "last_game": meta["last_game"],
        "overall_wr": round(meta["overall_wr"], 4),
        "gih_mean": round(mean, 4), "gih_sd": round(sd, 4), "min_gih": MIN_GIH,
        "pair_solid": PAIR_SOLID,
        "archetypes": {p: {"wr": round(a["wr"], 4) if a["wr"] is not None else None, "games": a["games"]}
                       for p, a in archetypes.items()},
        "cards": cards,
    }
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    print(f"{len(cards)} cards, {len(graded)} graded, {meta['games']} games, {drafts} drafts -> {OUT}",
          file=sys.stderr)


if __name__ == "__main__":
    main()
