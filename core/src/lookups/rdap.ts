/**
 * Retrieves a domain's registration record and registrar-associated abuse contacts.
 * Service discovery implements RFC 9224's longest matching domain suffix rule:
 * https://www.rfc-editor.org/rfc/rfc9224.html#section-4
 *
 * Steps:
 * 1. Find the registry service in IANA's bootstrap data and select an HTTPS endpoint.
 * 2. Request the domain record without following referrals.
 * 3. Verify that the response names the requested domain.
 * 4. Extract abuse contacts associated with a registrar entity.
 *
 * Other contacts in the record may belong to a different party.
 * The findings module decides whether a resource concern makes the registrar a reporting candidate.
 */
import * as v from 'valibot';
import { requestRdap, type domainSchema, type RdapOptions, type RdapResult } from './rdap-bootstrap.ts';
export type { RequestFailure } from './request-json.ts';
export { createRdapBootstrap, domainSchema, type RdapOptions } from './rdap-bootstrap.ts';

const bootstrapSchema = v.object({
  services: v.array(v.tuple([v.array(v.string()), v.array(v.string())])),
});

const contactSchema = v.object({
  roles: v.optional(v.array(v.string()), []),
  vcardArray: v.optional(v.tuple([
    v.literal('vcard'),
    v.array(v.tupleWithRest([v.string(), v.unknown(), v.string(), v.unknown()], v.unknown())),
  ])),
});

const recordSchema = v.object({
  objectClassName: v.literal('domain'),
  ldhName: v.string(),
  status: v.optional(v.array(v.string()), []),
  events: v.optional(v.array(v.object({
    eventAction: v.string(),
    eventDate: v.pipe(v.string(), v.maxLength(64)),
  })), []),
  entities: v.optional(v.array(v.object({
    ...contactSchema.entries,
    publicIds: v.optional(v.array(v.object({ type: v.string(), identifier: v.string() })), []),
    entities: v.optional(v.array(contactSchema), []),
  })), []),
});

type Domain = v.InferOutput<typeof domainSchema>;

type RdapLookup = { queriedDomain: Domain } & RdapResult<{
  kind: 'found';
  status: string[];
  events: v.InferOutput<typeof recordSchema>['events'];
  registrars: { name: string | null; ianaId: string | null; abuseEmails: string[] }[];
}>;

/** Queries public RDAP services, without authentication, redirects, or referral requests. */
export async function lookupRdap(queriedDomain: Domain, options: RdapOptions): Promise<RdapLookup> {
  const response = await requestRdap(options, {
    registry: 'dns', target: queriedDomain, schema: bootstrapSchema,
    select: ({ services }) => services
      .flatMap(([suffixes, urls]) => suffixes.map((suffix) => ({ suffix, urls })))
      .filter(({ suffix }) => queriedDomain.endsWith(`.${suffix}`))
      .sort((a, b) => b.suffix.length - a.suffix.length)[0]?.urls,
  });
  if (response.kind !== 'received') return { queriedDomain, ...response };
  const { kind, body, ...metadata } = response;
  const source = { queriedDomain, ...metadata };
  const record = v.safeParse(recordSchema, body);

  if (!record.success || record.output.ldhName.toLowerCase() !== queriedDomain) {
    return { ...source, kind: 'unavailable', reason: 'invalid_response' };
  }

  const registrars = record.output.entities
    .filter((entity) => entity.roles.includes('registrar'))
    .map((registrar) => ({
      name: cardValues(registrar, 'fn')[0] ?? null,
      ianaId: registrar.publicIds.find((id) => id.type === 'IANA Registrar ID')?.identifier ?? null,

      // Keep contacts attached to this registrar because top-level abuse contacts may belong to someone else.
      abuseEmails: registrar.entities
        .filter((entity) => entity.roles.includes('abuse'))
        .flatMap((entity) => cardValues(entity, 'email'))
        .filter((email) => v.is(v.pipe(v.string(), v.email()), email)),
    }));

  if (registrars.length > 5 || registrars.some((registrar) =>
    (registrar.name?.length ?? 0) > 320 || (registrar.ianaId?.length ?? 0) > 32
    || registrar.abuseEmails.length > 5 || registrar.abuseEmails.some((email) => email.length > 320))
    || record.output.status.length > 20 || record.output.status.some((status) => status.length > 100)
    || record.output.events.length > 100) {
    return { ...source, kind: 'unavailable', reason: 'response_too_large' };
  }

  return {
    ...source,
    kind: 'found',
    status: record.output.status,
    events: record.output.events
      .filter((event) => ['registration', 'expiration', 'last changed'].includes(event.eventAction)),
    registrars,
  };
}

function cardValues(contact: v.InferOutput<typeof contactSchema>, name: string): string[] {
  return (contact.vcardArray?.[1] ?? []).flatMap(([property, , type, value]) => {
    if (property === name && type === 'text' && typeof value === 'string') return [value];
    return [];
  });
}
