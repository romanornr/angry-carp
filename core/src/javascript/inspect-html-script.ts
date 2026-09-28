/**
 * Collects script syntax from one recovered HTML element without executing it.
 * The caller owns traversal, quote context, input limits, and result limits.
 * Rspamd's SVG handler informed the separation of constructs and keyword hints:
 * https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_svg.cxx#L300-L380
 * This independent HTML adapter does not reproduce its XML or attachment policy.
 */
import type { DefaultTreeAdapterMap } from 'parse5';
import { scanScript } from './rspamd-script-indicators.ts';

type Construct = {
  kind: 'script_element' | 'external_script' | 'event_handler_candidate' | 'javascript_url';
  indicators: string[];
};

/** Returns fixed labels only. Attributes and script contents are neither retained nor evaluated. */
export function inspectHtmlScript(element: DefaultTreeAdapterMap['element'], attrs: Map<string, string>): Construct[] {
  const constructs: Construct[] = [];
  if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml') return constructs;

  if (element.tagName === 'script') {
    // Data blocks such as JSON-LD are not JavaScript. Legacy MIME labels remain recognized.
    // https://html.spec.whatwg.org/multipage/scripting.html#the-script-element
    const type = (attrs.get('type') ?? (attrs.get('language') ? `text/${attrs.get('language')}` : '')).trim().toLowerCase();
    const javascript = type === '' || type === 'module'
      || /^(?:text|application)\/(?:x-)?(?:java|ecma)script$/.test(type)
      || /^text\/(?:javascript1\.[0-5]|jscript|livescript)$/.test(type);

    if (javascript) {
      if (attrs.has('src')) constructs.push({ kind: 'external_script', indicators: [] });
      else {
        const code = element.childNodes.map((node) => 'value' in node ? node.value : '').join('');
        constructs.push({ kind: 'script_element', indicators: scanScript(code) });
      }
    }
  }

  for (const [name, value] of attrs) {
    // This upstream-style prefix heuristic also matches unknown on* attributes.
    // Report candidates rather than asserting a handler exists in every client.
    if (/^on[a-z]+$/.test(name)) constructs.push({ kind: 'event_handler_candidate', indicators: scanScript(value) });

    if ((element.tagName === 'a' || element.tagName === 'area') && name === 'href'
        || (element.tagName === 'iframe' && name === 'src')
        || (element.tagName === 'form' && name === 'action')
        || (['button', 'input'].includes(element.tagName) && name === 'formaction')) {
      // URL parsing handles entity-decoded ASCII tabs/newlines within the scheme.
      // No navigation or resource acquisition occurs.
      const url = URL.parse(value);
      if (url?.protocol === 'javascript:') constructs.push({ kind: 'javascript_url', indicators: scanScript(url.pathname) });
    }
  }

  return constructs;
}
