# Race Compare

Compare one athlete across two WinSplits Online races.

```
cd orienteering-compare
node server.js        # needs Node 18+, no npm install
# open http://localhost:3000
```

- `server.js` logs in to WinSplits Online (session cookie), fetches event lists / class tables and parses them to JSON (`/api/events`, `/api/event/:id`, `/api/event/:id/athletes`, `/api/event/:id/class/:cat`). Results are cached in memory.
- `public/` is the UI (plain HTML/CSS/JS, hand-drawn SVG charts). All stats are calculated in `public/app.js` (`analyse`, `compareTable`, `insightsCard`).
- Shareable links: `/?a=<race1 id>&b=<race2 id>&n=<athlete name>`.
