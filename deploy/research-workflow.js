export const meta = {
  name: 'bracket-request-research',
  description: 'Build one requested bracket end to end: scoring rule and field, Wikipedia pictures, verified clips, the right version of every entry, and a fact-checked stats line + case per entry',
  phases: [
    { title: 'Plan', detail: 'criteria, size and clip type from the request (opus)' },
    { title: 'Build', detail: 'ranked field with verified titles and clips (sonnet), then checker (opus)' },
    { title: 'Versions', detail: 'independent judge: is each entry shown in the version its name promises (opus)' },
    { title: 'Cases', detail: 'stats line + case per entry (sonnet), fact-checked (opus)' },
  ],
}
// args = the request as returned by GET /api/requests/<id>, plus:
//   today: "<date>", existing: [{ id, title, count, entries: [names] }]  (every bracket on the site)
// { id, title, size, media, entries: [{ name, must, comment, yt }], notes, relatedTo, requesterName }
// A request that duplicates an existing bracket (relatedTo, or the planner's own judgement)
// returns { ok: true, amend: <bracketId>, additions: [...] } instead of a whole new bracket.
const R = args
const TODAY = R.today || 'today'
const EXISTING = R.existing || []
const normName = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

const CONTEXT = `
CONTEXT: "Bracket Battle" is a web app where groups vote 1v1 through a bracket to crown a champion. Brackets are built by research from a short request, not by hand. Each entry shows a picture (from its English Wikipedia article), a one-line stats line, a 2-4 sentence case for winning, and for media brackets a YouTube clip the host plays for everyone. Brackets serve niche audiences too, but they are public, so they must be about things with real public records (Wikipedia articles), never private or personal. Today is ${TODAY}; use web search for anything recent.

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

const WIKI = `
WIKIPEDIA CHECK (curl in Bash, batches of up to 50 titles joined with "|", URL-encoded, with a User-Agent):
  curl -s -A "BracketBattle/0.1 (https://github.com/brad-mcG/bracket-battle)" "https://en.wikipedia.org/w/api.php?action=query&prop=pageimages|pageprops&piprop=original&pilicense=any&ppprop=disambiguation&redirects=1&format=json&titles=<T1>|<T2>"
Use the resolved final title; "missing" = no such article; pageprops.disambiguation = use the specific article; hasImage = "original" present. Prefer the article whose image IS the thing (poster, cover, logo, the person). On HTTP 429 wait and retry. Never guess titles.`
const CLIPS = `
CLIP RULES: one YouTube video per entry of the bracket's clip type. Highlight reels (people, athletes, performers): career highlights/best moments, 3-5 minutes preferred, HARD CAP 8 minutes (480 s), minimum 2 minutes; for college athletes college footage only. Moments: the play/video itself, as short as it is. Scenes: a compilation, 1-4 minutes. Songs: the official audio/video. Trailers: official trailer. Openings: the show's opening. Commercials: the iconic ad. Gameplay: the fight/level, 2-5 minutes. Stand-up: one bit, 3-6 minutes. Official channels preferred; good fan uploads acceptable when nothing official fits. A requester's suggested clip is tried first and kept if it passes.
VERIFY EVERY ID:
  embeddable + title + channel:  curl -s -w "\\n%{http_code}" "https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=<ID>"   (must be 200)
  length (highlights, scenes, gameplay, standup; moments too): curl -s -X POST -H "content-type: application/json" "https://www.youtube.com/youtubei/v1/player?prettyPrint=false" -d '{"context":{"client":{"clientName":"WEB","clientVersion":"2.20240101.00.00"}},"videoId":"<ID>"}' | grep -o '"lengthSeconds":"[0-9]*"' | head -1   (reject > 480; never scrape the watch page, busy IPs get redirected to a Google "sorry" page)
