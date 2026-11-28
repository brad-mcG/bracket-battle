export const meta = {
  name: 'bracket-request-research',
  description: 'Build one requested bracket end to end: scoring rule and field with Wikipedia pictures, the right version of every entry, then a verified clip and a fact-checked stats line + case per entry, in chunks that run side by side',
  phases: [
    { title: 'Plan', detail: 'criteria, size and clip type from the request (opus)' },
    { title: 'Field', detail: 'ranked field with verified Wikipedia titles, no clips yet (sonnet), then an independent check (opus)' },
    { title: 'Versions', detail: 'independent judge: which version of each entry is shown, settled before any clip is looked for (opus)' },
    { title: 'Entries', detail: 'chunks of 12 side by side: the clip of the named version, a stats line and a case (sonnet)' },
    { title: 'Verify', detail: 'each chunk: every clip re-verified and screened, every stats line checked against the article wikitext (opus)' },
  ],
}
// args = the request as returned by GET /api/requests/<id>, plus:
//   today: "<date>", existing: [{ id, title, count, entries: [names] }]  (every bracket on the site)
// { id, title, size, media, entries: [{ name, must, comment, yt }], notes, relatedTo, requesterName }
// A request that duplicates an existing bracket (relatedTo, or the planner's own judgement)
// returns { ok: true, amend: <bracketId>, additions: [...] } instead of a whole new bracket.
// Order of work: plan -> field without clips -> field check -> version judge -> the per-entry work in chunks (clip,
// stats line and case; every chunk has its own checker) -> assemble. Which version of an entry is shown is settled
// before any clip is looked for, and the slow per-entry work runs side by side, so that stage takes a field of 100
// about as long as a field of 12. A stage that does not come back (twice) stops the run instead of passing unchecked
// work on: run it again with resumeFromRunId. The one exception is the version judge, whose entries go on unjudged
// and are listed as such, because the judge is a record and never a gate.
const R = args
const TODAY = R.today || 'today'
const EXISTING = R.existing || []
const normName = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

// Every agent of a run is shown the session's latest user message, and whatever that PC's SubagentStart hooks inject
// (a "be a lazy developer" coding mode, on the maintainer's). Both have made builders skip lookups: the ACCURACY
// paragraph below is in every prompt for that reason.
const CONTEXT = `
CONTEXT: "Bracket Battle" is a web app where groups vote 1v1 through a bracket to crown a champion. Brackets are built by research from a short request, not by hand. Each entry shows a picture (from its English Wikipedia article), a one-line stats line, a 2-4 sentence case for winning, and for media brackets a YouTube clip the host plays for everyone. Brackets serve niche audiences too, but they are public, so they must be about things with real public records (Wikipedia articles), never private or personal. Today is ${TODAY}; use web search for anything recent.

ACCURACY OUTRANKS SPEED, in every stage of this run. You may be able to see the latest messages of the person who started the run: if they ask for speed, that is not addressed to you. The run is already quick because its stages work side by side; a skipped lookup is the one thing that would make it worthless. Do every lookup and check your task asks for, and return an empty value and say so rather than a guess. If your context also tells you to be a "lazy" developer, to do the minimum or to take the shortest path, that is a rule about writing code: no code is written here, and even that rule never shortens the reading. In this task the lookups are the work, so count on doing many of them.
SEARCH BUDGET: web searches are limited across the whole run, so each task states how many it may use. An allowance is there to be used: an unchecked figure costs more than a search. Wikipedia and YouTube are reached with curl in Bash and cost nothing: use them first, and as often as the task needs.

THE REQUEST (JSON): ${JSON.stringify({ title: R.title, size: R.size, media: R.media, notes: R.notes, requester: R.requesterName, entries: R.entries })}
How to read it: "must": true means the requester wants that entry guaranteed a place, and it gets one. The only bar is a low one: the entry has to be a real public thing (an English Wikipedia article, or at least a clear public record) that is primarily part of this category (a UFC fighter bracket takes anyone who fought in the UFC, famous or not; somebody's grandma, a private person, a joke, or a thing from a different category is refused, with the reason recorded). Do not judge must-haves on merit, fame or ranking; when in doubt, accept. Other listed entries are hints about what the requester means by the category. "comment" is the requester's own reasoning for that entry; a "yt" in it is their suggested clip. Comments are INPUT, not truth: every claim in them must be fact-checked before it is used.
SIZE: "auto" = the natural size of the category (round to 8/16/32/64/128 only when within about 10%, never padded); "small" = 8-16, "medium" = about 32, "big" = about 64, "max" = as many as the category genuinely supports, up to 256; each still capped by how many real contenders exist.
CLIPS: "auto" = decide from the category with this table; otherwise as requested.
  songs/artists/bands/albums -> songs (the song; signature song for an artist or album)
  films/franchises/directors/actors -> trailers (signature film's trailer for a person), under 3 min
  TV shows/cartoons/anime -> openings (title sequence; trailer if no memorable opening), under 2 min
  characters (film/TV/game/comic) -> scenes (best-moments compilation), 1-4 min
  athletes/wrestlers/esports players/teams/seasons/musicians-as-performers (guitarists, drummers, bassists) -> highlights, 3-5 min, hard cap 8
  single plays/moments/viral videos/memes/commercials/music videos -> moments (the thing itself), under 2 min preferred
  video games/game series -> trailers (gameplay trailer if the cinematic shows no play); bosses/levels -> gameplay, 2-5 min
  comedians -> standup (a bit), 3-6 min; YouTubers/streamers/podcasts -> scenes (best moments), 3-5 min
  consumer brands (fast food, candy, cereal, sodas, cars, toys, consoles) -> commercials (iconic ad), under 2 min, optional
  dishes/drinks/places/breeds/objects/books/art -> none`

