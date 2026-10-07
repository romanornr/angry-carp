/**
 * Finds HTML links the way Sublime lists them, for MQL evidence only.
 * It copies Sublime's gaps too, such as skipping lowercase tel: and sms: links.
 * Angry Carp's own link observations must not use this compatibility view.
 * Built from synthetic observations in mql/testdata/fields/html-links-reference.json.
 * This is an independent implementation, not a copy of Sublime's unpublished code.
 * Follows the structure of sublime-plain-links.ts: https://github.com/romanornr/angry-carp/blob/0b01b73/core/src/mql/sublime-plain-links.ts
 *
 * Behaviour:
 * - Anchors retain occurrence order and their unnormalized, space-trimmed href values.
 * - Empty, fragment-only and lowercase telephone or SMS hrefs are skipped before trimming.
 * - Web, mailto and opaque schemes have separate field-projection rules.
 * - Other forms retain their URLs but leave unverified fields unavailable.
 * - Missing references, bounded extraction and unobserved HTML forms make the list uncertain.
 */
import type { EmailLinks } from '../email-links/extract-links.ts';

const ignoredAttributes = new Set(('body[background] td[background] table[background] video[poster] button[formaction] form[action] meta[http-equiv=refresh] '
  + 'iframe[src] link[href] div[href] embed[src] script[src] input[src] object[data] audio[src] source[src] frame[src] base[href]').split(' '));

type HtmlLink = { occurrenceId: number; url: string; kind: 'web' | 'mailto' | 'opaque' | 'unverified'; anchorText: { text: string; truncated: boolean } };

export function findHtmlLinks(result: EmailLinks): { links: HtmlLink[]; uncertain: boolean } {
  const links: HtmlLink[] = [];
  const { coverage } = result;
  let uncertain = coverage.limits.some(limit => limit === 'node_limit' || limit === 'occurrence_limit')
    || coverage.unsupported.template > 0 || coverage.unsupported.foreign > 0 || coverage.svgLinks > 0
    || Object.keys(coverage.urlAttributes).some(key => !ignoredAttributes.has(key));

  for (const occurrence of result.occurrences) {
    if (occurrence.kind !== 'anchor') continue;
    const { reference } = occurrence;

    if (reference.kind === 'omitted' || reference.value === null) {
      uncertain = true;
      continue;
    }

    const raw = reference.value;
    if (raw === '' || raw.startsWith('tel:') || raw.startsWith('sms:') || raw.startsWith('#')) continue;
    const url = raw.replace(/^ +| +$/gu, '');

    if (/^\s|\s$/u.test(url) || url.startsWith('#')) {
      uncertain = true;
      continue;
    }

    let kind: HtmlLink['kind'] = 'unverified';
    const parsed = URL.parse(url);
    if (url === '') kind = 'opaque';
    else if (/^https?:\/\//i.test(url) && (parsed?.protocol === 'http:' || parsed?.protocol === 'https:')) kind = 'web';
    else if (/^mailto:/i.test(url)) kind = 'mailto';
    else if (/^(?:javascript|data|callto|tel|sms):/i.test(url)) kind = 'opaque';
    links.push({ occurrenceId: occurrence.id, url, kind, anchorText: { text: occurrence.text, truncated: occurrence.textTruncated } });
  }

  return { links, uncertain };
}