Candidates: web search, or curl -s -A "Mozilla/5.0" "https://www.youtube.com/results?search_query=<q>" | grep -o '"videoId":"[A-Za-z0-9_-]\\{11\\}"\\|"simpleText":"[0-9]*:[0-9][0-9]"' | head -40
Only ids you verified may be returned; leave yt empty rather than guess.`

// <version-stage> which version of each entry is shown. Self-contained on purpose (uses only CONTEXT, WIKI, CLIPS and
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

// words in a clip's own YouTube title that often mark an alternate cut; a hit sends the clip to the judge for a second look
const FLAG = /\b(extended|live|medley|megamix|remix(?:ed|es)?|mix|sing[\s-]?along|cover(?:ed)?|karaoke|instrumental|acoustic|unplugged|a[\s-]?cappella|acapella|lo[\s-]?fi|demo|mash[\s-]?up|tribute|slowed|sped[\s-]?up|nightcore|8d|reverb|parody|reaction|fan[\s-]?made|concept|re[\s-]?recorded|remake|teaser|version|edit|loop(?:ed)?|reversed|but it.?s)\b/g
// the flagged words, minus any that are a whole word of the entry's own name ("Live and Let Die", but not "Stayin' Alive")
const flagOf = (title, name) => { const own = ` ${normName(name || '')} `; return [...new Set((String(title || '').toLowerCase().match(FLAG) || []).filter((w) => !own.includes(` ${normName(w)} `)))].join(', ') }

const VROW = { type: 'object', properties: {
  was: { type: 'string', description: 'the entry name exactly as it was given to you' },
  verdict: { type: 'string', enum: ['keep', 'rename', 'change', 'drop'] },
  why: { type: 'string', description: 'one sentence a non-expert would accept' },
  name: { type: 'string', description: 'the entry name to show (unchanged for keep; empty for a drop with no replacement)' },
  version: { type: 'string' }, versionKind: { type: 'string', enum: ['only', 'original', 'standard', 'takeover', 'requested'] },
  wikiTitle: { type: 'string' }, hasImage: { type: 'boolean' },
  yt: { type: 'string' }, ytTitle: { type: 'string' }, ytChannel: { type: 'string' }, seconds: { type: 'integer' },
  clipNote: { type: 'string', description: 'for a flagged or replaced clip: why this clip is the standard one; otherwise empty' },
  evidence: { type: 'string', description: 'as given for keep and rename; for a change, the same figures saying which version each belongs to; for a replacement, the figures that earn it the place' } },
  required: ['was', 'verdict', 'why', 'name', 'version', 'versionKind', 'wikiTitle', 'hasImage', 'yt', 'ytTitle', 'ytChannel', 'seconds', 'clipNote', 'evidence'] }
const VERDICTS = { type: 'object', properties: { verdicts: { type: 'array', items: VROW }, notes: { type: 'string' } }, required: ['verdicts', 'notes'] }

const versionPrompt = (plan, rows, others, cut) => {
  const clipAsk = plan.media === 'none' ? 'and no clip (this bracket shows none)'
    : `and a clip of type "${plan.media}" found and verified exactly as the CLIP RULES say, with the title and channel oEmbed returned`
  return `${CONTEXT}\n${WIKI}\n${CLIPS}\n${VERSION}\n\nPLAN: ${JSON.stringify(plan)}\n\nYou are the independent VERSION JUDGE for this bracket. Membership and order are settled; your one question is whether each entry is shown in its most right version under the VERSION RULE. You did not build this field and you owe its choices nothing. Earlier stages lean toward whichever version scores best under the plan's criteria: that is the mistake you are here to catch, and where the plan's own notes say to pick versions by score, the VERSION RULE outranks them. Accuracy outranks speed.

Return one verdict for EVERY entry, in the order given:
- "keep": the name, the version and the clip are what a casual fan of this category expects. Return the row as it is.
- "rename": the version and the clip are right, but the name breaks the rule (a many-version standard credited to one performer, or a version-bound hit missing its maker). Return the row with the corrected name, and say in "version" who performs the clip or which cut it is.
- "change": the version shown is not the one the name promises (a reinterpretation standing in for a standard, a remake for the original, a cover for the hit). Return the row for the right version: its name, "version", a Wikipedia title you verified whose image fits it, ${clipAsk}. For "evidence", keep the figures but make clear which version each belongs to, and add a fact or two about the version now shown.
- "drop": the rule's last point applies and the item is not a member of this category. Return in its place the strongest real contender that is not already in the field (the just-missed list is below; confirm it is a member and give it its right version, picture and clip), with the figures that earn it the place in "evidence"; or an empty "name" if you have none.
An entry the requester asked for in a specific version (versionKind "requested", or named that way in THE REQUEST) is always "keep".
"flag" on a row is an automatic warning: the clip's own title contains a word that often marks an alternate cut (extended, live, medley, remix, sing-along, cover, version, edit...). Decide each flagged row: when the word describes the standard release itself, or belongs to the thing's own name, keep the clip and say so in "clipNote"; otherwise replace it with the plain standard clip (when only the clip changes the verdict stays "keep", and "clipNote" says what was wrong).
When you are not sure how a version sounds or looks, look it up rather than guess: the Wikipedia article usually says who made a version famous and how a cover differs. Do not change a version merely because another is older, newer or more acclaimed; the test is what the name means to a casual fan in the room. Most entries of most brackets are a plain "keep". In "why", give the reason in one sentence a non-expert would accept. Seeding is not your job: leave the order alone.