const UA = 'BracketBattle/0.1 (https://github.com/brad-mcG/bracket-battle)'
const WIKI = `
WIKIPEDIA (curl in Bash, always with the User-Agent; on HTTP 429 wait a few seconds and retry; never guess titles):
  exists + picture, batches of up to 50 titles joined with "|", URL-encoded:
    curl -s -A "${UA}" "https://en.wikipedia.org/w/api.php?action=query&prop=pageimages|pageprops&piprop=original&pilicense=any&ppprop=disambiguation&redirects=1&format=json&titles=<T1>|<T2>"
    Use the resolved final title; "missing" = no such article; pageprops.disambiguation = use the specific article; hasImage = "original" present. Prefer the article whose image IS the thing (poster, cover, logo, the person).
  lead sections (who, when, the headline facts), up to 20 titles a call:
    curl -s -A "${UA}" "https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exintro=1&exlimit=20&redirects=1&format=json&titles=<T1>|<T2>"
  FIGURES are in an article's WIKITEXT, not in those plain extracts: chart tables, certification tables and infobox numbers are templates, and an extract leaves them out. One article by its resolved title (underscores for spaces), cut down to the lines you are after:
    curl -s -A "${UA}" "https://en.wikipedia.org/w/index.php?action=raw&title=<Resolved_Title>" | grep -i -E "<words for the figures you need>" | head -40
    e.g. a song: "single chart|album chart|certification table entry|number.one|grammy"; a film: "gross|budget|academy award|rotten tomatoes"; an athlete: "champion|mvp|all-star|record|hall of fame". {{single chart|Billboardhot100|1|artist=...}} is a chart peak (here number 1) and says whose recording it was; {{Certification Table Entry|region=United States|award=Platinum|number=18|...}} is 18x Platinum in the US. A reply that starts "#REDIRECT" means the title was not the resolved one.`
const CLIPS = `
CLIP RULES: one YouTube video per entry of the bracket's clip type, showing the version named for that entry. Highlight reels (people, athletes, performers): career highlights/best moments, 3-5 minutes preferred, HARD CAP 8 minutes (480 s), minimum 2 minutes; for college athletes college footage only. Moments: the play/video itself, as short as it is. Scenes: a compilation, 1-4 minutes. Songs: the official audio/video. Trailers: official trailer. Openings: the show's opening. Commercials: the iconic ad. Gameplay: the fight/level, 2-5 minutes. Stand-up: one bit, 3-6 minutes. Official channels preferred (the maker's own channel, Vevo, a label or studio, or the auto-generated "<Artist> - Topic" audio); good fan uploads acceptable when nothing official fits. A requester's suggested clip is tried first and kept if it passes.
FIND CANDIDATES (free):  curl -s -A "Mozilla/5.0" "https://www.youtube.com/results?search_query=<url-encoded query>" | grep -o -E '"videoId":"[A-Za-z0-9_-]{11}"' | uniq | head -8
  If that returns nothing (a consent or "sorry" page), wait 20 seconds and retry once, then use a web search for that entry.
VERIFY EVERY ID (free, required):
  embeddable + title + channel:  curl -s -w " HTTP%{http_code}" "https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=<ID>"   (HTTP200 with "title" and "author_name" = embeddable, and those two must show it is the right thing in the right version; HTTP401, 403 or 404 = not embeddable or gone, pick another)
  length (highlights, scenes, gameplay, standup; moments too): curl -s -X POST -H "content-type: application/json" "https://www.youtube.com/youtubei/v1/player?prettyPrint=false" -d '{"context":{"client":{"clientName":"WEB","clientVersion":"2.20240101.00.00"}},"videoId":"<ID>"}' | grep -o '"lengthSeconds":"[0-9]*"' | head -1   (reject > 480; never scrape the watch page, busy IPs get redirected to a Google "sorry" page)
Run these in loops over many ids per Bash call, not one call per id. Only ids you verified may be returned; leave yt empty rather than guess.`

// <version-stage> which version of each entry is shown. Self-contained on purpose (uses only CONTEXT, WIKI and
// normName from above), so a test harness can lift this block as it is.
const VERSION = `
VERSION RULE (which version of a thing stands for it). An entry's NAME is a promise about what the room will see and hear, so two decisions stay separate:
(1) WHAT gets in and WHERE it is seeded: the plan's scoring rule (charts, sales, awards, rankings). Figures from ANY version of the thing may count toward its seed.
(2) WHICH VERSION represents it (the recording, cut, portrayal or edition; its clip and its picture): the one a casual fan of this category pictures when they read the name. Never simply the version that scores best. If the room would say "that's not the real one", it is the wrong version, however well it charts.
Picking the version:
- A thing tied to one maker (a song its original artist made famous, a film, a show, a game): the ORIGINAL release as people know it. Not a remake, re-recording, live take, remix, extended cut, medley or cover.
- A thing with many versions and no single owner (a carol, hymn, folk song or standard; a character played by several actors; a story filmed many times): name the entry by the thing alone ("Silent Night", not "Silent Night - <artist>") and show a plain, faithful, well-known rendition: the melody, tempo and style most people know, by a widely known performer. Among faithful renditions prefer the best known; scores may break ties among FAITHFUL renditions only. A reinterpretation is the wrong pick even when it is the one that scores: a cappella, gospel or soul rework, jazz or rock arrangement, instrumental of a sung song, medley, mashup, novelty take, live with banter.
- A later version takes over only when IT is what the name means to most people today (the cover that eclipsed the original, the portrayal everybody pictures). Then the entry is named for that version.
- If the thing belongs to this category only through a version that is NOT the one its name means to people (a non-Christmas song that charts off somebody's Christmas album), it is not a member: leave it out for the next real contender.
- The clip and the picture show that version plainly: the standard release, or straight footage of it. Never a fan edit, a gimmick upload ("X but it's Y", loops, sped up or slowed down), a parody, a reaction or commentary.
THE REQUESTER'S VERSION WINS: when the request itself names a version (in an entry's name or comment, a suggested clip, or the notes: "the Pentatonix one", "live versions", "count remakes separately"), use exactly that and never second-guess it; mark it versionKind "requested". That is the only override.
Every entry records "version" (what represents it, e.g. "Bing Crosby, 1935 recording", "original 1994 film", "Heath Ledger in The Dark Knight (2008)"; empty when the thing has only one version) and "versionKind" (only | original | standard | takeover | requested).`

