# nygdevweb

Source for four static sites, each deployed to its own Azure Static Web App on
the free tier.

Two of them — nygdev.dev and run.nygard.dev — have no framework and no build
step: HTML with styles and SVG icons inlined, one script each, some favicons.
gym.nygard.dev and gymbro.nygard.dev are React + TypeScript apps built with
Vite, because MSAL and two self-hosted typefaces are more than a hand-vendored
`vendor/` folder is worth maintaining.
All four still ship as plain static files; two of them have a step that
produces those files.

| Site | Folder | What it is |
| --- | --- | --- |
| [nygard.dev](https://nygard.dev) | `sites/nygdev/` | One-page personal site, called nygdev.dev everywhere else in this repo: profile links, a link to my LikeC4 architecture diagram, and a greyed-out placeholder for my self-hosted Foundry VTT server while it is offline |
| [run.nygard.dev](https://run.nygard.dev) | `sites/run/` | Marathon prep dashboard: reads a precomputed JSON feed from public blob storage and charts training load, weekly volume, pace by run type and the easy/hard intensity split |
| [gym.nygard.dev](https://gym.nygard.dev) | `sites/gym/` | GymLog: a training logger, in mesocycle blocks or one freestanding workout at a time. React + Vite + TypeScript. Signs in with MSAL against Entra ID and logs sets one tap at a time against `func-nygdev-api` |
| [gymbro.nygard.dev](https://gymbro.nygard.dev) | `sites/gymbro/` | The desktop planner for the same training log. Same API, same account, same block — a screen with room to write the plan on, and to read what came back off it, including the workouts logged outside any block |

All four sites live in one repo because the deploy identity is federated to
this repo — a second repo would need its own federated credential subjects. A
Static Web App has one content root and routes on path only, with no host-based
routing, so four subdomains with different content need four SWA resources.

Each site folder is self-contained and holds its own
`staticwebapp.config.json` (security headers: CSP, HSTS, frame options,
referrer policy, cross-origin isolation). SWA serves `app_location` as the site
root, so a site's public paths match its folder contents — for `sites/gym/` and
`sites/gymbro/` that root is `dist/`, and the config file lives in `public/` so
the build copies it there.

The one exception to "self-contained" is deliberate and narrow: `sites/gymbro/`
imports the logger's domain layer — the wire types, the block maths, the MSAL
wiring — from `sites/gym/src` through a `@gym` alias. The two sites talk to one
API as one registered client, so those are facts about the API rather than about
either app, and a second transcription of them is the thing being avoided. See
[gymbro.nygard.dev and the planner](#gymbronygarddev-and-the-planner).

## Deployment

Each site deploys **on push to `master`** when the commit touches it — its own
folder or its own workflow file. gymbro.nygard.dev also redeploys when the
parts of `sites/gym/` it compiles in change (`src/`, `vite.bridge-chunks.ts`,
the package files), since the `@gym` alias builds the logger's domain layer into
its bundle. Pull requests deploy nothing. A push that lands while the same site
is still deploying queues behind it rather than racing it.

**Dependencies float, by choice.** The two React apps' `package.json` files ask
for `"latest"` of every package, each app's `.npmrc` keeps npm from writing a
lock file, and the workflows build on the newest Node release — so every build
takes the newest of everything, newest over reproducible. That is why
gym.nygard.dev and gymbro.nygard.dev also rebuild every Monday morning with
nothing pushed: an app nobody has touched would otherwise keep the versions of
its last push. A release that breaks the build fails that deploy and leaves the
live site as it was; one that builds but misbehaves ships. Dependabot is left
with the actions.

Every workflow can still be run by hand from the Actions tab.
**Deploy all sites** (`.github/workflows/deploy-all.yml`) stays manual-only and
is the one to run when everything should ship regardless of what changed. It
deploys nothing itself: it dispatches the four workflows below — tick-boxes
choose which — and then waits on them, so it goes green only once every site it
started did. Without that wait it would report
success the moment the dispatches were accepted, which is the trap worth
avoiding: the fan-out green and one site failing to ship three minutes later.
Each site still gets its own run in the Actions tab, so a failure names the site
and re-running one site stays one click.

It fans out rather than doing the work in four jobs of its own because of the
nygdev.dev constraint below — that app is identified by the workflow *filename*
carried in its OIDC token, so the only file that can deploy it is its own. A
`workflow_call` reusable does not get around it either, since the token names
the caller. Dispatching needs no PAT: `workflow_dispatch` is one of the two
events exempt from the rule that an event raised with `GITHUB_TOKEN` starts no
new run, so `permissions: actions: write` is the whole of it.

| Workflow | Deploys | `app_location` | Authorized by |
| --- | --- | --- | --- |
| `.github/workflows/azure-static-web-apps-brave-cliff-0253fca03.yml` | nygdev.dev | `sites/nygdev` | GitHub OIDC |
| `.github/workflows/deploy-run.yml` | run.nygard.dev | `sites/run` | deployment token |
| `.github/workflows/deploy-gym.yml` | gym.nygard.dev | `sites/gym/dist` | deployment token |
| `.github/workflows/deploy-gymbro.yml` | gymbro.nygard.dev | `sites/gymbro/dist` | deployment token |

**The nygdev.dev workflow file must keep its generated name.** That app's
deployment authorization policy is "GitHub", so the content server identifies
the app by the workflow filename carried in the OIDC token — Azure registered it
at provisioning time (portal: Overview → "Edit workflow"). Renaming the file
breaks deploys with *"Could not determine the Static Web App from the GitHub
OIDC workflow reference"*. The `name:` inside the file is free to change.

The other three have no such constraint because they authorize with the
deployment token instead, which is why their files can be named for what they
deploy. That requires each app's deployment authorization policy to be
**Deployment token** (portal: Settings → Deployment configuration). Both
approaches still keep the token out of GitHub — it is fetched at runtime over
the federated identity either way.

Azure auth uses OIDC federated credentials, so no long-lived deployment token
lives in GitHub; each workflow signs in with `azure/login` and fetches its
Static Web Apps token just-in-time. Both read the `AZURE_CLIENT_ID`,
`AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID` secrets, and each reads its own
resource-name variables:

| Variable | Used by | Required |
| --- | --- | --- |
| `AZURE_SWA_NAME` | nygdev.dev | yes |
| `AZURE_SWA_RESOURCE_GROUP` | nygdev.dev, and the other three when no `_RUN`/`_GYM`/`_GYMBRO` override is set | yes |
| `AZURE_SWA_NAME_RUN` | run.nygard.dev | yes |
| `AZURE_SWA_RESOURCE_GROUP_RUN` | run.nygard.dev | only if it sits in a different resource group |
| `AZURE_SWA_NAME_GYM` | gym.nygard.dev | yes |
| `AZURE_SWA_RESOURCE_GROUP_GYM` | gym.nygard.dev | only if it sits in a different resource group |
| `AZURE_SWA_NAME_GYMBRO` | gymbro.nygard.dev | yes |
| `AZURE_SWA_RESOURCE_GROUP_GYMBRO` | gymbro.nygard.dev | only if it sits in a different resource group |

An unset variable expands to an empty string, which the Az CLI reports as a bare
`expected one argument` usage error. Every workflow checks first and fails
naming the variable instead.

The deploy identity needs a role granting `Microsoft.Web/staticSites/listSecrets`
(e.g. Contributor) on **each** Static Web App. Setting that up from scratch
(federated credential subjects, the role grant) is written out in the history of
this file.

## run.nygard.dev and the training feed

There is no function app in the request path. A build job computes the
dashboard and writes it to a public blob; the page is a plain cross-origin GET
of that static file. Nothing is computed in the browser beyond formatting and
the reference marks the page labels as such (42.2 km, the 80/20 easy split, the
0.8–1.3 ACWR band) — every measured number on the page comes from the feed.

Free-tier SWA has no linked-backend support and no proxying, so the read is
cross-origin and three things have to agree:

1. `FEED_URL` in `sites/run/main.js`
2. `connect-src` in `sites/run/staticwebapp.config.json` — otherwise the CSP blocks it
3. a **CORS rule on the storage account** allowing `https://run.nygard.dev`

The first two say `https://nygdevcdn.blob.core.windows.net`. So does a
`<link rel="preconnect">` in `index.html`'s head, which opens the connection
while the page is still parsing rather than once `main.js` has run. It is a
hint and not a fourth thing that has to agree — the CSP does not govern it, and
a stale one only warms a socket nothing uses — but it should move with the
other two.

The third is the one that is easy to miss, because the blob being publicly
readable is not the same thing as it being readable *by a page*. Anonymous
access governs whether the bytes are served; CORS governs whether a browser
lets script see them. Without a rule the blob still returns 200 to `curl` and
the browser still fetches it — and then drops the response for having no
`Access-Control-Allow-Origin`, which reaches the page as a bare `TypeError`
indistinguishable from a CSP violation. "It works in curl" is the signature of
this, not evidence against it. Check it the way the browser does:

```sh
curl -sSI -X OPTIONS \
  -H 'Origin: https://run.nygard.dev' \
  -H 'Access-Control-Request-Method: GET' \
  https://nygdevcdn.blob.core.windows.net/data/marathonprep.json
```

`403 CORS not enabled or no matching rule found for this request` means the rule
is missing. Add it once per storage account:

```sh
az storage cors add --account-name nygdevcdn --auth-mode login \
  --services b --methods GET HEAD \
  --origins https://run.nygard.dev \
  --allowed-headers '*' --max-age 3600
```

The page keeps its own side of that bargain by sending no request headers at
all, which keeps the read a CORS *simple* request with no preflight to satisfy.
Adding an `Accept` or auth header would put an `OPTIONS` round trip in front of
every load. The feed is served with `Cache-Control: public, max-age=300`, so the
refresh button appends a cache-busting query parameter rather than a
`Cache-Control` request header, which would cost a preflight for the same
reason. Only the refresh button does: the first load asks for the plain URL, so
a second visit inside those five minutes is answered from the browser's cache —
the feed is rebuilt on a timer, and nothing newer would have been there.

Keep the feed anonymous-readable and rely on CORS. A SAS token in `main.js` is
served to every visitor in plain text, so it authenticates nobody.

## The dashboard

The feed is sparse and stays sparse early in a training block: whole weeks have
no runs, three of the five run types have no points, and aerobic efficiency has
none at all until an easy run is logged. Every card therefore has an empty state
and keeps its shape when its section is missing, and a payload with nothing in
it but `asOf` renders five cards of empty states rather than throwing.

Charts are inline SVG built with `createElementNS`, no library — the CSP allows
scripts from `'self'` only, and a CDN would be blocked. Feed strings reach the
DOM through `textContent`, never `innerHTML`; the payload is remote and is not
markup.

Two conventions in `sites/run/` are load-bearing rather than cosmetic:

- **The `--series-N` slot order is the colour-blind-safety mechanism.** The
  three slots were validated against both card surfaces (`#ffffff` and
  `#1e1e1e`) for lightness band, chroma, CVD separation and contrast.
  Reordering them or adding a fourth invalidates that. Slot 3 sits below 3:1 on
  white, which is why the legend and the table view are not optional.
- **Charts are drawn at measured pixel widths, not scaled from a fixed
  viewBox**, so axis text is the size it was designed at on every screen. That
  makes measurement load-bearing: a chart drawn inside a `display: none`
  container measures zero and falls back to a default width, so the dashboard
  is made visible before any card is drawn, and a card draws its chart before
  hiding it behind its table. The table toggle then only swaps which of the two
  shows, which keeps focus on the button. A width change redraws on a debounce;
  a height change does not, because mobile browsers change the height on every
  scroll.

Every chart ships a table view, and that is the keyboard's way to the numbers:
marks answer to hover, but are not Tab stops, since a year of runs would put
hundreds of them between one card and the next.

## gym.nygard.dev and GymLog

A training logger built around **mesocycles**: a block of 3–8 weeks, each week
holding 2–6 labelled workout days. Three tabs — **Today** (the current week of
the block), **Plan** (the block's length, days and labels, a block map, and the
list of every block you have planned) and **History** (submitted sessions
grouped by week) — plus the session screen that everything else exists to get
you to.

The session screen has one rule, and it is the whole design: **after the first
set the primary button becomes “Log same again”**, so a working set is one tap
and an adjustment is a delta from what you just did. Weight moves in 2.5 kg
steps, reps in 1, RPE on a 5–10 slider in halves with a plain-language note
(“2 reps left”). Once a stepper has moved, the button says “Log set” instead —
it is no longer the same set, and the label is read at exactly that moment.
Every control is at least 44px and the ones you use mid-set
are in the lower half of the screen, because the premise is a phone held in one
hand with a bar in the other.

The set that **meets an exercise's target moves the logger on** to the next
exercise that still owes sets, scrolling it into view. That is the shape of a
workout — finish one thing, start the next — and doing it on the tap means the
common case costs no thought and no scrolling. It is not a limit: a fourth set
against a three-set plan is one tap on that exercise's header to reopen it,
because the plan is a plan and not a contract. Only the set that *crosses* the
target advances, so the fourth set does not throw you off the exercise you just
chose to add to.

Advancing is forward-only. An exercise left unfinished higher up the list stays
where it is rather than pulling the page backwards under a thumb that expects to
move down; going back to it is deliberate, the same as skipping it was.

**Warm-ups do not count toward the target.** A set logged at RPE 5 or 5.5 — the
two values the slider itself labels "warm-up" — is recorded like any other set
and shows in the volume and the header's set count, but it is numbered `W`
rather than 1, 2, 3, and an exercise cannot be finished by ramping up to the
working weight. The two numbers disagreeing is the point rather than a bug:
"3 of 3" is progress against a plan, and the header's "9 sets" is the record of
what was lifted. A set with *no* RPE is not a warm-up — the rating is optional,
and an unrated set is a working set whose rating was not given.

The rule lives in `completesTarget` and `workingSetCount` in `src/lib/block.ts`,
reading its idea of a warm-up off `isWarmUpRpe` in `src/lib/format.ts`, which is
derived from the same table that writes the slider's labels so the two cannot
drift.

It is dark only. Graphite is the "gym-at-night" direction of the three the
design offered — near-black, acid-lime accent, mono digits — and it was chosen
because a bright screen between sets is the thing that makes a logbook go
unused. A light variant would be a different design, not a preference.

### Themes

Within dark, the palette is a choice. Every colour in `styles.css` is a token
on `:root`, and a theme is a `[data-theme]` block that redefines them — nothing
below the tokens knows which theme is on. Three ship:

- **Cobalt**, the `:root` default and what an unset attribute means: deep navy
  surfaces, a sky-blue accent (`#5aa9ff`), and the navy background as the text
  on it.
- **Graphite**, the original: near-black surfaces, lime accent, near-black text
  on the accent.
- **Orchis**, after the GTK theme of that name: neutral greys a step lighter
  than Graphite, surfaces with edges rather than ones that dissolve into the
  background, and Material's purple (`#ab47bc`) as the accent, with white text
  on it.

The quick switch is the **LOGBOOK** mark at the top right of Today: a tap
moves to the next theme, and the mark is drawn in the accent so the tap answers
with the new colour. It was a wordmark with nothing behind it on the screen
every visit opens on, and a palette is the kind of preference that wants one
tap from there. Nothing on it says it does that, so the Plan tab also lists the
themes as a row of chips above "Signed in as", driven by the same state. The choice is stored under
`gymlog.theme` in `localStorage`, per browser rather than per account,
because a palette is a preference of the phone and should survive signing
out.

Orchis keeps its accent as two tokens where Graphite needs one. Lime is bright
enough to be both a button's fill and a word on near-black; Material's purple
400 fills the buttons (white on it is 4.8:1) but is 3.4:1 as text on the grey,
so accent-coloured text — eyebrows, row values, the mark — reads
`--accent-ink`, which Orchis sets to the purple 200 (6.9:1). Its muted greys
also sit a notch above Graphite's alphas, since the same alpha on a lighter
background lands on a lower contrast.

`src/lib/theme.ts` owns the attribute. `main.tsx` applies the stored theme
before React mounts, so the first paint is already in it; an inline script in
`index.html` would do the same a few milliseconds earlier and is what the CSP
forbids. It also rewrites the `theme-color` meta from the theme's `--bg`, so an
iPhone's status bar and the standalone app's chrome follow the screen rather
than staying Graphite's near-black over an Orchis grey.

Adding a theme is a block of tokens and an entry in `THEMES`. The tints that
were once literal `rgba(214, 255, 63, …)` are `rgba(var(--accent-rgb), …)`, so
a theme sets the accent's channels once and every alpha on it follows; the same
holds for `--bg-rgb`. What sits *on* the accent is its own token, `--on-accent`,
because that is the one place a lime theme and a purple one disagree about
what reads.

### The ramp and the rest week

What separates one week of a block from another is not the exercises — the plan
hangs off the day, so every week runs the same ones — but **how many reps you
leave in the tank**. The ramp is counted back from the last *training* week
rather than forward from the first, so the hard end of the block is fixed and a
shorter block loses its easy weeks: six run 3 · 2 · 2 · 1 · 0 · rest, and four
are the last four of those.

**The last week is the rest week**, derived from the position rather than stored,
so every block has one including those planned before it existed. It changes two
things and no more:

- **Half the sets**, rounded up so a single-set exercise survives it.
- **Fewer sessions**: one, or two once the block trains four days or more. Six
  trips to the gym to do half a workout each is not a deload; the trips are what
  the fatigue is made of. The days it keeps are the first of the plan — D1 and
  D2 are what a split is built around, and what the next block will be read
  against. A dropped day with something already filed against it still shows on
  Today, so a block logged before this existed keeps its sessions reachable.

Its tank is **4**, not the "leave everything behind" it reads as. The target is
aimed at the RPE slider, which starts at 5 and calls 5 and 5.5 warm-ups — so a
deeper tank clamps onto the warm-up band, and *every set of the rest week was
logged as a warm-up*: numbered `W`, counted toward nothing, no day ever
filling. Four is the deepest tank with a working rating of its own (RPE 6,
"easy, 4+ left"), which is what a deload should be anyway: easy, not absent.
`rpeForTank` now floors at `MIN_WORKING_RPE` rather than at the bottom of the
slider, so no week's target can land in the warm-up band again.

### Planned sessions

A day can carry a plan: which exercises, and how many sets of how many reps.
Tapping the handle beside a day label on the Plan tab opens it.

**The plan hangs off the day, not off a cell of the block**, so every week's
"Upper A" shares it. That follows from the app's own premise — days are
labelled, not scheduled — and it keeps a block one small document instead of up
to 48 planned ones. Planning a single week differently is what it gives up;
that would be a plan per cell, and it is the change to make if per-week
progression is ever wanted. The deload is the one week that does differ, and it
is derived from the block's shape rather than planned — see above.

**Targets are sets and reps, and deliberately not weight.** Sets and reps are
what a programme prescribes; the weight is what the session discovers, and a
prescribed one is wrong the moment it is beaten — it would need rewriting every
block or it becomes noise on the screen.

Starting a planned day opens the session with those exercises already on it and
no sets against them. The seeding happens **server-side**, in `POST
/gym/workouts`, which keeps Start one round trip rather than an entry POST per
planned exercise and means the entry indexes the client logs against are the
ones it was just handed. A resumed draft is not re-seeded — it already has what
the plan gave it, and seeding again would duplicate every exercise each time
Start was tapped twice.

The targets themselves are **not copied onto the session**. They stay on the
block, which the front end already holds, so editing a plan cannot leave a
stale number on a logged workout. `SessionScreen` matches an entry to its
target by position first — a seeded session's entries are the plan in order,
and exercises are only ever appended — with a name check so an exercise added
by hand before the planned ones cannot borrow a target belonging to something
else.

None of it is enforced. Nothing stops you logging four sets against a
three-set plan or ignoring an exercise entirely; the plan opens the session and
shows a target beside each exercise, and the previous set is what fills the
steppers after that. An exercise whose target set count is met turns its
counter to the accent — the same signal a completed day gets in the week list.

The draft on the Plan tab carries whole days rather than labels, and that is
load-bearing: `days` is replaced wholesale by the PATCH, so a draft holding
only labels is how a rename would silently clear every plan in the block.

### When the machine is taken: variations and swaps

A busy gym is the case this is built for — eight people waiting for the rack —
so changing an exercise mid-workout is two taps and loses nothing.

**Variations are exercises of their own**, linked to a parent in the library
(`Preacher Curl` → `Bicep Curl`), not a variant attribute on one exercise. An
entry stores a name, so a variation gets its own history, its own last-weight
and its own top sets for free — which is the point: thirty kilos on a preacher
bench and thirty standing are different lifts, and a chart that mixed them
would show progress every time you switched to the easier one. What a variation
counts toward is read off the library instead: `group` puts preacher curls in
gymbro's arms tally, and `variationOf` is there for any screen that wants a
family rollup. Nothing on the wire changed, so every session ever logged is
still valid. `gym/README.md` in NygDevAzure has the full argument and the
library's rules.

**The ⇄ on an exercise swaps it.** The picker opens on suggestions rather than
the alphabet: **your own swaps** for the exercise first (see *Your own swaps*
below), then the library's **hand-picked alternatives** — a bench press's are
the dumbbell press, the machine press, the Smith machine and the push-up, best
first — then the exercise's variations, other exercises doing the same job
(`pattern`), then **whatever trains the same muscles** — ranked by overlap
and labelled with the muscles they share, so a curl's are *Chin-up · Biceps*
and *Close-Grip Lat Pulldown · Biceps*, and a pushdown's start with the
close-grip bench. That tier reads each exercise's `muscles` rather than its
`group`: the planning groups are too coarse to call anything similar, and Arms
holding biceps and triceps both made a pushdown a curl's "same muscle group".
Each exercise appears once, in the first tier that has it. The equipment chips
filter every tier, which answers "what can I do with the dumbbells that are
free", and with a gym chosen the tiers hold only what that gym can do (see
*What each gym has*). What the swap writes depends on what was lifted:

- **Nothing logged** — the exercise is replaced where it stands, and the
  substitute inherits its planned set count.
- **Sets logged** — they stay exactly where they are, on the exercise they were
  lifted on, and the substitute goes in straight after it owing **what the plan
  had left**: four planned squats, two done, is two sets of leg press. The
  original reads *swapped* and owes nothing more; the logger moves to the
  substitute.
- **Sets logged, moved with it** — the swap is a correction instead: the sets
  were done on the substitute and logged under the planned name, so they **move
  with it**, and their history and top sets land on the exercise they were
  actually lifted on. Mid-workout that is **Move sets too**, a two-way choice
  above the suggestions that is off each time the picker opens — a taken
  machine is the common reason to swap — so a correction is three taps; the
  logger stays open on the same sets under their right name. On a finished
  workout it is the only shape and there is no choice: there is nothing left to
  log, so leaving the sets behind for an empty substitute would mean nothing.
  Nor is there on an exercise already swapped away from, whose substitute is
  below it: a second would split what the plan has left three ways. The picker's note
  says which a swap is about to do. (`withSets` on the API's swap route.)

The substitute records `swappedFrom` on the session, always naming the
*original*, so a second swap still knows what the plan asked for. Targets
across a swap are `targetsFor` in `src/lib/block.ts`; the swap itself is
`swapped()` beside it, the same rule the API applies in `GymSession.WithSwap`.
The same ⇄ is on each exercise in the Plan tab's day sheet, where it simply
renames the slot — the day's plan in every week — and keeps its set count.

### What each gym has

The equipment chip says what kind of exercise something is; it cannot say
whether the gym you are standing in can do it. So every exercise in the library
also lists what it **needs**, from a finer list of kit — `Barbell`, `Rack`,
`Bench`, `Cable Station`, `Leg Press` and nearly thirty more, grouped under the
library's `kit` headings — and *everything* it needs: a bench press is
`Barbell`, `Bench` and `Rack`, because a gym with a bench and no rack cannot
do it.

**Plan → Gyms** keeps the places you train and what each has. A new gym starts
with everything ticked, since unticking what a commercial gym lacks is shorter
than ticking what it has, and a gym saved in a hurry should hide nothing rather
than nearly everything. The gyms are the account's — `PUT /gym/gyms`, the whole
list, riding along on the block read like the favourites — but **which gym you
are at belongs to the device**, kept in `localStorage`, because the phone at the
gym and the planner at home are in two places at once.

With gyms saved, the picker grows a second row of chips — *Anywhere* and each
gym — and the gym chosen leaves out what it cannot do in every list of the
picker and the swap sheet. Left out is not gone: a search still finds the rest,
under *NOT AT* the gym with what each one needs, and one tap at the bottom of
the list shows them all, because a gym's list is only as right as it was when
it was ticked off. An exercise whose needs nobody has said — a typed name, or
one of your own described without them — is never left out: a filter that
cannot rule something out has to leave it in. Kit is matched by spelling,
ignoring case, as the API compares it; `missingAt` and `canDoAt` in
`src/lib/library.ts` are the rule.

### Your own swaps

The library's alternatives are a good guess for everybody; the one you
actually reach for when the rack is taken is yours. An exercise's page (below)
has a **+** on every alternative, which makes it one of **your swaps** for that
exercise — up to five, best first — and the swap sheet lists them above
everything it works out for itself, the gym filter included. On the page they
can be moved up or taken off again; the planner's copy of the page also takes
any exercise typed in. They are stored on the account (`PUT /gym/swaps`, the
whole list, riding along on the block read), and written the way the stars
are: on the tap, one list at a time with the newest last, back to what the
server last confirmed if a write fails — `useWholeList`, which both hooks share.

### An exercise's page

Every exercise has a page, a tap away wherever the work happens: the names in a
day sheet, *How to, last time, best and swaps ›* under the log button on the
session screen, and every name in the planner's Library table. It says what
the exercise is a variation of, what it trains, what it needs — with what the
chosen gym lacks marked, and a line saying whether the gym can do it at all —
how its weight is logged, a few **how-to cues**, and then **last time** and the
**best** set, before your swaps and the alternatives. Each alternative opens its
own page, with a way back, so "what is a landmine press, and have I done it" is
answered without leaving the workout.

Last time and best come from the date-range read the logger already makes for
"last time" on a freestanding workout — the last 90 days of every session,
block or not, with the sets on — so the page costs no call of its own: opening
one asks for that read if nothing has yet, and it is held from then on. Best is the heaviest working set, more reps breaking a tie; on an
assisted exercise it is the one with the least help. The workout open on the
session screen is left out of both, since it is this time rather than last.
`recordOf` in `src/lib/records.ts` is the rule, and gymbro's export uses the
same comparison.

### How a weight is logged

A set is `weightKg` and `reps`, and always has been — but what the number
means depends on the exercise, and the library now says so (`load`):

| `load` | The weight is | Default for |
|---|---|---|
| `total` | everything moved: bar and plates, the stack, the one dumbbell held | everything else |
| `per-hand` | one of two dumbbells or handles | `Dumbbell` |
| `added` | on top of bodyweight — 0 is bodyweight alone | `Bodyweight` |
| `assisted` | the help a counterweight gives, so less is harder | — |

It is written on an exercise only where its category gets it wrong — a goblet
squat holds one dumbbell, an assisted pull-up is on a machine — and `loadOf` in
`src/lib/library.ts` reads it. `perSide: true` marks reps counted per side, as
on a split squat. The logger labels its weight stepper by it (*KG PER HAND*,
*ADDED KG*, *ASSIST KG*), and a set reads as what it was: *20 kg each ×
10/side*, *BW +10 kg × 8*, *30 kg assist × 6*. Nothing on the wire changed, so
every session already logged reads the same, only labelled.

### Correcting a set after the fact

**Tap a logged set to edit it.** The sheet has the logger's own steppers and
RPE slider, opens on the set as logged, and saves on one tap with **no
confirmation** — the old values are on screen as you change them, and nothing
derived is stored, so there is nothing to warn about. The set keeps its
position; it is a `PUT` on the set rather than a delete and a re-log, which
would move a corrected first set to the bottom.

**Deleting is two taps**: the × turns into a red *Delete* that has to be tapped
again, and disarms itself after three seconds. It was one tap before, which was
fine while a set could only be deleted seconds after it was logged; it is not
fine on a workout from three weeks ago.

**A submitted workout is edited on the same screen.** The day sheet offers
*Edit sets in this session* on any submitted session, in any block — correcting
what was logged does not change which block the next workout goes into, so
unlike Start it is not limited to the block being trained. The finish bar
becomes *Done editing*, and ⇄ is only ever the correction described above, so
the picker does not ask.

Volume, average RPE, the block map's ticks and gymbro's top-set chart are all
summed from the sets whenever they are read, so an edit needs no recalculation
anywhere: the screen recomputes locally on the tap, and leaving reloads
whichever list the session belongs to. The one thing deliberately *not*
revisited is a day's plan captured from its first workout — that became a plan
the moment it was captured, and a corrected set count three weeks later does
not rewrite it.

### The block list, and the one destructive button in the app

The Plan tab lists every block, newest first, marks the one being trained and
opens each into a sheet with three actions.

**Switch** is a `PUT /gym/mesocycles/current`. It exists because creating a
block already switched to it, so until there was a list to switch *from* there
was nothing to add — and a block you can see but cannot open is worse than one
you cannot see. Switching resets the displayed week to null so Today re-derives
it: week 4 of the block you left is not week 4 of this one.

**Copy** is not a route. `POST /gym/mesocycles` already takes a name, a week
count and the days, so copying is the client sending back the shape it is
looking at, and creating is also switching. Plans come with it — a copy that
kept the labels and dropped what each day prescribes would keep the least
interesting half. The sessions stay where they were logged. The app then stays on Plan rather than
jumping to Today, because a copy is almost always renamed straight afterwards
and the field to do it in is at the top of that screen.

**Delete cascades**, and it is the one call in this app that can destroy
training history. Everywhere else the API goes out of its way not to lose a
logged workout — re-logging a day files a second session rather than
overwriting the first. This is the deliberate exception, because refusing while
a block holds anything would make clearing a mis-created block a
session-by-session chore. There is no undo and no soft delete on the other end,
so the confirmation *is* the safety mechanism:

- two taps, the second a different button;
- the button names the count (`sessionCount` comes down with the list);
- and it stays **disabled until the volume is in hand**, so the confirmation
  can never understate what it is about to take. For the block being trained
  that is immediate — Today already holds its sessions — and for any block
  History has opened likewise. A block nothing has read is fetched through
  `GET /gym/workouts?mesoId=`, and a failed read leaves the button disabled,
  which is the right failure: a cascade should not be confirmable against a
  number nobody could read.

The list is its own hook rather than part of `useBlock`. That one reloads after
every submitted session and every back-out of the logging screen; sharing a
reload would put the list's cost on the app's hottest path for data no screen
there shows.

### Where the screens came from

The app is a build of a Claude Design handoff bundle
(`gym-session-logger-app/`, alongside this repo): HTML/CSS/JS prototypes plus
`DATA-MODEL.md` and `API-CHANGES.md`. `GymLog Graphite v2.dc.html` turn **2a**
is what is implemented here — the palette, radii, type ramp and step sizes in
`src/styles.css` are transcribed from it rather than approximated.

Two things in the prototype are deliberately *not* reproduced, because the
backend that was modelled after it cannot support them honestly:

- **Duration.** The prototype shows a per-session duration everywhere. The API
  stores no timestamp finer than the day, so there is nothing to show on a
  session opened tomorrow. History shows the session's **date** in its place,
  and neither the live session nor the "Workout logged" screen has a clock: a
  logbook is a record of what was lifted, and a stopwatch counting up beside it
  turns the rest between sets into something being measured.
- **Equipment on a logged exercise.** The API stores an entry's name — and, for
  a swap, the name it replaced — and no equipment, on purpose. The chip under an exercise name is a lookup into
  the shipped library, and reads `CUSTOM` for a name the user typed.

One screen exists that the prototype does not have: the **duplicate list** on
the day sheet. See below.

### The API, and the three behaviours built around

Everything but the exercise library comes from `func-nygdev-api`, documented in
`apifunctionapp/Gym/README.md` in the NygDevAzure repo. Three of its properties
shape the front end rather than just its request bodies:

**`alreadyRecorded` is success, not a failure.** Every write carries the count
the client believes the session holds — `expectedSetCount`, `expectedEntryCount`
— and applies only while that is still true. A request whose response was lost
and was retried comes back `200 {alreadyRecorded: true}` instead of logging the
set twice. `useSession` treats that as the success it is, which is what makes
"Log same again" safe to hammer on gym wifi. A `409 count_mismatch` is the
other outcome: nothing was written, the local copy is stale, and the hook
re-reads the workout and says so in a banner.

That guard is also what lets every write apply **locally first**. The row
appears on the tap rather than 300 ms later, and the only thing that makes that
safe rather than optimistic is the count the server checks.

It is also what makes a failed write worth **retrying rather than rolling
back**. A set that did not get through — no signal by the rack, a 503 — stays
on screen and is retried with backoff for about a minute while the session is
open, and the header reads "2 sets waiting to save" where "Saved 19:42" was.
Writes go out one at a time, in the order they were tapped, so the next set
waits behind the one being retried rather than overtaking it and meeting a
count one short. The banner, and the rollback, come only once the retries run
out or the session is closed with sets still waiting; Submit waits for writes in
flight and refuses while any are being retried.

A write that is **never answered** counts as one that did not get through.
`fetch` has no deadline of its own, and a connection that stalls rather than
drops can leave a request pending for minutes — which, with writes going out
one at a time, held every set tapped after it while the header still said
"Saved" from before and Submit spun. `GymApi` gives every request thirty
seconds — the API's own ten-second budget, plus room for a cold start — and one
that runs past them is a network failure like any other: retried, counted in
the header, and safe to retry for the same reason as the rest. So is a body
that stops arriving after its headers did, since the write it answers may well
have landed. And so is a **token that could not be renewed** for want of a
connection: an access token lasts about as long as a workout, so renewing one
with no signal is an ordinary way for a set to fail, and `getToken` reports it
as the network failure it is rather than as a broken sign-in.

**A cell can hold more than one session.** Sessions are keyed on the calendar
date, not on `(meso, week, dayIndex)`, so tapping Start on a day already logged
files a *second* session rather than overwriting the first — the API relaxed
the prototype's overwrite rule because losing a logged workout to a mistyped
tap is worse than showing two. The front end's half of that bargain is the day
sheet: the cell shows the most recent session, the others are listed under it,
and each carries a delete. Without that screen the relaxation would just be a
leak.

**The date comes from the phone.** `POST /gym/workouts` takes `date` as
`YYYY-MM-DD` in the *device's* timezone. The API runs in UTC and a 21:00
session in Oslo is already tomorrow there for half the year, so a server-derived
date would file evening workouts under the wrong day. `localDate()` in
`src/lib/format.ts` builds it from the local date parts and specifically not
from `toISOString()`, which is the same bug wearing a different hat.

### The exercise library is a blob, not a route

`GET /exercises` does not exist. The built-in library is identical for every
user and changes when the app ships, so it is a static file on the CDN —
`https://nygdevcdn.blob.core.windows.net/data/gym-exercises.json`, anonymous
read, cached for a day. The front end fetches it once with no token and no
function invocation; `gym/exercises.json` in NygDevAzure is the source and
`gym_exercise_library_url` the authority on the URL.

The fetch sends **no** `Authorization` header, deliberately: adding one would
turn a simple cross-origin GET into a preflight the blob endpoint has no CORS
rule for. If it fails anyway — offline, or a missing CORS rule, which fail
identically as a bare `TypeError` — `src/lib/library.ts` answers with a bundled
copy of the same file, `src/lib/exercises.json`, because a picker with nothing
in it would block logging entirely, and a swap sheet with nothing to suggest
would fail at exactly the moment the signal is worst. It is the whole file, byte
for byte, rather than a hand-kept subset: what an exercise needs, how its
weight is logged and how to do it are as useful offline as its name, and the
subset was the part that drifted. Editing `gym/exercises.json` means copying it
over this one too. Custom names are typed inline and post with the entry, so
nothing about a session depends on the library being reachable.

Exercises of your own that have been *described* in gymbro — see "Your own
exercises" under the planner — are merged into the library by `withCustom`
(`src/lib/library.ts`), so they get their equipment chip and their place in the
swap sheet like a shipped one. The logger reads them the first time a day sheet,
the session screen or the Plan tab opens, the same read-when-first-looked-at
rule as the other tabs; a day sheet is the step before Start, so they are
normally in hand by the time a session needs them. A failed read leaves the
shipped library as it was. Typing a name mid-session is unchanged and still a
complete answer.

### Day templates come from both places at once

A **template** is a named plan — Push, Lower · Squat — that the Plan tab drops into a
day of a block. There are two kinds and they arrive by different routes, which
is the whole design rather than an accident of history:

| | Built-in | Saved |
| --- | --- | --- |
| Where it lives | `gym-templates.json` on the CDN, beside the exercise library | `type = "template"` documents in `db/gym` |
| Id | `builtin_push` | `template_01k4…` |
| Costs | no token, no function call, no RU | a call and a few RU, on one screen |
| Editable | no — it ships with the app | yes: `POST`/`PUT`/`DELETE /gym/templates` |

The split falls out of who owns them. The built-in list is identical for every
user and changes when the app ships, so serving it per account would be a
function invocation and an RU spent handing back the same ten objects; the saved
ones are somebody's, so they cannot be a blob. `src/lib/templates.ts` fetches the
first, `GymApi.templates()` the second, and `useTemplates` hands the sheet both
lists separately — separately, because only one of them has a delete on its rows.

Unlike the exercise library, the CDN half has **no bundled fallback** and falls
back to an empty list. The difference is deliberate: a picker with no exercises
in it blocks logging, and logging happens in a basement with no signal, but
planning happens at a desk and a day with no template offered is still a day you
can plan by hand in the same sheet. A second copy of a shipped file that can
drift from the one on the CDN is the worse trade here.

**Applying a template is not an API call.** It assigns the day's `plan` in the
Plan tab's local draft, which then saves with the block through the PATCH that
was going to happen anyway — so a template is a *copy*, never a link. Nothing on
a block records which template filled a day, which is what makes renaming or
deleting one safe with no confirmation and no cascade: what is destroyed is the
shortcut, never a plan or a workout. It also means applying one is undone by
leaving the Plan tab without saving, the same as every other edit on that screen.

Saving works the other way round: the sheet captures the day as it stands, named
after the day by default. Typing a name you already have turns Save into
`Replace “…”`, so re-saving a template keeps its id instead of filing a
near-duplicate beside it. That is the *client's* reading — the API allows two
templates to share a name, because the id is the identity.

### Two registrations, and which is which

The same GUID means different things in different fields, so this is the thing
to get straight before touching the portal.

| | Front end (this app) | API (`func-nygdev-api`) |
| --- | --- | --- |
| Registration | **GymLog**, `f6922f08-…` | its own, eventually |
| Platform | Single-page application | — |
| Role in the token | `appid` / `azp` — who *obtained* it | `aud` — who it is *for* |
| Secret | none, and must not have one | — |

The app signs in **as** GymLog and asks for a scope whose audience the function
app accepts. Easy Auth checks both halves: `allowed_audiences` is who the token
was minted for, `allowed_applications` is who obtained it.

> **As applied today, both halves are GymLog.**
> `terraform/consumption.tf` in NygDevAzure points `client_id` and
> `allowed_audiences` at `var.gymlog_client_id`, from when GymLog was going to
> be both. So `API_SCOPE` in `src/lib/config.ts` asks GymLog for a scope on
> GymLog. Once a separate API registration exists, those two terraform fields
> name it instead, `allowed_applications` stays as it is, and the only change
> here is the scope string.

### The one value that has to be created by hand

`API_SCOPE` in `src/lib/config.ts` defaults to
`api://f6922f08-…/user_impersonation`. **The scope name has to exist on the
registration's *Expose an API* blade and match this string exactly.** Nothing
in this repo can create it — neither registration is managed by terraform,
because that would mean granting the apply workflow Microsoft Graph application
permissions.

`VITE_GYM_API_SCOPE` overrides it at build time, so a different scope name (or
a separate API registration later) is an environment change rather than a code
change. `VITE_GYM_API_BASE` and `VITE_GYM_LIBRARY_URL` exist for the same
reason. Getting the scope wrong surfaces as **`AADSTS650053`** on the sign-in
screen, with the fix printed next to it.

### Portal setup

On **GymLog**, once:

1. **Authentication → Add a platform → Single-page application.**
2. Redirect URIs: **two per origin** — `https://gym.nygard.dev/auth.html` and
   `https://gym.nygard.dev/`, and the same pair for the Static Web App's own
   hostname. `/auth.html` is what MSAL actually sends as `redirect_uri`; the
   root is where sign-out lands, and Entra validates that against the same
   reply-URL list. Both are matched as strings, and a slash that disagrees is
   `AADSTS50011`. The `gymlog_spa_redirect_uri` terraform output prints every
   one of them — including gymbro.nygard.dev's, which signs in as this same
   registration.
3. Leave it with no client secret. The SPA platform means authorization code
   with PKCE, and a SPA that sends a secret is a SPA that has leaked one.
4. **Expose an API → Add a scope**, named to match `API_SCOPE` above.

The SPA platform is the load-bearing choice. Registering the same URI under
**Web** looks identical in the portal and fails at sign-in with
`AADSTS9002326`, because a Web redirect URI makes Entra treat the caller as a
confidential client and demand the secret a browser cannot keep.

### The build, and working on it locally

React 19, TypeScript 7 and Vite 8. `@azure/msal-browser` 5 is the only runtime
dependency with logic in it; `@fontsource/space-grotesk` and
`@fontsource/jetbrains-mono` are the two typefaces the design specifies, self-
hosted rather than pulled from Google Fonts so the CSP still names no
third-party origin.

```sh
cd sites/gym
npm install       # the newest of everything; no lock file is kept
npm update        # later, to move an existing node_modules forward
npm run dev       # Vite dev server on http://localhost:5173
npm run typecheck # tsc alone, without producing a bundle
npm run build     # tsc --build, then vite build, into dist/
npm run preview   # serve the built dist/ over HTTP
```

| Path | What it holds |
| --- | --- |
| `index.html` | The shell. One `<div id="root">`, the module script Vite rewrites at build time, and the `viewport-fit=cover` that makes `env(safe-area-inset-*)` report real numbers |
| `auth.html` | MSAL's redirect URI. Loads `src/auth.ts` and nothing else — every sign-in and renewal comes back from Entra through it before the app loads, so the app stays off it |
| `src/lib/` | No React: the typed API client and its wire types, the block/session maths (targets, swaps) and the local session totals, formatting, the steps and bounds a set is composed from, the exercise library and its swap suggestions, the built-in day templates, the identity config and MSAL instance, the renewal-redirect guard, the AADSTS error map, the call that wakes the API, the held copy of the current block, the themes |
| `src/hooks/` | `useAuth` (all MSAL interaction), `useResource` (one API read with its loading/error state, shared by `useBlock` and `useBlocks`), `useSession` (the guarded writes), `useHistory` (another block's sessions, read when it is opened), `useLastSets`, `useTemplates` (the two template lists and their writes), `useCustomExercises` (your own exercises, merged into the library), `useFavorites` (the starred and recently used exercises, and the context the pickers read them from), `useDialog` (Escape, focus and the Tab trap for every sheet), `useReturn` (reading again on coming back to the app), `useUpdateCheck`, `useDragReorder`, `useLibrary`, `useTheme` |
| `src/screens/` | Intro, Today, Plan, History, Session, Done |
| `src/components/` | The tab bar, the masthead (and its theme switch), the bottom sheets — day, block, day plan, templates, exercise picker (add and swap), set editor, finish — the stepper, the drag handle, the intro's effort graph, the banner, the sign-in gate |
| `public/` | Copied to the deployed root untouched: favicons, the web manifest, `404.html` and its stylesheet, and `staticwebapp.config.json` |
| `dist/` | Build output. Gitignored; produced in CI and uploaded as-is |

`npm run build` runs `tsc --build` before Vite, so a type error fails the
deploy rather than reaching the browser. The compiler options are strict, and
deliberately include `noUncheckedIndexedAccess` and
`exactOptionalPropertyTypes` — the first is what forces every array index off
the API's arrays to be checked, which is most of what this app does.

Two build settings are there for what ships rather than for what compiles.
`node_modules` is split in two: whatever `auth.html` reaches becomes the
`bridge` chunk (~125 kB), and the rest — React, and the MSAL the app alone
uses — becomes `vendor` (~380 kB). So an app edit reships ~120 kB instead of
invalidating either, and every return from Entra downloads the bridge rather
than all of React before the app starts. Left unassigned those shared modules fold back into `vendor`,
which is why `manualChunks` names the chunk rather than returning `undefined`.
And `/assets/*` is served `immutable` for a year from
`staticwebapp.config.json`, which is safe because every file under it is
content-hashed. `index.html` and `auth.html` are `no-cache` for the same
reason — they are the files that name the hashes. The icons, `favicon.ico` and
the logger's `manifest.webmanifest` sit in between: unhashed, because the
manifest and the `<link>` tags name them by path, and cached for a week rather
than the platform's `max-age=30, must-revalidate`, because they change only
with a redesign and an installed app otherwise revalidates every one of them on
open.

That covers a page load, not an installed app that is resumed rather than
reloaded, which can run the build it started with for days. gym.nygard.dev has
no service worker to notice, so `useUpdateCheck` asks: every ten minutes while
visible, and on returning to the foreground once ten have passed, it fetches
`/index.html` with `no-store` and compares its hashed entry script to the one
running. A difference shows an *Update available* banner with a **Reload**
button. It never reloads by itself, and stays silent offline and in `vite dev`.
It is also why `connect-src` names `'self'`. Without it the browser refuses the
fetch, and a check that is silent when it fails looks exactly like one that
found nothing new.

**What is on screen goes stale the same way**, so `useReturn` reads it again on
coming back after five minutes or more away — in the planner too, except over
an unsaved draft. More than the screen depends on it: the stars, the swaps and
the gyms are saved as whole lists, so adding one to this morning's copy would
take back whatever was added on the other device since. It wakes the API before
it reads, and while there is no connection it does nothing at all; the read is
still owed, and happens when the phone comes back online.

**Neither `npm run dev` nor `npm run preview` carries the CSP.** Those headers
come from `staticwebapp.config.json`, and only Azure reads that file — Vite
serves `dist/` without them, and the dev server additionally injects inline
scripts for hot reload that the policy would reject. Checking a change against
the real policy means serving `dist/` with those headers attached.

### MSAL is bundled, not loaded from a CDN

`script-src 'self'` blocks a CDN `<script>` outright, so `@azure/msal-browser`
has to be served same-origin. Before the React rewrite that meant committing
the UMD build under `sites/gym/vendor/` and keeping its version and digest in a
table by hand. It now comes from npm — the newest release, at every build —
and Vite emits it inside the same hashed, same-origin bundle as the rest of the
app.

npm checks each download against the digest the registry publishes for it, so
what ships is what was published under that version. What the repo no longer
holds is a record of *which* version that was: with no lock file, a new MSAL
release, a major included, ships with the next build without passing through a
pull request. That is the price of floating (see [Deployment](#deployment)),
paid knowingly. Loosening the policy to admit a CDN is still the thing not to do
— it would mean trusting a third-party origin with script execution on the one
page in this repo that handles access tokens.

The fonts are the same argument in a smaller key. Google Fonts would cost two
more origins in `style-src` and `font-src`; `@fontsource` costs a handful of
woff2 files served from `'self'`, on a page that has to work on gym wifi
anyway. `styles.css` imports the **latin** subsets only — the app is English,
and the full imports shipped 60 font files where 14 are ever asked for.

`skip_app_build: true` stays in the deploy workflow, and matters for a
different reason. The workflow builds on the Node it chooses, then uploads
`sites/gym/dist` exactly as built; letting Azure's Oryx builder run instead
would put a second toolchain, one the workflow does not choose, in charge of
what ships.

MSAL's majors now arrive on their own, so its changelog is the first thing to
read when a build starts failing. Its breaking changes are usually in the
configuration object — v5 moved `navigateToLoginRequestUrl` out of the config
and onto `handleRedirectPromise`, and dropped `storeAuthStateInCookie`
entirely. Under TypeScript those surface as build errors, which fail the deploy
and leave the live site as it was — a real improvement on the pre-build
behaviour, where the same change was a silently ignored property and a sign-in
that failed at runtime.

### Where this site's CSP differs from the other two

| Header | Here | Elsewhere | Why |
| --- | --- | --- | --- |
| `connect-src` | `'self'`, `login.microsoftonline.com`, `func-nygdev-api.azurewebsites.net`, `nygdevcdn.blob.core.windows.net` | the blob endpoint | The update check, sign-in, the API, and the two CDN files — the exercise library and the built-in day templates. This origin and three others, and no more; an exfiltration path would have to change this file to exist. |
| `frame-src` | `'self'`, `login.microsoftonline.com` | absent | MSAL's hidden-iframe path for silent renewal, and it takes both. The frame navigates to Entra first, then Entra redirects it to the redirect URI — which since v5 is this origin's own `/auth.html`. `frame-src` is checked on every navigation the frame makes, not just the first, so Entra on its own gets as far as the authorize call and then blocks the response on the way back. **`getToken` no longer takes that path** (see below), so these two directives are now belt-and-braces rather than load-bearing — kept because they cost nothing and are the difference between a working fallback and a nameless timeout if one is ever wanted again. |
| `frame-ancestors` | `'none'`, but `'self'` on `/auth.html` | `'none'` | The other half of that iframe, and the same note applies. Entra redirects it back to the redirect URI, and a blanket `'none'` — with `X-Frame-Options: DENY` alongside it — blocks that even same-origin, which is the same nameless timeout. Relaxed on the bridge page only; the app itself stays unframeable. |
| `font-src` | `'self'` | absent | The two self-hosted typefaces. `default-src 'none'` means an unlisted `font-src` is `none`, and the app would silently fall back to system fonts. |
| `Cross-Origin-Opener-Policy` | `same-origin-allow-popups` | `same-origin` | `same-origin` severs the handle between opener and popup. The app signs in by redirect, so this is not load-bearing today — it is what keeps a popup flow from being a trap if one is ever added. |

The API's CORS list has to agree with the origin, and that list lives in
terraform (`site_config.cors` in `terraform/consumption.tf`) rather than in the
function code — the platform stamps the header and the function never sees the
preflight. Both `https://gym.nygard.dev` and the Static Web App's own hostname
are on it.

`style-src` is plain `'self'` here, where the other two sites need
`'unsafe-inline'` for their inlined `<style>` block. Vite emits the stylesheet
as a hashed same-origin file, and `404.html` links `404.css` rather than
carrying its own. The handful of inline `style` attributes in the app are
attributes, not blocks, and CSP does not govern them without
`style-src-attr` — MSAL's hidden renewal iframe would rely on the same thing,
since it sets `element.style.visibility` through the CSSOM.

`Cross-Origin-Embedder-Policy` is **omitted** here, where the other two sites
set `credentialless`. It buys this page nothing — there is no
`SharedArrayBuffer` and no cross-origin isolation to earn — and it would cost
the same fallback the `frame-src` row keeps: `credentialless` strips cookies
from the sign-in iframe, so silent renewal through it could not work even
where the browser allows the cookie.

### When sign-in fails

`SignInGate` pulls the `AADSTS` code out of the error and shows it on its own
line, with the fix for the ones that mean something specific about this setup.
The `ERROR_FIXES` table in `src/lib/errors.ts` is that list; the codes worth
knowing on sight are `AADSTS50011` (redirect URI not registered),
`AADSTS9002326` (registered under Web instead of SPA) and `AADSTS650053` (the
scope does not exist on the registration — see above).

### Silent renewal, and why this app never uses the iframe

Entra caps a SPA's refresh token at **24 hours** and will not extend it. Inside
that window renewal is a POST to the token endpoint — no frames, no cookies,
works everywhere. Outside it there is nothing left to redeem, and MSAL's default
is to fall back to a hidden iframe, which needs a third-party cookie for
`login.microsoftonline.com`. A logbook is opened at the gym and then not again
until the next session, so **the 24 hours are up almost every time**: the
fallback is not an edge case here, it is the ordinary path.

Where the browser blocks that cookie, Entra renders a sign-in page inside the
hidden frame instead of redirecting it home, nothing ever reaches `/auth.html`,
and the renewal dies on MSAL's ten-second clock with `timed_out`. No header in
`staticwebapp.config.json` and no code here can hand that frame a cookie the
browser has decided not to send — the `frame-src`/`frame-ancestors` pair above
is necessary for the iframe and nowhere near sufficient. Ten seconds of a blank
app, then a banner, is the worst version of a failure that was knowable at once.

**And it is knowable at once.** Entra states the refresh token's 24-hour cap on
the wire as `refresh_token_expires_in`; MSAL stores it on the cache entry, and
`RefreshTokenClient` compares it *before opening a frame or sending a request*.
Nothing has to be measured or remembered — the expiry is already written down.
So `getToken` passes
`CacheLookupPolicy.AccessTokenAndRefreshToken`, which is cache and refresh token
only. A session with nothing left to redeem fails in microseconds instead of ten
seconds, and **the iframe is never opened at all** — on any browser, whatever
its cookie policy.

What that failure turns into is a trip to Entra, which is the renewal moved
somewhere it works: at `login.microsoftonline.com` the session cookie is
first-party during a top-level navigation, so an account still signed in comes
back without being shown anything, with a fresh token and a fresh refresh token.
A relog, taken before the user has waited for one.

**And it is taken early, when there is a quiet moment for it.** The trip takes
the page with it, so a set logged at the 24-hour mark was lost on the way out —
and for anyone who trains at about the same time each day, that mark falls
halfway through the next workout. So while the page is loading, and on coming
back to the app with nothing open, a session with less than three hours left
goes to Entra then rather than waiting for the end. That is MSAL's own
`refreshTokenExpirationOffsetSeconds`, set on those requests and no others.
Mid-workout nothing moves before it has to.

| Failure | What it means | What `getToken` does |
| --- | --- | --- |
| `InteractionRequiredAuthError` | usually `refresh_token_expired` or `no_tokens_found` — a session left overnight. Also Entra wanting consent, MFA or Conditional Access | `acquireTokenRedirect` for the signed-in account |
| `invalid_grant` | the refresh token was rejected rather than expired: a password change, a revoked session, a new policy. Not an `InteractionRequiredAuthError`, because the token endpoint answered | the same redirect, which is what sorts out whether it can still be silent |
| no connection — `post_request_failed`, `no_network_connectivity`, or either of the above while the browser is offline | nothing about the session: Entra was never asked | a `NetworkError`, so a set being logged waits and is retried. Never the redirect, which offline would leave the app for the browser's own error page |
| anything else | a server error, a misconfiguration | the banner, with the `AADSTS` fix where there is one |

`claimRenewalRedirect` in `src/lib/renewal.ts` keeps that from becoming a page
that bounces to Entra and back on a loop under a thumb halfway through logging a
set. It allows **one** automatic redirect per five minutes, kept in
`sessionStorage` so the guard survives the trip to Entra and back. A chain that
ends in a token hands the attempt back; a chain that comes back and fails
identically does not get a second one, and falls to the *Sign in again* button
in the banner — `reauthenticate`, which is the same `acquireTokenRedirect` taken
deliberately. It is not a sign out, because the session is not what broke.

`timed_out` is therefore a message this app should no longer be able to produce.
Its entry in `ERROR_FIXES` stays, and now says so: seeing it means the bundle
being run is older than this change.

The banner shows that failure **ahead of** the read failures rather than behind
them. Every hook asks for a token before it reads, so a token layer that is
down surfaces as three or four API errors that each say less than the one
underneath them. `getToken` clears the recorded failure the moment a token
comes back, which is what stops it masking something unrelated later.

An API failure is a different banner, and it prints the API's own `message`
unedited: those messages are written to be shown or logged as-is, and they name
the field, what arrived and what was expected.

Two console messages from the renewal iframe are worth recognising, and both
now say something about *which build* is running, since the current one never
opens that frame.

`Feature Policy: Skipping unsupported feature name "local-network-access"`,
pointing into the vendor chunk, is MSAL's and not this app's:
`createHiddenIframe` sets `allow="local-network-access *"` on the frame it
creates, and Firefox does not implement that feature name, so it skips it and
says so. No header in `staticwebapp.config.json` produces it and none
suppresses it, and it changes nothing about the renewal.

`Content-Security-Policy: ... blocked the loading of a resource (frame-src) at
https://gym.nygard.dev/auth.html#code=...` is not harmless, and it says the
*deployed* policy is older than this repository's. Read the directive the
browser quotes back: a `frame-src` naming only `login.microsoftonline.com` is
the policy from before `'self'` was added, and the renewal dies on its last
step — the code comes back from Entra and the frame is not allowed to land on
the bridge page that would broadcast it. A header change ships with the push to
`master` that carries it, so this is a deploy that failed or never ran — and
the same applies to gymbro.nygard.dev, which carries the same two directives.
Check what is actually live rather than reading the file:

```sh
curl -sSI https://gym.nygard.dev/ | grep -i content-security-policy
```

### Tokens, storage, and what is on screen

MSAL caches in **`localStorage`** here. The token inspector this app replaced
chose `sessionStorage` for a good reason — it existed to *display* credentials,
so leaving them on disk was the cost rather than the point — and that reason no
longer applies: this is a logbook opened between sets on a phone that
backgrounds the tab, and a cache that dies with the tab means a redirect to
Entra in the middle of a workout. No token is rendered anywhere.

MSAL's logger stays **silenced**. Its verbose levels print tokens, and a token
in a console someone screen-shares from a gym floor is a token leaked to
everyone watching.

Everything the API returns reaches the DOM as JSX text, which React escapes —
never through `dangerouslySetInnerHTML`, which is not used anywhere in this
app. Exercise names are user input by design (a custom name is whatever its
owner typed), so they are rendered as data rather than markup.

**The user is the token.** No route, query string or body in this app carries a
user id; the Entra object id off the validated principal is the Cosmos
partition key, and it is the only thing that decides whose log you are reading.

## gymbro.nygard.dev and the planner

The desktop half of the same training log. GymLog is a phone app built around a
thumb and one tap per set; gymbro is the screen where the block those sets go
into gets written, and where what came back off it can be read at more than one
number at a time.

There is no second store, no second API and no second account. It signs in as
the **same GymLog registration** — Easy Auth on `func-nygdev-api` checks the
`appid` claim and turns away a token minted by any other client, so a planner
with a registration of its own would be answered with a 403 rather than a
missing feature. What it edits is the same mesocycle document the phone opens.

Four views, from `Gymbro Desktop.dc.html`:

| View | What it is |
| --- | --- |
| **Dashboard** | The block from above: progress, the block map week by week, sets and volume logged, the reps-in-tank ramp, what is up next, and the last five sessions |
| **Block** | The builder. Name, 3–8 weeks, 2–6 days, and the plan on each day — reorderable by dragging, fillable from day templates — with sets-per-muscle-group and the ramp updating beside it as the cards change. Copy a block to a new one, or delete it |
| **Library** | Every exercise the planner can reach, with how many sets of the selected block each one accounts for |
| **Analytics** | One lift at a time: the top set of every session in the block, charted, with the sessions under it |

### The block list selects; it does not switch

Clicking a block in the sidebar **selects** it. Switching is a write —
`PUT /gym/mesocycles/current` — and it changes what the phone opens on, which is
not what clicking a row in a list should mean. Every view reads the selected
block, so a finished block can be read and a future one written without
disturbing the one being trained. The Block view carries the explicit **Train
this block** button for when moving the phone is what you meant.

**New block** is the one place that is unavoidably both.
`POST /gym/mesocycles` creates and switches in the same transaction — creating
*is* switching on this API — so the planner says so in a banner rather than
letting the phone quietly move under you, and the banner carries **Undo: keep
training …**, which switches the phone back to the block it was on. Copying a
block does the same.

### Planning parity with the logger

gymbro is the preferred place to plan, so anything the logger's Plan tab can do
to a block the Block view can too: name it, resize it, name and plan each day,
reorder a day's exercises by dragging (order is what a started session opens
with), fill a day from a saved or built-in template and save a day as one
(`GET/POST/PUT/DELETE /gym/templates`, the same list the phone reads), copy a
block's shape to a new one, make it the current block, and delete it.

The deletes share the logger's rule: a block takes every session logged in it,
so the confirmation names the session count and volume, and stays disabled until
the block's sessions have been read — it never understates.

Neither app blocks Save on a day with no exercises. A fresh block starts with
every day empty, so refusing would make an incremental plan unsavable until the
last day was filled — and, on the phone, the very first block uncreatable. Both
say which days are empty instead, in the same words.

Exercises are still stored by name in every plan and session. What gymbro adds
is a place to *describe* one of your own — see "Your own exercises" below.

### One read, and one more for the chart

The planner opens on `GET /gym/mesocycles` alone. That call already carries
every block in full — weeks, days, and the plan hanging off each day — plus
`isCurrent`, so `GET /gym/mesocycles/current` would be the current block a
second time. Sessions are read per block, when a block is looked at, and then
held: they come from a phone that is not being used while a plan is being
written at a desk. Coming back to the tab reads the list again (`useReturn`,
shared with the logger), and a block whose session count has changed is read
again with it.

Analytics needs one thing more, and asks for it in one call. Nothing on a
session's totals says which exercise the volume came from, so a chart of one
lift over a block needs the sets themselves — `GET
/gym/workouts?mesoId=…&include=entries`, which is the block list it already
reads with the entries left on it.

That parameter costs the API nothing to honour. The route reads `c.entries`
whichever way it is called, because volume and average RPE are derived rather
than stored and deriving them means walking every set; `include` only decides
whether they are dropped on the way out. This view used to open each session
individually instead — up to forty-eight round trips, six at a time, with the
count on screen while it ran, and forty-eight point reads for sets the block's
own query had already read.

It is still a view you navigate to rather than a panel on the Dashboard, and
the answers are still held for the rest of the sign-in — but what is being put
off is now one call rather than forty-eight, and there is no progress to report
while it runs.

What it charts is the **heaviest set actually logged** — `95 kg × 3` — not an
estimated one-rep max. A number nobody has put on a bar is a poor thing to plan
the next session against.

### The coaching export

Analytics can hand the selected block to a coach — a person or an AI model — as
one Markdown document: **Copy** for pasting into a chat, **Download** for a `.md`
file. It is the block as saved, its weekly targets, the plan, a top-set table
per lift, working sets per muscle group per week, and then every session, set by
set, oldest first, with drafts marked as in progress. `src/lib/coaching.ts`
writes it from what Analytics already read; nothing new is fetched and nothing
leaves the browser until somebody pastes it.

Markdown rather than JSON or CSV because a conversation is where it goes: it is
what a language model reads most fluently and what the person sending it can
read and edit first. And it opens by **explaining its own conventions**, because
they are this app's and nobody could guess them — that RPE 5 and 5.5 are
warm-ups and count toward nothing, that a plan prescribes sets and never a
weight, that intensity is a reps-in-reserve target tightening week by week, that
the last week is a deload at half the sets rounded up, that a barbell weight
includes the 20 kg bar, and what each exercise's weight means — per hand,
added to bodyweight or assistance, from the library's `load`, written beside
the exercise wherever it is not the whole weight moved. A model told none of
that reads a warm-up as a bad set, the rest week as a collapse, a dumbbell
press as half the lift and an assisted pull-up getting easier as progress. Every target in it comes from the same functions the
phone used — `repsInTank`, `rpeForTank`, `targetsFor`, `setsForWeek`,
`isWarmUpRpe` — so the export cannot state a target the phone did not show.

Three things in it are shaped by how a reader would otherwise misread a block:

- **Comparisons are like with like.** The progress table's *Change* compares
  the top set of the same exercise on the same plan day — D1's bench against
  D1's bench, first week against latest — never D1 against D2 in the same
  week, which would compare two slots of the week and call the difference
  progress. It is a weight delta with the reps of both top sets beside it, and
  an exercise on two plan days gets a line per day. Every top set and every
  session is labelled `Wk2 D1` as well as dated, because two sessions can
  share a date and a date alone cannot tell them apart.
- **Volume agrees with the stated convention.** The export sums weight × reps
  itself, counts a per-hand set for both hands, and leaves assisted sets out —
  their number is help, not load. The API's `volumeKg` counts the weight as
  logged, and the document says so, so the two numbers can be reconciled
  rather than puzzled over. A top set on an assisted exercise is the one with
  the least help, and the progress table's change reads accordingly.
- **Planned sits beside logged.** The sets-per-group table reads
  `logged / planned` per week, with the deload's halving applied to the planned
  side, and the note under it says what a full training week prescribes and
  where that falls against the planner's 10–20 guide — fewer, more or none —
  as the plan's choice rather than a shortfall. A workout started and never
  lifted is one line, not a plan read out with "nothing logged" after each
  exercise.

It ends with *Goals and context*, because the most useful things a coach needs —
what the block is for, what hurts — are not in the log. The section opens on
the **lifter's profile** when there is one: experience, bodyweight, goal and
injuries, four optional fields edited from a modal beside the export's buttons
and stored on the account (`PUT /gym/profile`, riding along on
`GET /gym/mesocycles` with the favourites). With no profile saved the section
is the placeholder it always was, which is how the person exporting it is
reminded to say them.

### The domain layer is shared, and the design is not

`sites/gymbro/src/lib/gym.ts` re-exports the logger's `lib/` and a handful of its
hooks through a `@gym` alias declared in both `vite.config.ts` and
`tsconfig.app.json`. The wire types, the block maths (`repsInTank`,
`setsForWeek`, `isRestWeek`, `progressOf`), the formatting, the `GymApi` client,
the AADSTS error map, `useAuth`, `useResource`, `useHistory` (a block's
sessions, read once and held), `useLibrary`, `useTemplates`, `useDragReorder`,
`useDialog` (Escape for the top modal only, focus in and back, Tab kept inside),
`useReturn`, `useCustomExercises`, `useFavorites` and `useTheme` all live once,
in `sites/gym/src`.

That is the point of `lib/types.ts` being written as a transcription of the API
rather than as what the screens want: a route that changes shape becomes a type
error. Two copies of it would make that a type error in one app and a wrong
value in the other. It also means a change to the logger's domain layer is
type-checked by **both** builds — `npm run build` in `sites/gymbro` compiles
`sites/gym/src` as well.

Nothing that draws is shared. The two apps share a contract, not a design, and a
component from the logger would be a phone layout inside a desktop one.
`src/auth.ts` is duplicated for the opposite reason: it is a build entry, and
what matters about it is that nothing else ends up on that page.

Themes sit on the shared side of that line. `lib/theme.ts` and `useTheme` are
the logger's and are read through the alias, so both sites offer the same three
— Cobalt, Graphite and Orchis — under the same storage key and the same
`data-theme` attribute. What each theme *looks like* is not shared: the token
blocks are transcribed into each stylesheet separately, because the two token
sets differ (the planner has a rail and a hairline the phone has no use for).
The picker here is three chips in the rail's foot, above the note about the
phone — this site has no wordmark at the top right to make the switch.

### Muscle groups come from the library

The API stores an exercise as a name. Grouping is a planning question — it is
what makes "eleven sets of chest this week" answerable — and it used to live
only here, as a map in `src/lib/groups.ts` from the shipped twenty names to
seven groups. The library blob now carries `group` on every exercise, beside
the finer `muscles` the logger ranks swap suggestions by; `groupOf` reads the
group from there, so a variation such as `Preacher Curl` counts toward arms
without this site having heard of it. The old map stays as the fallback for a
library cached from before the field existed. The planner's tally stays on the
eight groups rather than moving to muscles — "sets of arms" is the question a
block is planned against, and a compound lift split across three muscles would
count each set three times.

Nothing on the wire carries a group either way. A name neither source knows
reads as `—` and counts toward nothing, which is deliberate: a wrong group would
silently skew the one panel that exists to be trusted.

A variation is charted as its own lift in Analytics, by the same reasoning the
logger tracks it separately: its loads are not the bar's loads.

### Your own exercises

The built-in library is a static blob because it is identical for every
account. An exercise of your own is not, so it is a record on your account —
`/gym/exercises`, stored beside the saved day templates — described in the
library's own terms: equipment, the muscle group it is planned against, up to
three muscles it trains, and the family it belongs to. `withCustom` merges the
records into the library both sites read, so the tally above, the picker and
the phone's swap sheet treat a described exercise exactly like a shipped one.

They are made in the **Library** view, under *Your exercises*. Group and muscles
are chips rather than text, because the tally and the swap sheet match them by
spelling; equipment and the family are typed with suggestions, since a
kettlebell is a reasonable thing to own that the library has never listed.

The rest of the library's terms are there too, all optional: the movement
**pattern**, what it **needs** — ticked from the library's kit so a gym's ticks
match it, with room for kit the list has never heard of, which then turns up in
every gym's list under *Your own* — how its **weight is logged** and whether
reps are **per side**, up to six **alternatives**, best first, and up to six
**how-to cues**, one a line. Saving an edit sends every field, because the API
replaces a description whole: a field the form left out would be a field the
edit cleared. An exercise that needs no kit at all is left with nothing ticked;
the API keeps an empty list as no list, and either way it shows at every gym.

**A record describes a name; nothing points at it.** Plans and sessions store
exercises by name and still do. So describing a name that is already in fifty
sessions describes all fifty, and deleting the description leaves every one of
them as it was — the name simply reads as undescribed again. That is also why
**the name cannot change**: the API derives the record's id from it, refuses a
second record with the same name ignoring case and spacing, and refuses a PUT
that tries to rename. A different name is a different exercise.

Typing a name into a picker still works and still needs nothing else. A name
some plan uses that nothing describes shows in the Library table as `CUSTOM`
with **Describe** beside it; the picker in the builder offers names from every
block's plans, not only the selected one, so last block's typed name is picked
rather than retyped and misspelled into a second history.

The groups are the eight the tally counts, Core among them, so abs work is
planned and counted like anything else. An exercise for something none of them
covers can still be described, with its equipment and family, but it counts
toward no group.

### Gyms and exercise pages in the Library

The Library view is also where the gyms are kept on a big screen. A row of
chips over the table — *Anywhere* and each gym — filters it to what the gym can
do, as the phone's picker does, with a line saying how many it left out and a
way to show them; a search is never filtered, and marks what it finds that the
gym cannot do instead. **Edit gyms** opens the same list the phone's Plan tab
edits, one gym at a time. Which gym the table is filtered to is this browser's,
as on the phone.

Every name in the table opens the exercise's page: the phone's page, with the
room a desk has for curating your swaps — reordering them, and adding any
exercise by name rather than only the ones suggested. Last time and best here
reach back a year, because they come from the read the *Outside a block* views
already make — every workout of the last year, block or not, with the sets on —
taken the first time a page opens and held from then on.

### Favourites and recently used

Both pickers — the phone's and the builder's — open on **your own picks**
before the alphabet: the exercises you starred, then the ones your last few
finished workouts lifted, then everything else. A search has no sections, so
the starred matches go first instead. A swap on the phone keeps its
suggestions first, because they answer the question being asked, and the
favourites that fit come after them.

Every row in both pickers and in the Library table has a star, so curating is
one tap from wherever an exercise turns up. The Library view is where the list
is tidied: a *Favorites* filter, and **Star the N this block plans**, which is
most of a useful list in one click since the plan is what gets trained. A
favourite is a name, built-in or your own, typed or described — the same as
every other reference to an exercise — so it covers the whole history.

Neither list costs a call. They live on a document of their own on the API
(`preferences_{objectId}`) and ride along on the block read each app already
makes: `/gym/mesocycles/current` for the phone, `/gym/mesocycles` here.
Starring is `PUT /gym/favorites` with the whole list; `useFavorites` changes
the star on the tap, sends one list at a time with the newest last so a slow
request cannot undo a later star, and goes back to the last list the server
confirmed if one fails. On the phone the pickers reach it through
`FavoritesContext`, because they open from four places under screens that have
no use for the list themselves.

**Recent is written by Submit, not by the set-tap.** The set-tap is the one hot
path and stays a single patch; "recent" only needs to be as fresh as the last
finished workout. It is the exercises that workout actually lifted, most recent
first, twenty at most, across every block — so a new block opens with the last
one's exercises at hand. It starts filling from the first workout submitted
after it shipped. On the phone, finishing a workout reloads the block, which is
what brings the new list in; here it is as fresh as the last time the block
list was read.

### Build

Same toolchain as the logger — React 19, TypeScript 7, Vite 8, MSAL 5, the two
self-hosted typefaces.

```sh
cd sites/gym && npm install    # the logger's tree, and not optional — see below
cd ../gymbro && npm install    # the newest of everything, as in the logger
npm run dev       # Vite dev server on http://localhost:5174
npm run typecheck # tsc alone, this app and the logger's lib/ with it
npm run build     # tsc --build, then vite build, into dist/
```

**`sites/gym/node_modules` has to exist for this build**, which is easy to miss
because on a machine where the logger has ever been worked on it already does.
`@gym/*` resolves to files under `sites/gym/src`, and those files import `react`
and `@azure/msal-browser` by bare specifier. Bare specifiers resolve by walking
up from the *importing file*, so `sites/gym/src/hooks/useAuth.ts` looks in
`sites/gym/node_modules` and never in `sites/gymbro/node_modules` — this app
declaring the same dependencies does not reach them. From an empty checkout the
build fails with `TS2307: Cannot find module 'react'` against paths under
`../gym/src`, plus a spray of `TS7006` and `TS2322` that are the same failure
downstream rather than real type errors. `deploy-gymbro.yml` installs both trees
for that reason.

Three things differ from `sites/gym`:

- **`resolve.alias` points outside the project root**, so `server.fs.allow`
  admits the parent directory. Only the dev server needs that; Rollup reads from
  disk directly at build time.
- **`server.port` is 5174**, so both dev servers can run at once.
- **`resolve.dedupe` names `react`, `react-dom` and `@azure/msal-browser`**,
  which is the other half of the bare-specifier problem above. Installing both
  trees is what makes the logger's imports *resolve*; deduping is what stops
  both copies being *bundled*. Without it the two halves of the app hold
  different React instances and the page dies at mount with `Cannot read
  properties of null (reading 'useState')` from inside the vendor chunk —
  hooks dispatch through a module-level current-dispatcher that only the
  rendering copy sets, so a component from the other copy reads null. The error
  names neither React nor the duplication. Two MSAL copies would be the same
  shape of bug one layer down: the memoisation in `@gym/lib/msal` is per module,
  so two of them are two `PublicClientApplication`s racing over one storage,
  which is the `interaction_in_progress` its own comment exists to prevent.
  Neither can happen in `sites/gym`, which has one tree and no alias.

`npm run dev` signs in against the real Entra registration, so `localhost:5174`
would need its own SPA redirect URI to get past the gate. It is not registered
and should not be — a redirect URI on a public registration is a permanent
allow. Layout work is done against fixtures instead.

### Where this site's CSP differs from the logger's

Almost nowhere: the same `default-src 'none'` policy, the same three outside
origins in `connect-src` (Entra, the function app, the CDN), the same
`/auth.html` route override that admits `frame-ancestors 'self'` for MSAL's
renewal iframe. What is absent is what an installed app needs, since a planner
is not installed to a home screen: `manifest-src`, because this site ships no
web manifest, and `'self'` in `connect-src`, because it has no update check.

### What has to exist on the Azure and Entra side

Three of these are in `NygDevAzure`; the fourth is not managed by anything.

1. **The Static Web App** — `azurerm_static_web_app.nygdevgymbro` in
   `terraform/staticsites.tf`. Free SKU, West Europe, provisioned empty.
2. **The function app's CORS list** — `terraform/consumption.tf`. Both
   `https://gymbro.nygard.dev` and the app's own default hostname. An origin
   missing from here is a browser discarding a 200 and reporting a bare network
   failure.
3. **The `gymlog_spa_redirect_uri` output** — now eight entries, two per origin:
   `/auth.html` for every authorization response, and the root for sign-out.
4. **The Entra registration itself is manual.** Add those redirect URIs under
   App registrations → GymLog → Authentication → Single-page application. Until
   they are there, sign-in fails with `AADSTS50011`.

And one thing terraform cannot do at all: **blob-service CORS lives on the
storage account**, which the configuration reads rather than owns. Without a
rule for this origin the exercise library falls back to the twenty bundled names
in `lib/library.ts` — which is exactly what the CDN currently publishes, so it
is invisible today and would not be the first time the list is edited:

```sh
az storage cors add --account-name nygdevcdn --auth-mode login \
  --services b --methods GET HEAD \
  --origins https://gymbro.nygard.dev \
  --allowed-headers '*' --exposed-headers '*' --max-age 3600
```

## Inline scripts and the CSP

No site here has ever had an inline `<script>`. nygdev.dev and run.nygard.dev
each load their `main.js` from their own origin; gym.nygard.dev and
gymbro.nygard.dev each load one hashed module bundle, with MSAL inside it, from
their own origin. Either way that is all `script-src 'self'` needs. A browser
reporting an inline script blocked on one of these pages, with a hash to add, is
reporting
something that is not served from here — almost always an extension injecting
into the page. Reproduce in a clean profile (Firefox: Help → Troubleshoot Mode)
before touching the policy. Never paste a suggested hash into the CSP without
knowing which script it belongs to: a hash is a permanent allow for whatever
code produces it.

The one inline script Azure did serve on these domains was its stock 404 page,
which comes from Microsoft's edge without the headers in
`staticwebapp.config.json`. `sites/run/`, `sites/gym/` and `sites/gymbro/` now
ship their own `404.html`, wired up through `responseOverrides`, so 404s are
first-party and carry the same policy as the rest of the site. Those pages are
deliberately script-free — the theme follows the OS instead of a toggle — so
there is nothing on them for the policy to have an opinion about. The two React
sites' pages also link their stylesheet instead of inlining it, which is what
lets their `style-src` be plain `'self'`.
