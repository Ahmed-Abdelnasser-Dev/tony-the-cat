const LINE = 12;

/** A project name in at most two short lines. The end stays, because that is where names differ. */
export function shortName(name: string): string[] {
  const letters = [...name];
  if (letters.length <= LINE) return [name];
  const words = name.split(/(?<=[-_ .])/);
  let first = "";
  while (words.length > 0 && [...(first + words[0]).trim()].length <= LINE) first += words.shift();
  if (!first) {
    const word = [...(words.shift() ?? "")];
    first = word.length > LINE ? `${word.slice(0, LINE - 1).join("")}…` : word.join("");
  }
  const rest = [...words.join("")];
  if (rest.length === 0) return [first];
  if (rest.length <= LINE) return [first, rest.join("")];
  let last = "";
  while ([...(words[words.length - 1] + last)].length < LINE) last = words.pop() + last;
  return [first, `…${last || rest.slice(1 - LINE).join("")}`];
}
