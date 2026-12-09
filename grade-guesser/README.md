# Grade Guesser

Shows cards from **Star Trek** (TRK) one at a time and asks for their 17Lands grade (A+ to F). After a guess it
reveals the grade, where your guess sat on the scale, the card's win rates (GIH, GP, OH, GD, IWD), where drafters
take it (ALSA, ATA), and how it does in each color pair's decks against that pair's average.

- Filter by rarity and color, shuffle, skip cards you've already guessed, and optionally include cards that don't
  have enough games for a grade yet (those guesses are scored once the card gets one).
- Guesses are saved in the browser's localStorage. The Record page shows exact and within-one rates, average miss,
  which way you lean, a breakdown by rarity, your biggest misses, and CSV or JSON export.
- Keyboard: <kbd>A</kbd>–<kbd>F</kbd>, then <kbd>+</kbd>/<kbd>−</kbd>, <kbd>Enter</kbd> to lock in, <kbd>Enter</kbd>
  again for the next card, <kbd>S</kbd> to skip.

It's plain HTML, CSS and JavaScript with no build step. To run it locally, serve this folder:

```sh
python3 -m http.server 8000 --directory grade-guesser   # then open http://localhost:8000/
```

## Data

`cards.json` is built from 17Lands' [public data dumps](https://www.17lands.com/public_datasets) (CC BY 4.0), not
its API, which 17Lands asks people not to scrape. The current file covers 200,779 Premier Draft games and 37,637
drafts from Nov 10 to Dec 5, 2026.

Grades follow the 17Lands Card Data page: a card's GIH win rate is compared with every card that has at least 500
games in hand; each third of a standard deviation is one notch, with C centered on the average. Color-pair grades
use the same scale within each pair, for cards with 200 or more games in hand there. The dumps are a sample of
17Lands' games and run about 0.7 points higher than 17lands.com on every win rate, which doesn't change the grades.

To refresh it once 17Lands posts newer dumps (needs Python with pandas; takes about ten minutes):

```sh
python3 grade-guesser/tools/build_data.py ~/.cache/trek-17lands
```

Card images come from [Scryfall](https://scryfall.com). The fonts (IBM Plex Sans, IBM Plex Mono, Newsreader) are
under the SIL Open Font License; the licenses are in `fonts/`.