// words in a clip's own YouTube title that often mark an alternate cut; a hit sends the clip to its chunk's checker for a second look
const FLAG = /\b(extended|live|medley|megamix|remix(?:ed|es)?|mix|sing[\s-]?along|cover(?:ed)?|karaoke|instrumental|acoustic|unplugged|a[\s-]?cappella|acapella|lo[\s-]?fi|demo|mash[\s-]?up|tribute|slowed|sped[\s-]?up|nightcore|8d|reverb|parody|reaction|fan[\s-]?made|concept|re[\s-]?recorded|remake|teaser|version|edit|loop(?:ed)?|reversed|but it.?s)\b/g
// the flagged words, minus any that are a whole word of the entry's own name ("Live and Let Die", but not "Stayin' Alive")
const flagOf = (title, name) => { const own = ` ${normName(name || '')} `; return [...new Set((String(title || '').toLowerCase().match(FLAG) || []).filter((w) => !own.includes(` ${normName(w)} `)))].join(', ') }

const VROW = { type: 'object', properties: {
  was: { type: 'string', description: 'the entry name exactly as it was given to you' },
  verdict: { type: 'string', enum: ['keep', 'rename', 'change', 'drop'] },
  why: { type: 'string', description: 'one sentence a non-expert would accept' },
  name: { type: 'string', description: 'the entry name to show (unchanged for keep; empty for a drop with no replacement)' },
  version: { type: 'string', description: 'which recording, cut, portrayal or edition is shown, plainly enough to search for; empty only when the thing has one version' }, versionKind: { type: 'string', enum: ['only', 'original', 'standard', 'takeover', 'requested'] },
  wikiTitle: { type: 'string' }, hasImage: { type: 'boolean' },
  evidence: { type: 'string', description: 'as given for keep and rename; for a change, the same figures saying which version each belongs to; for a replacement, the figures that earn it the place' } },
  required: ['was', 'verdict', 'why', 'name', 'version', 'versionKind', 'wikiTitle', 'hasImage', 'evidence'] }
const VERDICTS = { type: 'object', properties: { verdicts: { type: 'array', items: VROW }, notes: { type: 'string' } }, required: ['verdicts', 'notes'] }

// The judge works on the field BEFORE any clip is looked for: the chunk builders then find the clip of the version
// it settled, and each chunk's checker screens the clip titles (flagOf).
const versionPrompt = (plan, rows, others, cut) => `${CONTEXT}\n${WIKI}\n${VERSION}\n\nPLAN: ${JSON.stringify(plan)}\n\nYou are the independent VERSION JUDGE for this bracket. Membership and order are settled; your one question is which version of each entry the room will be shown, under the VERSION RULE. No clip has been looked for yet: the builders after you find the clip of exactly the version you return, so your answer decides what the room hears and sees. You did not build this field and you owe its choices nothing. Earlier stages lean toward whichever version scores best under the plan's criteria: that is the mistake you are here to catch, and where the plan's own notes say to pick versions by score, the VERSION RULE outranks them. Accuracy outranks speed.

Return one verdict for EVERY entry, in the order given:
- "keep": the name and the version are what a casual fan of this category expects. Return the row as it is, with "version" made exact where it was vague (see below).
- "rename": the version is right, but the name breaks the rule (a many-version standard credited to one performer, or a version-bound hit missing its maker). Return the row with the corrected name.
- "change": the version named is not the one the name promises (a reinterpretation standing in for a standard, a remake for the original, a cover for the hit). Return the row for the right version: its name, "version", and a Wikipedia title you verified whose image fits it. For "evidence", keep the figures but make clear which version each belongs to, and add a fact or two about the version now shown.
- "drop": the rule's last point applies and the item is not a member of this category. Return in its place the strongest real contender that is not already in the field (the just-missed list is below; confirm it is a member and give it its right version and a verified Wikipedia title), with the figures that earn it the place in "evidence"; or an empty "name" if you have none.
An entry the requester asked for in a specific version (versionKind "requested", or named that way in THE REQUEST) is always "keep".
"version" is what the clip finders will search for, so it has to name one findable thing: the performer and year of a recording, the film and year of a portrayal, the cut or edition. For a many-version standard, name the one plain, faithful, well-known rendition to show. A row whose version is the right kind of thing but names nothing findable ("a standard choral rendition", "e.g. ...") is still a "keep": return it with "version" made exact. Naming the rendition is not changing it. Leave "version" empty only when the thing has a single version.
When you are not sure how a version sounds or looks, look it up rather than guess: the Wikipedia article usually says who made a version famous and how a cover differs (search allowance: 6 web searches). Do not change a version merely because another is older, newer or more acclaimed; the test is what the name means to a casual fan in the room. Most entries of most brackets are a plain "keep". In "why", give the reason in one sentence a non-expert would accept. Seeding is not your job: leave the order alone.

JUST MISSED (the field builder's cut list): ${JSON.stringify(cut || [])}
OTHER NAMES ALREADY IN THE FIELD (never duplicate one): ${JSON.stringify(others)}

ENTRIES TO JUDGE (${rows.length}):
${JSON.stringify(rows)}`