JUST MISSED (the field builder's cut list): ${JSON.stringify(cut || [])}
OTHER NAMES ALREADY IN THE FIELD (never duplicate one): ${JSON.stringify(others)}

ENTRIES TO JUDGE (${rows.length}):
${JSON.stringify(rows)}`
}

const VPER = 25 // entries per judge; a bigger field is split evenly and judged side by side
const vChunks = (list) => { const n = Math.ceil(list.length / VPER) || 1, size = Math.ceil(list.length / n); return Array.from({ length: n }, (_, i) => list.slice(i * size, (i + 1) * size)).filter((c) => c.length) }
const vRow = (e) => ({ name: e.name, version: e.version || '', versionKind: e.versionKind || '', wikiTitle: e.wikiTitle, yt: e.yt || '', ytTitle: e.ytTitle || '', ytChannel: e.ytChannel || '', seconds: e.seconds || 0, flag: e.flag || '', evidence: e.evidence })

// Put the judges' verdicts on the field (asked = the names that were sent to a judge; locked(e) = the requester chose
// this entry's version). A locked version is never touched: that is the requester's veto. A rename or change replaces
// the row in place, because the seed belongs to the thing and not to the version; a dropped entry's replacement goes
// to the end of the order.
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
const ENTRY = { type: 'object', properties: {
  name: { type: 'string' }, wikiTitle: { type: 'string' }, hasImage: { type: 'boolean' }, yt: { type: 'string' }, seconds: { type: 'integer', description: 'verified length for highlight reels, else 0' },
  ytTitle: { type: 'string', description: "the clip's title exactly as oEmbed returned it; empty with no clip" }, ytChannel: { type: 'string', description: 'its channel (oEmbed author_name); empty with no clip' },
  version: { type: 'string', description: 'what represents the entry under the VERSION RULE; empty when the thing has only one version' }, versionKind: { type: 'string', enum: ['only', 'original', 'standard', 'takeover', 'requested'] },
  score: { type: 'number' }, evidence: { type: 'string', description: 'the figures behind the score, brief' } },
  required: ['name', 'wikiTitle', 'hasImage', 'yt', 'seconds', 'ytTitle', 'ytChannel', 'version', 'versionKind', 'score', 'evidence'] }
const BRACKET = { type: 'object', properties: { entries: { type: 'array', items: ENTRY }, cut: { type: 'array', items: { type: 'string' } }, notes: { type: 'string' } }, required: ['entries', 'cut', 'notes'] }
const CASE = { type: 'object', properties: { name: { type: 'string' }, stats: { type: 'string' }, case: { type: 'string' } }, required: ['name', 'stats', 'case'] }
const CASES = { type: 'object', properties: { cases: { type: 'array', items: CASE }, notes: { type: 'string' } }, required: ['cases', 'notes'] }
const CASE_RULES_TEXT = `
For EVERY entry write: "stats": one line of hard credentials, at most 120 characters, items separated by " · ", facts only with year/source context, nothing invented (use the evidence; web search to confirm). "case": 2 to 4 sentences, 40 to 80 words, the most compelling honest argument for why THIS entry wins THIS bracket under its criteria; specific and confident, like a sharp friend making the pitch; same effort for every entry; no "undisputed", "objectively the best", "no contest", "the clear winner"; no running down other entries by name. Where the requester left a comment for an entry, use its angle and facts ONLY after verifying them with web search, and rewrite in the same voice as the rest. Names exactly as given. An entry may carry a "version" (who performs the clip, which cut or portrayal is shown): the case argues for the THING named, not for one version of it; when the name does not already say who performs it, the stats line names the version shown, briefly (e.g. "sung here by Bing Crosby, 1935"); and a figure that belongs to another version of the thing must say whose it is.`

phase('Plan')
const plan = await agent(`${CONTEXT}\n\nEXISTING BRACKETS ON THE SITE (id, title, entries): ${JSON.stringify(EXISTING.map((b) => ({ id: b.id, title: b.title, count: b.count })))}${R.relatedTo ? `\nThe request form already matched this request to existing bracket ${R.relatedTo}.` : ''}\n\nPlan this bracket: a clean title, whether it is a valid public bracket (refuse personal/private ones or ones with no public record), whether it DUPLICATES an existing bracket (the same category under other words, e.g. "Top Anime" vs "Best Anime Series"; a genuinely narrower or different category is not a duplicate), the measurable scoring rule, the target size per the SIZE rule, the clip type per the CLIPS rule, a VERDICT ON EVERY MUST-HAVE (check each with web search and the Wikipedia API: is it a real public thing that is primarily part of this category? That is the whole test; accept by default and refuse only the plainly-not-in-category or not-real ones, with the reason), how the VERSION RULE below applies to this category ("versions", "versionPolicy", and in "versionAsks" every version the requester named, entry by entry), and notes on how the requester's hints shape the field. Use web search to size the category honestly.\n${VERSION}`,
  { label: 'plan', phase: 'Plan', schema: PLAN, model: 'opus' })
