// Who is who in a room: a name and one of twenty animals per person, and the list of people everyone
// is shown. Pure (no I/O), shared by the room and the page, so it can be checked without a server.

export const ANIMALS = [
  ["🦊", "Fox"], ["🐼", "Panda"], ["🐸", "Frog"], ["🐙", "Octopus"], ["🦉", "Owl"],
  ["🐧", "Penguin"], ["🐨", "Koala"], ["🦁", "Lion"], ["🐷", "Pig"], ["🐵", "Monkey"],
  ["🦄", "Unicorn"], ["🐢", "Turtle"], ["🦖", "T-Rex"], ["🐝", "Bee"], ["🦈", "Shark"],
  ["🦔", "Hedgehog"], ["🐱", "Cat"], ["🐶", "Dog"], ["🦆", "Duck"], ["🐳", "Whale"],
];
const ICONS = ANIMALS.map(([icon]) => icon);
export const animalName = (icon) => ANIMALS.find(([a]) => a === icon)?.[1] || "";

// Characters nobody can see but that can break a line or flip its direction: control, zero-width and
// bidi marks. Listed as code point ranges so that no invisible character sits in this file.
const INVISIBLE = [[0x00, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x202f], [0x2060, 0x206f], [0xfeff, 0xfeff]];
const visible = (ch) => { const c = ch.codePointAt(0); return !INVISIBLE.some(([from, to]) => c >= from && c <= to); };

// A typed name, made safe to show to everyone: invisible characters out, trimmed, at most 20
// characters (counted by code point, so an emoji is never cut in half). Empty is fine: the animal's
// own name stands in.
export function cleanName(s) {
  const shown = [...String(s ?? "")].filter(visible).join("").trim();
  return [...shown].slice(0, 20).join("").trim();
}

// The animal a person gets: the first of their wishes (what they asked for, then what they already
// have) that nobody else holds, else the first free animal. Anything that is not one of the twenty
// is ignored. With more people than animals the room doubles up.
export function pickAnimal(wishes, taken) {
  const real = wishes.filter((w) => ICONS.includes(w));
  return real.find((w) => !taken.has(w)) || ICONS.find((icon) => !taken.has(icon)) || real[0] || ICONS[Math.floor(Math.random() * ICONS.length)];
}

// What one person is shown about the room: everyone present, plus anyone who voted in this match and
// then left (their animal is still on a card), as { icon, name, me, voted, side }. Without showSides
// both side and voted are null: the running totals are public, so "who has voted" lighting up one
// person at a time would give each side away. Ids never leave the server. In name order, so the
// list reads the same on every screen and nobody jumps around when someone reconnects.
export function roster(players, votes, meId, showSides) {
  const seen = new Map();
  for (const p of players) if (!seen.has(p.id)) seen.set(p.id, p);
  for (const [id, v] of Object.entries(votes)) if (!seen.has(id) && v.icon) seen.set(id, { id, name: v.name, icon: v.icon, gone: true });
  return [...seen.values()].map((p) => {
    const side = votes[p.id]?.side || null;
    return { icon: p.icon, name: p.name, me: p.id === meId, voted: showSides ? !!side : null, side: showSides ? side : null, ...(p.gone ? { gone: true } : {}) };
  }).sort((x, y) => x.name.localeCompare(y.name, "en", { sensitivity: "base" }) || x.icon.localeCompare(y.icon));
}