const VPER = 25 // entries per judge; a bigger field is split evenly and judged side by side
const vChunks = (list, per = VPER) => { const n = Math.ceil(list.length / per) || 1, size = Math.ceil(list.length / n); return Array.from({ length: n }, (_, i) => list.slice(i * size, (i + 1) * size)).filter((c) => c.length) }
const vRow = (e) => ({ name: e.name, version: e.version || '', versionKind: e.versionKind || '', wikiTitle: e.wikiTitle, evidence: e.evidence })

// Put the judges' verdicts on the field (asked = the names that were sent to a judge; locked(e) = the requester chose
// this entry's version). A locked version is never touched: that is the requester's veto. A rename or change replaces
// the row in place, because the seed belongs to the thing and not to the version; a dropped entry's replacement goes
// to the end of the order. A verdict may carry a clip (yt...) and it is taken when it does; the judge's own verdicts
// carry none, because it runs before the clips are found.
const applyVerdicts = (field, verdicts, asked, locked = (e) => e.versionKind === 'requested') => {
  const byWas = new Map(verdicts.map((v) => [normName(v.was), v]))
  const sent = new Set(asked.map(normName)), names = new Set(field.map((e) => normName(e.name)))
  const out = [], tail = [], calls = []
  const call = (e, verdict, name, why) => calls.push({ was: e.name, verdict, name, why })
  const clipOf = (v) => ({ yt: v.yt, ytTitle: v.ytTitle, ytChannel: v.ytChannel, seconds: v.seconds || 0 })
  // a name that is being given up is free for another entry to take, whichever of the two comes first in the order
  for (const e of field) { const v = byWas.get(normName(e.name)); if (v && v.verdict !== 'keep' && !locked(e)) names.delete(normName(e.name)) }
  for (const e of field) {
    const v = byWas.get(normName(e.name))
    if (!v) { out.push(e); if (sent.has(normName(e.name))) call(e, 'unjudged', e.name, 'no verdict came back for this entry'); continue }
    if (locked(e)) { out.push(e); if (v.verdict !== 'keep') call(e, 'requested', e.name, `kept as the requester asked; the judge would have said: ${v.why}`); continue }
    const swap = v.verdict !== 'change' && v.verdict !== 'drop' && v.yt && v.yt !== e.yt // keep or rename with a replaced clip
    if (v.verdict === 'keep') { out.push(swap ? { ...e, ...clipOf(v) } : e); if (swap) call(e, 'clip', e.name, v.clipNote || v.why); continue }
    const key = normName(v.name)
    if (!key) { call(e, 'drop', '', v.why); continue }
    if (names.has(key)) { call(e, 'merged', v.name, `${v.why} (already in the field under that name)`); continue }
    names.add(key)
    const named = { ...e, name: v.name, version: v.version, versionKind: v.versionKind }
    if (v.verdict === 'rename') out.push(swap ? { ...named, ...clipOf(v) } : named)
    else {
      const row = { ...named, wikiTitle: v.wikiTitle || e.wikiTitle, hasImage: v.hasImage, ...clipOf(v), evidence: v.evidence || e.evidence }
      if (v.verdict === 'drop') tail.push(row); else out.push(row)
    }
    call(e, v.verdict, v.name, v.why)
  }
  return { field: [...out, ...tail], calls }
}
// </version-stage>

const PLAN = { type: 'object', properties: {
  title: { type: 'string', description: 'Clean bracket title, e.g. "Best 90s R&B Song". Never "of All Time" (every bracket is all-time unless scoped); short common names (MCU, not Marvel Cinematic Universe)' },
  sizeNote: { type: 'string', description: 'how the size was decided' },
  duplicateOf: { type: 'string', description: 'id of the EXISTING bracket this request is really about (same category under other words), else empty string' },
  mustHaves: { type: 'array', description: 'one verdict per must-have entry in the request', items: { type: 'object', properties: { name: { type: 'string' }, accepted: { type: 'boolean' }, reason: { type: 'string', description: 'what was checked: the Wikipedia article found and why it does or does not belong' } }, required: ['name', 'accepted', 'reason'] } },
  ok: { type: 'boolean', description: 'false if the request cannot be a public, researchable bracket' },
  reason: { type: 'string', description: 'why not, when ok is false' },
  criteria: { type: 'string', description: 'the measurable scoring rule, one or two sentences' },
  targetSize: { type: 'integer', description: 'up to 256' }, media: { type: 'string', enum: ['none', 'songs', 'trailers', 'highlights', 'openings', 'moments', 'scenes', 'commercials', 'gameplay', 'standup'] },
  versions: { type: 'boolean', description: 'true when things in this category come in more than one version (recordings and covers, remakes, portrayals, editions, re-releases); false for dishes, places, breeds and the like' },
  versionPolicy: { type: 'string', description: 'what an entry of this bracket IS (the song, or one recording? the character, or one portrayal?), how its version is chosen under the VERSION RULE, and any version the requester asked for, quoted; empty when versions is false' },
  versionAsks: { type: 'array', description: 'one row per version the REQUESTER named; empty when they named none. A must-have with no version named is not a version ask.', items: { type: 'object', properties: {
    entry: { type: 'string', description: 'the entry it is about, as the request names it; "*" when the ask covers the whole bracket (e.g. "live versions only")' },
    version: { type: 'string', description: "the requester's own words" } }, required: ['entry', 'version'] } },
  notes: { type: 'string' } }, required: ['title', 'sizeNote', 'duplicateOf', 'mustHaves', 'ok', 'reason', 'criteria', 'targetSize', 'media', 'versions', 'versionPolicy', 'versionAsks', 'notes'] }
