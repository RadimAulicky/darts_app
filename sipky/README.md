# Šipky

A darts scorer for you and your friends. It measures how accurate each player is and shows where to aim.

## Run it

Open `index.html` in a browser. There is nothing to build or install.

With [Node.js](https://nodejs.org) you can also run `npm start` and open http://localhost:8080. That is faster, because the calculations then run in the background.

Players and games are saved in the browser you use.

## Files

| File | What it does |
| --- | --- |
| `index.html`, `style.css` | The page and its look |
| `app.js` | Playing, players, drawing the board |
| `engine.js` | The aiming maths |
| `service.js`, `worker.js` | Run the maths in the background |
| `store.js` | Saves players, games and results |
| `serve.js` | The local web server behind `npm start` |

## How the aiming works

Each player's throw is modelled as a two-dimensional normal distribution around the target, with its own width, height, tilt and drift. Players who now and then throw a wild dart get a distribution with heavier tails, so those darts don't make the rest look less accurate. From that the engine works out the best aim for every score. Alone, the best aim is the one that finishes in the fewest visits on average. Against others, it is the one most likely to win.

## Tests

- `npm test` checks the maths (about 1 minute).
- `npm run test:simulate` plays out thousands of games and compares them with the calculated results (about 4 minutes).
- `npm run test:browser` clicks through the app. Run `npm install` first. It needs Chrome.
