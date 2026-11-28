// Self-check for the bracket logic: node test-bracket.js
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildBracket, nextMatch, setWinner, champion, roundName, youtubeId } from "./src/bracket.js";
import { layoutBracket } from "./src/layout.js";
import { dimensions, isPrivateAddress } from "./src/imagecheck.js";
import { ANIMALS, animalName, cleanName, pickAnimal, roster } from "./src/who.js";

for (let n = 2; n <= 70; n++) {
  for (let trial = 0; trial < 20; trial++) {
    const rounds = buildBracket(n);
    const seen = rounds[0].flatMap((mt) => [mt.a, mt.b]).filter((x) => x !== null);
    assert.deepEqual(seen.sort((x, y) => x - y), [...Array(n).keys()], `every entry placed once (n=${n})`);
    let played = 0, next;
    while ((next = nextMatch(rounds))) {
      const mt = rounds[next.r][next.m];
      setWinner(rounds, next.r, next.m, Math.random() < 0.5 ? mt.a : mt.b);
      played++;
    }
    assert.equal(played, n - 1, `n-1 real matchups, byes never voted on (n=${n})`);
    assert.notEqual(champion(rounds), null, `champion decided (n=${n})`);
  }
}

assert.equal(roundName(buildBracket(16), 0), "Round of 16");
assert.equal(roundName(buildBracket(16), 3), "Final");
assert.equal(youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10"), "dQw4w9WgXcQ");
assert.equal(youtubeId("https://youtu.be/dQw4w9WgXcQ?si=abc"), "dQw4w9WgXcQ");
assert.equal(youtubeId("https://music.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
assert.equal(youtubeId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
assert.equal(youtubeId("Hey Jude"), null);

// picture layout: every slot inside the canvas, no two slots overlapping, one slot per entry
// still in each round, champion present
for (const n of [2, 3, 4, 5, 8, 13, 32, 37, 64, 128, 200, 256]) {
  const rounds = buildBracket(n);
  let next;
  while ((next = nextMatch(rounds))) { const mt = rounds[next.r][next.m]; setWinner(rounds, next.r, next.m, mt.a); }
  const L = layoutBracket(rounds);
  const { slotW: SLOT_W, slotH: SLOT_H } = L;
  assert.ok(L.height < 13000, `picture height sane (n=${n}: ${L.height})`);
  assert.notEqual(L.champion, null, `champion in layout (n=${n})`);
  for (const s of L.slots) assert.ok(s.x >= 0 && s.y >= 0 && s.x + SLOT_W <= L.width && s.y + SLOT_H <= L.height, `slot inside canvas (n=${n})`);
  const overlap = (p, q) => p !== q && Math.abs(p.x - q.x) < SLOT_W && Math.abs(p.y - q.y) < SLOT_H;
  assert.ok(!L.slots.some((p) => L.slots.some((q) => overlap(p, q))), `no overlapping slots (n=${n})`);
  const size = 2 ** rounds.length;
  assert.equal(L.slots.length, 2 * size - 2, `one slot per entry per round (n=${n})`);
}

// image header sniffing (sizes read without decoding) and private-address detection
const png = Buffer.alloc(33); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(12000, 16); png.writeUInt32BE(9000, 20);
assert.deepEqual(dimensions(png), [12000, 9000]);
const gif = Buffer.from("GIF89a\x40\x01\xf0\x00\x00\x00\x00", "latin1");
assert.deepEqual(dimensions(gif), [320, 240]);
const jpg = Buffer.from("ffd8" + "ffe000104a46494600010100000100010000" + "ffc0000b08" + "0100" + "0180" + "03", "hex");
assert.deepEqual(dimensions(jpg), [384, 256]);
const webp = Buffer.alloc(32); webp.write("RIFF", 0, "latin1"); webp.write("WEBP", 8, "latin1"); webp.write("VP8X", 12, "latin1"); webp.writeUIntLE(1343, 24, 3); webp.writeUIntLE(755, 27, 3);
assert.deepEqual(dimensions(webp), [1344, 756]);
assert.equal(dimensions(Buffer.from("<html>not an image at all</html>")), null);
for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.10", "169.254.169.254", "0.0.0.0", "::1", "fe80::1", "fd00::5", "::ffff:192.168.1.1", "224.0.0.1"]) assert.ok(isPrivateAddress(ip), `${ip} is private`);
for (const ip of ["8.8.8.8", "68.117.151.145", "2606:4700::1111", "172.32.0.1", "::ffff:1.2.3.4"]) assert.ok(!isPrivateAddress(ip), `${ip} is public`);

// who is who: twenty animals, names safe to show, one animal per person while they last
const ICONS = ANIMALS.map(([icon]) => icon);
assert.equal(new Set(ICONS).size, 20, "twenty different animals");
assert.equal(animalName("🦊"), "Fox");
assert.equal(animalName("<b>"), "", "only the twenty are animals");
assert.equal(cleanName("  Brad" + String.fromCodePoint(0x202e, 7, 0x200b) + "  "), "Brad", "invisible and direction-flipping characters stripped");
assert.equal([...cleanName("🦊".repeat(30))].length, 20, "capped at 20 characters, never half an emoji");
assert.equal(cleanName(undefined), "");
assert.equal(pickAnimal(["🐼"], new Set(["🦊"])), "🐼", "a free animal is yours");
assert.equal(pickAnimal(["🦊", "🦁"], new Set(["🦊"])), "🦁", "asking for a taken one keeps the one you have");
assert.equal(pickAnimal(["🦊"], new Set(["🦊"])), "🐼", "with none of your own, a taken one becomes the first free one");
assert.equal(pickAnimal(["<img onerror=x>", undefined], new Set()), "🦊", "anything else is ignored");
assert.ok(animalName(pickAnimal(["🦊"], new Set(ICONS))), "a full house doubles up rather than failing");
{
  const players = [{ id: "u1", name: "Zed", icon: "🦊" }, { id: "u2", name: "amy", icon: "🐼" }, { id: "u1", name: "Zed", icon: "🦊" }]; // u1 has two tabs open
  const votes = { u1: { side: "a", name: "Zed", icon: "🦊" }, u9: { side: "b", name: "Gone", icon: "🐸" }, old: { side: "b", name: "x" } }; // "old": a vote saved before animals existed
  const live = roster(players, votes, "u2", true);
  assert.deepEqual(live.map((p) => [p.name, p.side, p.voted, p.me]), [["amy", null, false, true], ["Gone", "b", true, false], ["Zed", "a", true, false]],
    "one row per person in name order, sides shown, a voter who left still listed");
  assert.ok(!/u1|u2|u9/.test(JSON.stringify(live)), "ids never leave the server");
  assert.deepEqual(roster(players, votes, "u2", false).map((p) => [p.name, p.side, p.voted]), [["amy", null, null], ["Gone", null, null], ["Zed", null, null]],
    "sides hidden: not even who has voted (the live totals would give each side away)");
}

// the research workflow's clip-title flags and verdict bookkeeping, lifted from the script itself
{
  const src = fs.readFileSync(new URL("./deploy/research-workflow.js", import.meta.url), "utf8");
  const block = src.slice(src.indexOf("// <version-stage>"), src.indexOf("// </version-stage>"));
  assert.ok(block.length > 1000, "version-stage block found");
  const normName = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const { flagOf, applyVerdicts, vChunks } = new Function("normName", "CONTEXT", "WIKI", "CLIPS", `${block}; return { flagOf, applyVerdicts, vChunks }`)(normName, "", "", "");
  assert.equal(flagOf("The Temptations - Silent Night (Extended Version / Visualizer)", "Silent Night - The Temptations"), "extended, version");
  assert.equal(flagOf("Wings - Live And Let Die", "Live and Let Die - Wings"), "", "a word from the entry's own name is not a flag");
  assert.equal(flagOf("Queen - Bohemian Rhapsody (Official Video Remastered)", "Bohemian Rhapsody - Queen"), "", "an ordinary official title is clean");
  assert.equal(flagOf("Freddy Krueger But It's Robert Englund's Natural Voice", "Freddy Krueger"), "but it's");
  assert.equal(flagOf("Bee Gees - Stayin' Alive (Live)", "Stayin' Alive - Bee Gees"), "live", "only a whole word of the name hides a flag");
  assert.equal(flagOf("Imagine Dragons - Demons (Demo)", "Demons - Imagine Dragons"), "demo");
  assert.equal(flagOf("Nirvana - The Man Who Sold the World (MTV Unplugged)", "The Man Who Sold the World"), "unplugged");
  assert.deepEqual(vChunks(Array.from({ length: 64 }, (_, i) => i)).map((c) => c.length), [22, 22, 20], "a big field is split evenly");
  const E = (name, o) => ({ name, wikiTitle: name, hasImage: true, yt: "old", ytTitle: "", ytChannel: "", seconds: 0, version: "", versionKind: "original", evidence: "e", ...o });
  const V = (was, verdict, o) => ({ was, verdict, why: "w", name: was, version: "v", versionKind: "standard", wikiTitle: "", hasImage: true, yt: "new", ytTitle: "t", ytChannel: "c", seconds: 0, clipNote: "", evidence: "e2", ...o });
  const field = [E("Kept"), E("Asked", { versionKind: "requested" }), E("Carol - Cover"), E("Carol Two - Singer"), E("Outsider"), E("Unseen")];
  const { field: out, calls } = applyVerdicts(field, [V("Kept", "keep", { yt: "old" }), V("Asked", "change", { name: "Asked Else" }), V("Carol - Cover", "change", { name: "Carol" }),
    V("Carol Two - Singer", "rename", { name: "Carol Two", yt: "old" }), V("Outsider", "drop", { name: "Next Up" })], field.map((e) => e.name));
  assert.deepEqual(out.map((e) => [e.name, e.yt]), [["Kept", "old"], ["Asked", "old"], ["Carol", "new"], ["Carol Two", "old"], ["Unseen", "old"], ["Next Up", "new"]],
    "a requested version is never touched; a change takes the new clip; a rename keeps its clip; a replacement goes last");
  assert.deepEqual(calls.map((c) => c.verdict), ["requested", "change", "rename", "drop", "unjudged"]);
  // the veto is the caller's to grant: a "requested" mark that the plan does not back up locks nothing
  assert.equal(applyVerdicts([E("Asked", { versionKind: "requested" })], [V("Asked", "change", { name: "Asked Else" })], ["Asked"], () => false).field[0].name, "Asked Else");
  // a keep that only swaps the clip, and a name freed by a later entry going to an earlier one
  const swapped = applyVerdicts([E("Song")], [V("Song", "keep", { yt: "plain", clipNote: "the old clip was a live cut" })], ["Song"]);
  assert.deepEqual([swapped.field[0].yt, swapped.calls[0].verdict], ["plain", "clip"]);
  const freed = applyVerdicts([E("Carol - Singer"), E("Carol")], [V("Carol - Singer", "rename", { name: "Carol", yt: "old" }), V("Carol", "change", { name: "Carol (Rock Band)" })], ["Carol - Singer", "Carol"]);
  assert.deepEqual(freed.field.map((e) => e.name), ["Carol", "Carol (Rock Band)"], "a rename onto a name another entry is giving up loses nobody");
  const clash = applyVerdicts([E("A - X"), E("A")], [V("A - X", "rename", { name: "A", yt: "old" }), V("A", "keep", { yt: "old" })], ["A - X", "A"]);
  assert.deepEqual([clash.field.map((e) => e.name), clash.calls.map((c) => c.verdict)], [["A"], ["merged"]], "a rename onto a name that stays taken is merged, and says so");
}
// the research workflow's control flow, run whole with stub agents in place of the real ones
{
  const src = fs.readFileSync(new URL("./deploy/research-workflow.js", import.meta.url), "utf8");
  const settle = (f) => Promise.resolve().then(f).catch(() => null); // the runtime turns a stage that throws into null
  const dryRun = async (args, answer) => {
    const calls = [];
    const agent = async (prompt, opts) => { const c = { prompt, ...opts }; calls.push(c); return answer(c); };
    const pipeline = (items, ...stages) => Promise.all(items.map((item, i) => settle(async () => { let v = item; for (const s of stages) v = await s(v, item, i); return v; })));
    const body = new (async () => {}).constructor("args", "agent", "parallel", "pipeline", "phase", "log", src.replace("export const meta", "const meta"));
    return { result: await body(args, agent, (thunks) => Promise.all(thunks.map(settle)), pipeline, () => {}, () => {}), calls };
  };
  const given = (c, marker) => JSON.parse(c.prompt.slice(c.prompt.lastIndexOf(marker) + marker.length).split("\n")[0]); // the JSON a prompt hands its agent
  const F = (name, o) => ({ name, wikiTitle: name, hasImage: true, version: "Choir, 1960", versionKind: "standard", score: 1, evidence: "e", ...o });
  const plan = { title: "Best Christmas Carol", sizeNote: "", duplicateOf: "", mustHaves: [], ok: true, reason: "", criteria: "c", targetSize: 30, media: "songs", versions: true, versionPolicy: "",
    versionAsks: [{ entry: "Silent Night", version: "The Temptations version please" }], notes: "" };
  const request = { title: "Best Christmas carols", size: "medium", media: "songs", existing: [], entries: [{ name: "Silent Night", must: true, comment: "The Temptations version please" }, { name: "Carol 8", yt: "REQUESTCLIP" }] };
  const field = [F("Silent Night", { version: "The Temptations, 1980", versionKind: "requested" }), F("Carol 2 - Singer"), F("Carol 3"), F("Outsider"), ...Array.from({ length: 26 }, (_, i) => F(`Carol ${i + 5}`))];
  const stub = (twist = {}) => (c) => {
    const kind = c.label.split(":")[0];
    if (kind in twist) return twist[kind](c);
    if (kind === "plan") return plan;
    if (kind === "field") return { entries: field, cut: ["Next Up"], notes: "" };
    if (kind === "field-check") return given(c, "DRAFT:\n");
    if (kind === "judge-suggestions") return { entries: given(c, "SUGGESTIONS: ").map((s) => F(s.name)), cut: [], notes: "" };
    if (kind === "versions") return { notes: "", verdicts: JSON.parse(c.prompt.match(/ENTRIES TO JUDGE \(\d+\):\n(.*)$/s)[1]).map((r) => ({ was: r.name, why: "w", hasImage: true, ...r,
      ...(r.name === "Silent Night" ? { verdict: "keep", version: "Bing Crosby, 1935" } : r.name === "Carol 12" ? { verdict: "keep", version: "King's College Choir, 1958" } : r.name === "Carol 2 - Singer" ? { verdict: "rename", name: "Carol 2" }
        : r.name === "Carol 3" ? { verdict: "change", version: "King's College Choir, 1958" } : r.name === "Outsider" ? { verdict: "drop", name: "Next Up" } : { verdict: "keep" }) })) };
    if (kind === "entries") return { notes: "", entries: given(c, "\nENTRIES: ").filter((e) => e.name !== "Carol 20").map((e) => ({ name: e.name === "Carol 9" ? "Carrol 9" : e.name, yt: e.name === "Carol 8" ? "REQUESTCLIP" : `yt ${e.name}`,
      ytTitle: /^Carol [678]$/.test(e.name) ? `${e.name} (Live)` : e.name, ytChannel: "ch", seconds: 0, version: e.version, clipNote: "", stats: `stats ${e.name}`, case: "case" })) };
    if (kind === "verify") return { notes: "", entries: given(c, "DRAFT:\n").map(({ flag, missing, ...r }) => missing ? { ...r, yt: "late", ytTitle: "", ytChannel: "", seconds: 0, version: "", clipNote: "", stats: "late", case: "case" }
      : r.name === "Carol 6" ? { ...r, clipNote: `"${flag}" is how the hit was recorded` } : r.name === "Carol 10" ? { ...r, version: "Other Choir, 1970", clipNote: "the named one has no clip" } : r.name === "Silent Night" ? { ...r, version: "Bing Crosby" } : r) };
  };

  const { result, calls } = await dryRun(request, stub());
  const order = calls.map((c) => c.label), E = Object.fromEntries(result.entries.map((e) => [e.name, e]));
  assert.deepEqual(order.slice(0, 5), ["plan", "field", "field-check", "versions:1/2", "versions:2/2"], "the version of every entry is settled before any clip is looked for");
  assert.deepEqual(order.slice(5).sort(), ["entries:1/3", "entries:2/3", "entries:3/3", "verify:1/3", "verify:2/3", "verify:3/3"], "30 entries are three chunks, each built and then checked");
  for (const c of calls) {
    assert.match(c.prompt, /accuracy outranks speed/i, `${c.label} is told that accuracy outranks speed`);
    assert.equal(c.model, c.label === "field" || c.label.startsWith("entries:") ? "sonnet" : "opus", `${c.label}: sonnet builds, opus plans and checks, nothing is left to the session's model`);
    assert.equal(/CLIP RULES:/.test(c.prompt), /^(entries|verify):/.test(c.label), `${c.label}: only the per-entry stages handle clips`);
  }
  assert.deepEqual(Object.keys(result), ["ok", "title", "criteria", "media", "entries", "cut", "mustHaves", "versionCalls", "notes"]);
  assert.deepEqual(result.entries.map((e) => e.name), ["Silent Night", "Carol 2", "Carol 3", ...Array.from({ length: 26 }, (_, i) => `Carol ${i + 5}`), "Next Up"], "seed order kept; a replacement goes last");
  assert.ok(result.entries.every((e) => e.wikiTitle && e.yt && e.stats && e.case && e.evidence && e.version && e.versionKind), "every entry comes back whole");
  assert.deepEqual([E["Silent Night"].version, E["Silent Night"].versionKind], ["The Temptations, 1980", "requested"], "neither the judge nor a checker moves the version the requester asked for");
  assert.equal(E["Carol 12"].version, "King's College Choir, 1958", "a keep may name the rendition exactly: taken, and noted rather than counted as a call");
  assert.ok(result.notes.includes("RENDITIONS THE JUDGE NAMED: Carol 12: King's College Choir, 1958"));
  assert.match(calls.find((c) => c.label === "entries:1/3").prompt, /"name":"Carol 3","version":"King's College Choir, 1958"/, "the chunk is handed the judge's version to find");
  assert.deepEqual([E["Carol 9"].stats, E["Carol 20"].stats], ["stats Carol 9", "late"], "a row under a misspelt name is matched by position; a row the builder lost is the checker's to write");
  assert.equal(E["Carol 10"].version, "Other Choir, 1970", "a checker may re-pick the rendition of a many-version standard");
  assert.deepEqual(result.versionCalls.map((c) => `${c.was}: ${c.verdict}`), ["Carol 2 - Singer: rename", "Carol 3: change", "Outsider: drop", "Carol 10: rendition"]);
  assert.match(calls.find((c) => c.label.startsWith("verify:") && c.prompt.includes('"Carol 6"')).prompt, /"flag":"live"/, "a flagged clip title is put to the checker");
  assert.match(result.notes, /flagged with no explanation: Carol 7 \("Carol 7 \(Live\)"\)\n/, "only the unexplained flag is reported: Carol 6 has its reason, Carol 8 is the requester's own clip");

  // a request about a bracket the site already has: the suggestions that hold up go through the same per-entry work
  const amended = await dryRun({ ...request, existing: [{ id: "abc", title: "Carols", count: 1, entries: ["Silent Night"] }], entries: [{ name: "silent night" }, { name: "Deck the Halls" }] }, stub({ plan: () => ({ ...plan, duplicateOf: "abc" }) }));
  assert.deepEqual(amended.calls.map((c) => c.label), ["plan", "judge-suggestions", "entries:1/1", "verify:1/1"]);
  assert.deepEqual([amended.result.amend, amended.result.additions.map((e) => [e.name, e.yt, e.stats])], ["abc", [["Deck the Halls", "yt Deck the Halls", "stats Deck the Halls"]]]);

  // an agent that does not come back is asked once more; after that the run stops rather than pass unchecked work on
  let asked = 0;
  await assert.rejects(dryRun(request, stub({ verify: (c) => (c.label === "verify:2/3" ? (asked++, null) : stub()(c)) })), /Chunk 2 of 3 did not come back built and checked/);
  assert.equal(asked, 2);
  await assert.rejects(dryRun(request, stub({ "field-check": () => null })), /The field checker did not return, twice/);
  // the judge alone is a record and never a gate: one that never answers leaves its entries unjudged, and the build goes on
  const unjudged = await dryRun(request, stub({ versions: (c) => (c.label === "versions:2/2" ? null : stub()(c)) }));
  assert.deepEqual([unjudged.result.entries.length, unjudged.result.versionCalls.filter((c) => c.verdict === "unjudged").length, unjudged.calls.filter((c) => c.label === "versions:2/2").length], [30, 15, 2]);
}
console.log("bracket ok");