if (!plan.ok) return { ok: false, reason: plan.reason, plan }
const refusedMust = (plan.mustHaves || []).filter((m) => !m.accepted)
const acceptedMust = (plan.mustHaves || []).filter((m) => m.accepted).map((m) => m.name)
log(`plan: ${plan.title} · ${plan.targetSize} · ${plan.media} · ${plan.criteria.slice(0, 100)}${plan.duplicateOf ? ` · duplicate of ${plan.duplicateOf}` : ''}${refusedMust.length ? ` · refused must-haves: ${refusedMust.map((m) => m.name).join(', ')}` : ''}`)

// ---- amendment: the request is about a bracket we already have; judge its suggestions only
const target = plan.duplicateOf && EXISTING.find((b) => b.id === plan.duplicateOf)
if (target) {
  const have = new Set(target.entries.map(normName))
  const refusedNames = new Set(refusedMust.map((m) => normName(m.name)))
  const suggestions = R.entries.filter((e) => !have.has(normName(e.name)) && !refusedNames.has(normName(e.name)))
  if (!suggestions.length) return { ok: true, amend: target.id, title: target.title, additions: [], notes: 'Every suggested entry is already in the bracket; nothing to add.' }
  const judged = await agent(`${CONTEXT}\n${WIKI}\n${CLIPS}\n\nThis request is about the EXISTING bracket "${target.title}" (${target.entries.length} entries: ${JSON.stringify(target.entries)}). Its scoring rule, as best you can state it for this category: ${plan.criteria}. Judge each suggested entry below against that rule with web search: it is added only if it genuinely belongs among the current field (a must-have that plainly belongs is added; one that does not fit the category is refused with a reason). For each accepted entry: verified Wikipedia title with an image, its version under the VERSION RULE below (a suggestion that names a version is the requester's choice: versionKind "requested"), and a verified clip of type "${plan.media}" (empty when "none") with the title and channel oEmbed returned. Put refused ones in "cut" with the reason in notes.\n${VERSION}\n\nSUGGESTIONS: ${JSON.stringify(suggestions)}`,
    { label: 'judge-suggestions', phase: 'Build', schema: BRACKET, model: 'opus' })
  if (!judged.entries.length) return { ok: true, amend: target.id, title: target.title, additions: [], cut: judged.cut, notes: judged.notes }
  const addCases = await agent(`${CONTEXT}\n${CASE_RULES_TEXT}\n\nBRACKET TITLE: ${target.title}\nCRITERIA: ${plan.criteria}\nENTRIES (name, version, evidence): ${JSON.stringify(judged.entries.map((e) => ({ name: e.name, version: e.version || undefined, evidence: e.evidence })))}\nREQUESTER COMMENTS (verify before using): ${JSON.stringify(suggestions.map((s) => ({ name: s.name, comment: s.comment })))}`,
    { label: 'cases-for-additions', phase: 'Cases', schema: CASES, model: 'opus' })
  const byN = Object.fromEntries(addCases.cases.map((c) => [normName(c.name), c]))
  const additions = judged.entries.map((e) => ({ name: e.name, wikiTitle: e.wikiTitle, yt: e.yt || undefined, stats: byN[normName(e.name)]?.stats || '', case: byN[normName(e.name)]?.case || '', evidence: e.evidence }))
  log(`amend ${target.title}: +${additions.length}, refused ${judged.cut.length}`)
  return { ok: true, amend: target.id, title: target.title, additions, cut: judged.cut, notes: [judged.notes, addCases.notes].join('\n\n') }
}

