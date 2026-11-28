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
console.log("bracket ok");