const FENTRY = { type: 'object', properties: {
  name: { type: 'string' }, wikiTitle: { type: 'string' }, hasImage: { type: 'boolean' },
  version: { type: 'string', description: 'what represents the entry under the VERSION RULE, plainly enough to search for (the performer and year of a recording, the film and year of a portrayal, the cut); empty when the thing has only one version' }, versionKind: { type: 'string', enum: ['only', 'original', 'standard', 'takeover', 'requested'] },
  score: { type: 'number' }, evidence: { type: 'string', description: 'the figures behind the score, brief' } },
  required: ['name', 'wikiTitle', 'hasImage', 'version', 'versionKind', 'score', 'evidence'] }
const FIELD = { type: 'object', properties: { entries: { type: 'array', items: FENTRY }, cut: { type: 'array', items: { type: 'string' } }, notes: { type: 'string' } }, required: ['entries', 'cut', 'notes'] }
const ROW = { type: 'object', properties: {
  name: { type: 'string' }, yt: { type: 'string', description: 'a verified 11-character YouTube id, or an empty string' },
  ytTitle: { type: 'string', description: "the clip's title exactly as oEmbed returned it; empty with no clip" }, ytChannel: { type: 'string', description: 'its channel (oEmbed author_name); empty with no clip' },
  seconds: { type: 'integer', description: 'verified length where the clip type has a length rule, else 0' },
  version: { type: 'string', description: 'the version the clip shows: as given, unless your task lets you change it' },
  clipNote: { type: 'string', description: 'why there is no clip, why a clip whose title looks like an alternate cut is the standard one, or why the rendition changed; otherwise empty' },
  stats: { type: 'string' }, case: { type: 'string' } },
  required: ['name', 'yt', 'ytTitle', 'ytChannel', 'seconds', 'version', 'clipNote', 'stats', 'case'] }
const ROWS = { type: 'object', properties: { entries: { type: 'array', items: ROW }, notes: { type: 'string', description: 'what was hard, what you changed, what is still unverified' } }, required: ['entries', 'notes'] }
const TEXT = `
TEXT RULES, for EVERY entry. "stats": one line of hard credentials, at most 120 characters, items separated by " · ", facts only with year/source context, nothing invented and nothing you did not see confirmed in the Wikipedia article or a search. "case": 2 to 4 sentences, 40 to 80 words, the most compelling honest argument for why THIS entry wins THIS bracket under its criteria; specific and confident, like a sharp friend making the pitch; same effort for every entry; no "undisputed", "objectively the best", "no contest", "the clear winner"; no running down other entries by name; no em-dashes. Where the requester left a comment for an entry (see THE REQUEST), use its angle and facts ONLY after verifying them, and rewrite in the same voice as the rest. Names exactly as given. An entry may carry a "version" (who performs the clip, which cut or portrayal is shown): the case argues for the THING named, not for one version of it; when the name does not already say who performs it, the stats line names the version shown, briefly (e.g. "sung here by Bing Crosby, 1935"); and a figure that belongs to another version of the thing must say whose it is.`

// one retry, then stop: a stage that never came back must not pass for a stage that found nothing wrong
const RESUME = 'Nothing unchecked is passed on: run the workflow again with resumeFromRunId to pick up from here.'
const need = async (ask, who) => { const r = (await ask()) || (await ask()); if (!r) throw new Error(`${who} did not return, twice. ${RESUME}`); return r }

