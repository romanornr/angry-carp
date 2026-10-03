/**
 * Finds links in plain text the way Sublime's MDM does, so body.links for plain-text mail can match upstream rules.
 * MQL evidence only. It copies Sublime's gaps too, such as ignoring .pl and .app hosts without a scheme,
 * so Angry Carp's own link observations must not use it.
 * Built from observations of Sublime's analyzer on synthetic text (mql/testdata/fields/plain-links-reference.json).
 * Sublime's MDM URL regex is not published. Its Strelka fork adopted that regex's shape in
 * https://github.com/sublime-security/strelka/commit/9b527d4ce6bb50a0cfe1271a204f4edf579b634b ("Tighten URL regex to match MDM validation regex").
 * This is an independent reimplementation of the observed behaviour, not a copy of that code.
 *
 * Behaviour:
 * - Links with a lowercase http or https scheme accept any dotted host or IPv4 address.
 * - Links without that scheme need a final domain label on Sublime's allowlist, checked case-insensitively.
 *   Other schemes such as ftp:// or hxxp:// therefore yield only the host part, and bare IP addresses yield nothing.
 * - Email addresses are links too, with any final label, listed after all URLs. A mailto: prefix is kept and its query dropped.
 * - Trailing dots and question marks are trimmed, and so is one trailing ], & or !. Parentheses, slashes and equals signs are kept.
 * - Text the observations do not settle marks the result uncertain, so callers can report extraction as unavailable.
 */

// Final labels Sublime accepts on links without a scheme, observed on 2026-09-29 by probing every IANA ending.
// A curated list, not the full root zone: it rejects .app, .zip, .pl, .py and 1,357 others.
const allowedEndings = new Set(('ac ad ae af ag ai al am aq ar as at au aw ax az ba bb be bf bg bh bi biz bj bm bn bo br bs bt bw bz ca cf cfd ch ci cl cm cn co com '
  + 'cr cw cx cy cz de dev dj dk dm dz ec edu ee eg es et eu fi fj fm fo fr ga gd ge gf gg gh gi gl gm gn gov gp gq gr gs gw gy hk hm hn hr ht hu ie il im in '
  + 'info int io iq it je jo jp ke ki km kn kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc me mg mh mk mn mo mq mr ms mt mu mv mw mx my mz nc ne net nf ng '
  + 'ni nl no nr nu nz om org pa pe pf ph pk pm pn pt pw qa re ro rs ru rw sa sb sc se sg sk sl sm sn sr sv sx sz tc td tg tj tk tl tm tn to tr tt tv tw tz ua '
  + 'ug uk us wf zw').split(' '));

const label = '[a-zA-Z0-9](?:[a-zA-Z0-9_-]{0,61}[a-zA-Z0-9])?';
const octet = '(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])';
const rest = `(?::[0-9]{1,5})?(?:/[-a-zA-Z0-9()\\[\\]$@:;%_+.~&/*!]*)?(?:\\?[-a-zA-Z0-9@\\[\\]:;%_+.~&/=*]*)?(?:#[-a-zA-Z0-9()@:%_+.~&/=?*]*)?`;
const schemed = `https?://(?:[-a-zA-Z0-9_]+:[-a-zA-Z0-9_]+@)?(?:${octet}(?:\\.${octet}){3}|(?:${label}\\.)+${label})${rest}`;
const bare = `(?<![\\w.@-])(?:${label}\\.)+(${label})${rest}`;
const url = new RegExp(`(?:(${schemed})|${bare})(?!\\w)`, 'g');
const email = new RegExp(`(?<![\\w.%+-])((?:mailto:)?[a-zA-Z0-9._%+-]+@(?:${label}\\.)+(${label}))(?![\\w@])`, 'g');

// Last characters not yet observed. Every other final character was checked against Sublime.
const uncheckedEnd = /[%(#]$/u;
const nonAscii = /\P{ASCII}/u;

// Index is the character offset of the link's first occurrence in the text.
export type PlainTextLink = { kind: 'web'; text: string; index: number } | { kind: 'mailto'; text: string; index: number; domain: string };

export function findPlainTextLinks(text: string): { links: PlainTextLink[]; uncertain: boolean } {
  const web: { text: string; index: number }[] = [];
  const mail: PlainTextLink[] = [];
  const spans: { start: number; end: number }[] = [];
  let uncertain = false;

  for (const match of text.matchAll(url)) {
    const ending = match[2];
    if (ending !== undefined && !allowedEndings.has(ending.toLowerCase())) continue;
    const before = text[(match.index ?? 0) - 1] ?? '';
    const after = text[(match.index ?? 0) + match[0].length] ?? '';

    // Bare host directly before @ is local part of email address. Only email pass reports it.
    if (ending !== undefined && after === '@') continue;
    spans.push({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length });

    // Sublime trims one trailing ], & or !, as in "page]". Combinations such as "a])" gave unexplained results.
    const tail = /[.?&!\])]*$/u.exec(match[0])?.[0] ?? '';
    let found = match[0].replace(/[.?]+$/u, '');
    if (/^[&!\]]$/u.test(tail)) found = found.slice(0, -1);
    else if (/[&!\]]/u.test(tail)) uncertain = true;

    // Non-ASCII letter glued to bare host, as in bücher.de, was never observed. Spaces and symbols before links were.
    if ((ending !== undefined && nonAscii.test(before) && /[\p{L}\p{M}\p{N}]/u.test(before)) || uncheckedEnd.test(found)) uncertain = true;
    if (!web.some(link => link.text === found)) web.push({ text: found, index: match.index ?? 0 });
  }

  for (const match of text.matchAll(email)) {
    const [, address = ''] = match;

    // Credentials inside a URL, as in https://user:pass@host, are part of that URL, not an email address.
    if (spans.some(({ start, end }) => (match.index ?? 0) >= start && (match.index ?? 0) < end)) continue;

    const index = match.index ?? 0;
    const domain = address.slice(address.lastIndexOf('@') + 1).toLowerCase();
    const add = (linkText: string, at: number) => {
      if (!mail.some(link => link.text === linkText)) mail.push({ kind: 'mailto', text: linkText, index: at, domain });
    };

    // Sublime also reports word glued to address by non-breaking spaces, as in "mail\u00a0a@x.example.com".
    // Word must follow line start or space. Words after "." or "-" gave unexplained results.
    const [, word = '', spaces = ''] = /([A-Za-z0-9]*)(\u00a0*)$/u.exec(text.slice(Math.max(0, index - 256), index)) ?? [];

    if (spaces !== '' && word !== '' && !address.startsWith('mailto:')) {
      const start = index - spaces.length - word.length;

      if (start > 0 && !/[ \t\r\n]/u.test(text[start - 1] ?? '')) {
        uncertain = true;
        continue;
      }

      add(word + spaces + address, start);
    }

    add(address, index);
  }

  return { links: [...web.map(link => ({ kind: 'web', ...link }) satisfies PlainTextLink), ...mail], uncertain };
}