phase('Build')
const draft = await agent(`${CONTEXT}\n${WIKI}\n${CLIPS}\n\nPLAN: ${JSON.stringify(plan)}\n\nBuild the ranked field under the plan's criteria (web search for the figures). GUARANTEED entries (verified must-haves): ${JSON.stringify(acceptedMust)}; refused must-haves (leave out): ${JSON.stringify(refusedMust.map((m) => m.name))}. Hints steer the category. Final count = targetSize unless the category genuinely cannot support it with real contenders (then fewer, say so in notes). Every entry: verified Wikipedia title with an image, named and shown in the version the VERSION RULE below calls for (fill "version" and "versionKind"), and a verified clip of type "${plan.media}" (empty when "none") with "ytTitle" and "ytChannel" exactly as oEmbed returned them. Names short and recognizable.\n${VERSION}`,
  { label: 'build', phase: 'Build', schema: BRACKET, model: 'sonnet' })
const checked = await agent(`${CONTEXT}\n${WIKI}\n${CLIPS}\n\nPLAN: ${JSON.stringify(plan)}\n\nYou are the independent checker of the draft field below. (1) Criteria applied honestly: spot-check 8 scores with web search, fix wrong figures, re-rank, make sure no obvious contender is missing and no filler is in; must-haves present. (2) Run the Wikipedia API check on ALL entries; fix missing/disambiguation/imageless. (3) Re-run the oEmbed check on ALL ids, and the length check for highlight reels; replace failures and wrong videos; return "ytTitle" and "ytChannel" for every clip as oEmbed gave them. (4) The VERSION RULE below on every entry: score the thing by its best figures, but the version shown follows the rule, never the score. Do not re-credit an entry to whichever version charts or sells best; fix names, versions and clips that break the rule, and leave out anything the rule says is not a member (an independent version judge reviews your field next). Return the corrected field in the same shape.\n${VERSION}\n\nDRAFT:\n${JSON.stringify(draft)}`,
  { label: 'check', phase: 'Build', schema: BRACKET, model: 'opus' })
log(`field: ${checked.entries.length} entries, ${checked.entries.filter((e) => e.yt).length} clips`)

