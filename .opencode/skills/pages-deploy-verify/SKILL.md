---
name: Pages Deploy Verify
description: Use after pushing to main to confirm the GitHub Pages site (https://angelpopov.github.io/clock/) actually serves the new code — content-marker polling instead of HTTP status.
---

# Pages Deploy Verify

Pages serves the repo root from `main`; deploys land in ~45–60 s, but the CDN
can serve stale files briefly — **an HTTP 200 proves nothing**. Grep for a
content marker unique to the new commit.

```sh
sleep 75
for i in 1 2 3 4; do
  m1=$(curl -s https://angelpopov.github.io/clock/classifier.js | grep -c "<marker from classifier.js>")
  m2=$(curl -s https://angelpopov.github.io/clock/app.js       | grep -c "<marker from app.js>")
  echo "try $i: $m1 $m2"
  [ "$m1" -ge 1 ] && [ "$m2" -ge 1 ] && break
  sleep 30
done
```

- Pick identifiers introduced/renamed by the commit (a new variable, a
  function name, a comment phrase) — not things already in the old deploy.
- One marker per changed file; `index.html` works too (`grep -c` of a new
  script tag or element id).
- After success, tell the user to **hard-refresh** (Ctrl+Shift+R) since
  their browser may hold the old cached JS.