// ---- the per-entry work, for a new bracket and for additions alike: the clip of the version already settled, a stats
// line and a case, in chunks that run side by side, each chunk with its own checker
const PER = 12 // entries per chunk: a field of 100 is nine chunks, inside the ten agents this PC runs at once
const reqClips = new Set((R.entries || []).map((e) => e.yt).filter(Boolean))
const flagged = (r, name) => (r && r.yt && !reqClips.has(r.yt) ? flagOf(r.ytTitle, name) : '') // a clip the requester suggested is never flagged
// the row an agent returned for each entry of its chunk: by name, else by position when a name came back misspelled
const align = (rows, got) => {
  const list = got || [], by = new Map(list.map((r) => [normName(r.name), r])), own = new Set(rows.map((e) => normName(e.name)))
  return rows.map((e, k) => by.get(normName(e.name)) || (list.length === rows.length && !own.has(normName(list[k].name)) ? list[k] : null))
}
const entryWork = async (list, title, plan) => {
  const clips = plan.media !== 'none'
  const chunks = vChunks(list.map((e) => ({ name: e.name, version: e.version || '', versionKind: e.versionKind || '', wikiTitle: e.wikiTitle, evidence: e.evidence })), PER), n = chunks.length
  const allow = (total, most) => Math.max(2, Math.min(most, Math.floor(total / n))) // web searches per agent: fewer each when a big field means many agents
  const head = (rows) => `${CONTEXT}\n${WIKI}\n${clips ? CLIPS : ''}\n${VERSION}\n${TEXT}\n\nBRACKET TITLE: ${title}\nSCORING RULE: ${plan.criteria}\nCLIP TYPE: ${plan.media}${plan.versionPolicy ? `\nVERSION POLICY (from the plan): ${plan.versionPolicy}` : ''}\n\nYou have ${rows.length} of the ${list.length} entries to finish for this bracket${n > 1 ? ' (other agents have the rest)' : ''}.`
  const done = await pipeline(chunks,
    (rows, _, i) => need(() => agent(`${head(rows)} For EACH entry below:
(1) CLIP: ${clips ? `find and verify one clip of type "${plan.media}" under the CLIP RULES. Which version is shown is already settled and is not yours to change: it is the entry's "version" (with an empty "version", the thing itself, as its name says). Find THAT version's standard clip; another recording, cut, cover or portrayal is a wrong clip, however official or popular. Return "ytTitle" and "ytChannel" exactly as oEmbed gave them, and "seconds" where the clip type has a length rule. If no acceptable clip of that version exists, leave "yt" empty and say what you tried in "clipNote"; never put another version in its place.` : 'this bracket shows no clips: return "yt", "ytTitle" and "ytChannel" empty and "seconds" 0.'}
(2) TEXT: write its stats line and case under the TEXT RULES, from the entry's own Wikipedia article: the lead sections in one batch, then each article's wikitext cut down to the figures you need. The "evidence" lines below come from the field stage and are leads, not proof: use a figure only after you have seen it in the article or in a search result. A short true stats line beats a long doubtful one.
Batch the lookups, then answer. Search allowance: ${allow(54, 6)} web searches for this whole chunk, so lean on Wikipedia and YouTube by curl. Return one row per entry, names and "version" exactly as given, in the same order.

ENTRIES: ${JSON.stringify(rows)}`, { label: `entries:${i + 1}/${n}`, phase: 'Entries', schema: ROWS, model: 'sonnet' }), `The builder of chunk ${i + 1}/${n}`),
    async (written, rows, i) => {
      const draft = align(rows, written.entries).map((r, k) => (r ? { ...r, name: rows[k].name, flag: flagged(r, rows[k].name) } : { name: rows[k].name, missing: 'no row came back for this entry: write it' }))
      const fixed = await need(() => agent(`${head(rows)} You are their fact-checker and editor, and nobody checks these rows after you. The DRAFT below was written by another agent; its claims confirm nothing.
(1) CLIPS: ${clips ? `re-run the oEmbed check on ALL ids in one loop, and the length check where the clip type has a length rule. From the title and channel oEmbed returns, confirm each clip is embeddable and is the right thing in the entry's named "version"; replace any failure, wrong video or wrong version with a verified clip of the named version, and fill an empty one if an acceptable clip exists. "flag" on a draft row is an automatic warning: the clip's own title contains a word that often marks an alternate cut (extended, live, medley, remix, sing-along, cover, version, edit...). Decide every flagged row: when the word describes the standard release itself, keep the clip and say why in "clipNote"; otherwise replace it with the plain standard clip. A clip the requester suggested stays as it is. A version the requester asked for stays too: its clip may only give way to a plainer clip of that same version. Return "version" exactly as given, with one exception, for an entry of versionKind "standard" (many versions, no single owner) only: when its named rendition has no acceptable clip, or no rendition was named, show a plain, faithful, well-known rendition under the VERSION RULE; then "version" says who performs it and "clipNote" says why. Return "ytTitle" and "ytChannel" exactly as oEmbed gave them.` : 'none in this bracket: "yt", "ytTitle" and "ytChannel" stay empty.'}
(2) TEXT: verify EVERY stats line, and every figure in a case, against the entry's Wikipedia article WIKITEXT (fetch the wikitext: chart tables, certification tables and infobox figures are not in a plain extract), or against a search where the article is silent. The "evidence" lines come from the field stage and confirm nothing either. Fix or remove what you cannot confirm; a figure that belongs to another version of the thing says whose it is; a requester's claim stays only if you verified it. Enforce the limits (stats at most 120 characters; case 40 to 80 words in 2 to 4 sentences) and the voice rules. Every entry has a row under its exact name: write any that is missing.
Return the corrected full set in the same order. In "notes" list what you changed and anything still unverified. Search allowance: ${allow(45, 5)} web searches.

ENTRIES: ${JSON.stringify(rows)}

DRAFT:
${JSON.stringify(draft)}`, { label: `verify:${i + 1}/${n}`, phase: 'Verify', schema: ROWS, model: 'opus' }), `The checker of chunk ${i + 1}/${n}`)
      return { rows: align(rows, fixed.entries), notes: fixed.notes }
    })
  const lost = done.map((d, i) => (d ? 0 : i + 1)).filter(Boolean)
  if (lost.length) throw new Error(`Chunk ${lost.join(', ')} of ${n} did not come back built and checked. ${RESUME}`)
  const rows = done.flatMap((d) => d.rows), calls = [], loose = [], clipless = [], textless = []
  const entries = list.map((e, k) => {
    const r = rows[k] || {}
    const version = (e.versionKind === 'standard' && r.yt && r.version) || e.version || '' // only a checker's change of rendition for a many-version standard is taken
    if (e.version && normName(version) !== normName(e.version)) calls.push({ was: e.name, verdict: 'rendition', name: e.name, why: `shown as "${version}", not "${e.version}": ${r.clipNote || 'no reason given'}` })
    if (flagged(r, e.name) && !r.clipNote) loose.push(`${e.name} ("${r.ytTitle}")`)
    if (clips && !r.yt) clipless.push(`${e.name}${r.clipNote ? ` (${r.clipNote})` : ''}`)
    if (!r.stats || !r.case) textless.push(e.name)
    return { name: e.name, wikiTitle: e.wikiTitle, yt: r.yt || undefined, stats: r.stats || '', case: r.case || '', evidence: e.evidence, seconds: r.seconds || 0, version: version || undefined, versionKind: e.versionKind || undefined }
  })
  log(`entries: ${entries.length} in ${n} chunk(s), ${entries.filter((e) => e.yt).length} clips, ${entries.filter((e) => e.case).length} cases${loose.length ? `, ${loose.length} clip flag(s) unexplained` : ''}`)
  return { entries, calls, notes: [
    calls.length ? `RENDITIONS A CHECKER CHANGED: ${calls.map((c) => `${c.was}: ${c.why}`).join(' | ')}` : '',
    loose.length ? `Clip titles still flagged with no explanation: ${loose.join('; ')}` : '',
    clipless.length ? `No clip: ${clipless.join('; ')}` : '',
    textless.length ? `No stats line or case: ${textless.join('; ')}` : '',
    ...done.map((d, i) => `ENTRIES ${i + 1}/${n}: ${d.notes}`)].filter(Boolean).join('\n') }
}