// ---- versions: an independent judge has the last word on which version of each entry is shown. The script flags clip
// titles that smell of an alternate cut; what the requester asked for, by name or by clip, is never touched
phase('Versions')
const reqClips = new Set((R.entries || []).map((e) => e.yt).filter(Boolean))
const tag = (list) => list.map((e) => ({ ...e, flag: e.yt && !reqClips.has(e.yt) ? flagOf(e.ytTitle, e.name) : '' }))
// the veto needs two stages to agree: the planner read a version ask for this entry out of the request, and the
// builder or checker marked the entry as following it. A stray "requested" mark alone locks nothing.
const askedFor = (name) => (plan.versionAsks || []).some((a) => { const x = ` ${normName(a.entry)} `, n = ` ${normName(name)} `; return String(a.entry).trim() === '*' || (x.trim() && n.trim() && (n.includes(x) || x.includes(n))) }) // whole words: "Silent Night - The Temptations" matches an ask about "Silent Night"
const locked = (e) => e.versionKind === 'requested' && askedFor(e.name)
let field = tag(checked.entries), versionCalls = [], versionNotes = ''
const toJudge = plan.versions ? field : field.filter((e) => e.flag) // a category without versions still gets its flagged clips looked at
if (toJudge.length) {
  const chunks = vChunks(toJudge)
  const judged = (await parallel(chunks.map((rows, i) => async () => {
    const others = field.map((e) => e.name).filter((n) => !rows.some((r) => r.name === n))
    const share = (checked.cut || []).filter((_, k) => k % chunks.length === i) // each judge gets its own slice of the just-missed list, so two of them cannot hand out the same replacement
    const ask = () => agent(versionPrompt(plan, rows.map(vRow), others, share), { label: `versions:${i + 1}/${chunks.length}`, phase: 'Versions', schema: VERDICTS, model: 'opus' })
    return (await ask()) || (await ask()) // one retry: an unjudged chunk would let wrong versions through
  }))).filter(Boolean)
  const verdicts = judged.flatMap((j) => j.verdicts)
  const applied = applyVerdicts(field, verdicts, toJudge.map((e) => e.name), locked)
  field = tag(applied.field)
  versionCalls = applied.calls
  const explained = new Set(verdicts.filter((v) => v.clipNote).map((v) => v.yt))
  const loose = field.filter((e) => e.flag && !explained.has(e.yt)).map((e) => `${e.name} ("${e.ytTitle}")`)
  const clipless = plan.media === 'none' ? [] : field.filter((e) => !e.yt).map((e) => e.name)
  versionNotes = [`VERSIONS: ${versionCalls.length ? versionCalls.map((c) => `${c.was} -> ${c.verdict}${c.name && c.name !== c.was ? ` "${c.name}"` : ''}: ${c.why}`).join(' | ') : 'every entry kept as built'}`,
    loose.length ? `Clip titles still flagged with no explanation: ${loose.join('; ')}` : '', clipless.length ? `No clip: ${clipless.join('; ')}` : '', ...judged.map((j) => j.notes)].filter(Boolean).join('\n')
  log(`versions: ${toJudge.length} judged, ${versionCalls.length} call(s)${loose.length ? `, ${loose.length} clip flag(s) unexplained` : ''}`)
} else log('versions: nothing to judge (no versions in this category and no flagged clip titles)')

phase('Cases')
const CASE_RULES = CASE_RULES_TEXT
const casesDraft = await agent(`${CONTEXT}\n${CASE_RULES}\n\nBRACKET TITLE: ${plan.title}\nCRITERIA: ${plan.criteria}\nENTRIES (name, version, evidence): ${JSON.stringify(field.map((e) => ({ name: e.name, version: e.version || undefined, evidence: e.evidence })))}`,
  { label: 'write-cases', phase: 'Cases', schema: CASES, model: 'sonnet' })
const cases = await agent(`${CONTEXT}\n${CASE_RULES}\n\nYou are the fact-checker and editor. Check the cases below for the bracket "${plan.title}" (criteria: ${plan.criteria}): every entry has a row with the exact name; verify at least 10 stats lines plus anything doubtful with web search and fix or remove what you cannot confirm; enforce the limits and the voice rules; make sure any requester-comment claims that made it in were verified. Return the corrected full set.\n\nENTRIES (name, version): ${JSON.stringify(field.map((e) => ({ name: e.name, version: e.version || undefined })))}\n\nDRAFT:\n${JSON.stringify(casesDraft)}`,
  { label: 'check-cases', phase: 'Cases', schema: CASES, model: 'opus' })

const byName = Object.fromEntries(cases.cases.map((c) => [c.name.toLowerCase(), c]))
const entries = field.map((e) => ({ name: e.name, wikiTitle: e.wikiTitle, yt: e.yt || undefined, stats: byName[e.name.toLowerCase()]?.stats || '', case: byName[e.name.toLowerCase()]?.case || '', evidence: e.evidence, seconds: e.seconds, version: e.version || undefined }))
log(`cases: ${entries.filter((e) => e.case).length}/${entries.length}`)
return { ok: true, title: plan.title, criteria: plan.criteria, media: plan.media, entries, cut: checked.cut, mustHaves: plan.mustHaves, versionCalls, notes: [plan.notes, checked.notes, versionNotes, cases.notes].filter(Boolean).join('\n\n') }