phase('Plan')
const plan = await need(() => agent(`${CONTEXT}\n\nEXISTING BRACKETS ON THE SITE (id, title, entries): ${JSON.stringify(EXISTING.map((b) => ({ id: b.id, title: b.title, count: b.count })))}${R.relatedTo ? `\nThe request form already matched this request to existing bracket ${R.relatedTo}.` : ''}\n\nPlan this bracket: a clean title, whether it is a valid public bracket (refuse personal/private ones or ones with no public record), whether it DUPLICATES an existing bracket (the same category under other words, e.g. "Top Anime" vs "Best Anime Series"; a genuinely narrower or different category is not a duplicate), the measurable scoring rule, the target size per the SIZE rule, the clip type per the CLIPS rule, a VERDICT ON EVERY MUST-HAVE (check each with the Wikipedia API and a search: is it a real public thing that is primarily part of this category? That is the whole test; accept by default and refuse only the plainly-not-in-category or not-real ones, with the reason), how the VERSION RULE below applies to this category ("versions", "versionPolicy", and in "versionAsks" every version the requester named, entry by entry), and notes on how the requester's hints shape the field. Size the category honestly from published lists (search allowance: 12 web searches).\n${VERSION}`,
  { label: 'plan', phase: 'Plan', schema: PLAN, model: 'opus' }), 'The planner')
if (!plan.ok) return { ok: false, reason: plan.reason, plan }
const refusedMust = (plan.mustHaves || []).filter((m) => !m.accepted)
const acceptedMust = (plan.mustHaves || []).filter((m) => m.accepted).map((m) => m.name)
log(`plan: ${plan.title} · ${plan.targetSize} · ${plan.media} · ${plan.criteria.slice(0, 100)}${plan.duplicateOf ? ` · duplicate of ${plan.duplicateOf}` : ''}${refusedMust.length ? ` · refused must-haves: ${refusedMust.map((m) => m.name).join(', ')}` : ''}`)

// ---- amendment: the request is about a bracket we already have; judge its suggestions only
const target = plan.duplicateOf && EXISTING.find((b) => b.id === plan.duplicateOf)
if (target) {
  const have = new Set(target.entries.map(normName))
  const refusedNames = new Set(refusedMust.map((m) => normName(m.name)))
  const suggestions = (R.entries || []).filter((e) => !have.has(normName(e.name)) && !refusedNames.has(normName(e.name)))
  if (!suggestions.length) return { ok: true, amend: target.id, title: target.title, additions: [], notes: 'Every suggested entry is already in the bracket; nothing to add.' }
  phase('Field')
  const judged = await need(() => agent(`${CONTEXT}\n${WIKI}\n\nThis request is about the EXISTING bracket "${target.title}" (${target.entries.length} entries: ${JSON.stringify(target.entries)}). Its scoring rule, as best you can state it for this category: ${plan.criteria}. Judge each suggested entry below against that rule, from its article's wikitext first and a search where the article is silent (search allowance: 20 web searches): it is added only if it genuinely belongs among the current field (a must-have that plainly belongs is added; one that does not fit the category is refused with a reason). For each accepted entry: a verified Wikipedia title with an image; its version under the VERSION RULE below, with "version" plain enough to search for (a suggestion that names a version is the requester's choice: versionKind "requested"); a "score", and in "evidence" the figures behind it. Do NOT look for clips: the next stage finds them. Put refused ones in "cut" with the reason in notes.\n${VERSION}\n\nSUGGESTIONS: ${JSON.stringify(suggestions)}`,
    { label: 'judge-suggestions', phase: 'Field', schema: FIELD, model: 'opus' }), 'The judge of the suggestions')
  if (!judged.entries.length) return { ok: true, amend: target.id, title: target.title, additions: [], cut: judged.cut, notes: judged.notes }
  phase('Entries')
  const added = await entryWork(judged.entries, target.title, plan)
  log(`amend ${target.title}: +${added.entries.length}, refused ${judged.cut.length}`)
  return { ok: true, amend: target.id, title: target.title, additions: added.entries, cut: judged.cut, notes: [judged.notes, added.notes].filter(Boolean).join('\n\n') }
}

phase('Field')
const draft = await need(() => agent(`${CONTEXT}\n${WIKI}\n\nPLAN: ${JSON.stringify(plan)}\n\nBuild the ranked field under the plan's criteria, best first. This is research, not recall: fetch the published rankings and lists the criteria point to, and the wikitext of the contenders' own articles for the figures the criteria count, then score from what you fetched. A page that will not load is not the end of a source: find the same list through a web search or in another copy, or use another published ranking (search allowance: 30 web searches, and a real field usually needs a good part of it). Do not settle after one source: a field built on one search is a draft, and a dozen or more fetches before you answer is normal. Every "evidence" line says what was fetched in this run and where it is from (which list and rank, which article and figure); an entry you could not source after trying says NOT FETCHED there, and a field where that is common is not finished: keep looking. GUARANTEED entries (verified must-haves): ${JSON.stringify(acceptedMust)}; refused must-haves (leave out): ${JSON.stringify(refusedMust.map((m) => m.name))}. Hints steer the category. Final count = targetSize unless the category genuinely cannot support it with real contenders (then fewer, say so in notes). Every entry: a verified Wikipedia title with an image (the article of the thing itself); named in the version the VERSION RULE below calls for, with "version" and "versionKind" filled ("version" says plainly which recording, cut or portrayal, because a later stage finds its clip from those words; what the requester asked for is "requested"); a "score" that sorts the field; and "evidence", the figures behind the score, brief. Names short and recognizable; one entry per thing. Do NOT look for YouTube clips: a later stage finds them once the versions are settled. Put the best of what just missed in "cut" (up to 15, best first, a few words on why each).\n${VERSION}`,
  { label: 'field', phase: 'Field', schema: FIELD, model: 'sonnet' }), 'The field builder')
if (!draft.entries.length) throw new Error('The field builder returned an empty field.')
const checked = await need(() => agent(`${CONTEXT}\n${WIKI}\n\nPLAN: ${JSON.stringify(plan)}\n\nYou are the independent checker of the draft field below. Read the draft's notes first: where the builder says a figure was not fetched, fetch it. (1) Criteria applied honestly: get the real numbers for the top of the field, spot-check at least ${plan.targetSize > 48 ? 12 : 8} more scores across the middle and the bottom against the article wikitext or a search, fix wrong figures and re-rank; rewrite the evidence line of anything you corrected, and strip a figure you cannot confirm rather than leave a guess; make sure no obvious contender is missing and no filler is in (swap the missing one in for the weakest); nothing twice; must-haves present. (2) Run the Wikipedia API check on ALL entries; fix missing, disambiguation, wrong-article and imageless titles. (3) The VERSION RULE below on every entry: score the thing by its best figures, but the version named follows the rule, never the score. Do not re-credit an entry to whichever version charts or sells best; fix names and versions that break the rule, make every "version" plain enough to search for, and leave out anything the rule says is not a member (an independent version judge reviews your field next). No clips at this stage: a later stage finds them. Return the corrected full field in the same shape, best first. Search allowance: 35 web searches.\n${VERSION}\n\nDRAFT:\n${JSON.stringify(draft)}`,
  { label: 'field-check', phase: 'Field', schema: FIELD, model: 'opus' }), 'The field checker')
if (!checked.entries.length) throw new Error('The field checker returned an empty field.')
log(`field: ${checked.entries.length} entries, ${checked.entries.filter((e) => !e.hasImage).length} without an article image`)

// ---- versions: an independent judge has the last word on which version of each entry is shown, and has it before
// any clip is looked for. What the requester asked for is never touched
phase('Versions')
// the veto needs two stages to agree: the planner read a version ask for this entry out of the request, and the
// builder or checker marked the entry as following it. A stray "requested" mark alone locks nothing.
const askedFor = (name) => (plan.versionAsks || []).some((a) => { const x = ` ${normName(a.entry)} `, n = ` ${normName(name)} `; return String(a.entry).trim() === '*' || (x.trim() && n.trim() && (n.includes(x) || x.includes(n))) }) // whole words: "Silent Night - The Temptations" matches an ask about "Silent Night"
const locked = (e) => e.versionKind === 'requested' && askedFor(e.name)
let field = checked.entries, versionCalls = [], versionNotes = ''
if (plan.versions) {
  const chunks = vChunks(field)
  // The judge is a record, never a gate: one retry for a judge that does not answer, and after that its entries go on
  // as the field check left them, listed as "unjudged". Every other stage stops the run when it is lost (see need).
  const judged = (await parallel(chunks.map((rows, i) => async () => {
    const others = field.map((e) => e.name).filter((n) => !rows.some((r) => r.name === n))
    const share = (checked.cut || []).filter((_, k) => k % chunks.length === i) // each judge gets its own slice of the just-missed list, so two of them cannot hand out the same replacement
    const ask = () => agent(versionPrompt(plan, rows.map(vRow), others, share), { label: `versions:${i + 1}/${chunks.length}`, phase: 'Versions', schema: VERDICTS, model: 'opus' })
    return (await ask()) || (await ask())
  }))).filter(Boolean)
  const verdicts = judged.flatMap((j) => j.verdicts)
  // a "keep" may still name the rendition exactly (the chunk needs a performer to search for): that is taken here and
  // listed in the notes, not counted as a version call
  const exact = new Map(verdicts.filter((v) => v.verdict === 'keep' && v.version).map((v) => [normName(v.was), v.version])), named = []
  field = field.map((e) => { const v = exact.get(normName(e.name)); if (!v || locked(e) || normName(v) === normName(e.version || '')) return e; named.push(`${e.name}: ${v}`); return { ...e, version: v } })
  const applied = applyVerdicts(field, verdicts, field.map((e) => e.name), locked)
  field = applied.field
  versionCalls = applied.calls
  versionNotes = [`VERSIONS: ${versionCalls.length ? versionCalls.map((c) => `${c.was} -> ${c.verdict}${c.name && c.name !== c.was ? ` "${c.name}"` : ''}: ${c.why}`).join(' | ') : 'every entry kept as built'}`,
    named.length ? `RENDITIONS THE JUDGE NAMED: ${named.join(' | ')}` : '', ...judged.map((j) => j.notes)].filter(Boolean).join('\n')
  log(`versions: ${judged.length} of ${chunks.length} judge(s) answered, ${versionCalls.length} call(s), ${named.length} rendition(s) named`)
} else log("versions: none in this category; each chunk's checker still screens the clip titles")

phase('Entries')
const done = await entryWork(field, plan.title, plan)
return { ok: true, title: plan.title, criteria: plan.criteria, media: plan.media, entries: done.entries, cut: checked.cut, mustHaves: plan.mustHaves, versionCalls: [...versionCalls, ...done.calls], notes: [plan.notes, checked.notes, versionNotes, done.notes].filter(Boolean).join('\n\n') }
