/**
 * Retrieves the registered network containing an observed IP address.
 * Service discovery implements RFC 9224's longest binary-prefix rule:
 * https://www.rfc-editor.org/rfc/rfc9224.html#section-5
 *
 * Steps:
 * 1. Find the most specific matching address prefix in IANA's bootstrap data.
 * 2. Select an HTTPS service and request the network record.
 * 3. Verify that the returned range contains the address and uses the same address family.
 *
 * Prefixes can end between bytes, so matching uses bits rather than whole-byte boundaries.
 * Network registration alone does not identify a website's operator on a shared or proxied address.
 */
import * as v from 'valibot';
import { requestRdap, type RdapOptions, type RdapResult } from './rdap-bootstrap.ts';
export type { RequestFailure } from './request-json.ts';
export type { RdapOptions } from './rdap-bootstrap.ts';

export const ipAddressSchema = v.pipe(
  v.string(),
  v.maxLength(45),
  v.regex(/^[0-9a-fA-F:.]+$/),
  v.ip(),
  v.transform((address) => {
    if (address.includes(':')) return new URL(`https://[${address}]/`).hostname.slice(1, -1);
    return address;
  }),
  v.brand('IpAddress'),
);

type IpAddress = v.InferOutput<typeof ipAddressSchema>;

const prefixSchema = v.pipe(
  v.string(),
  v.transform((prefix) => prefix.split('/')),
  v.tuple([ipAddressSchema, v.pipe(v.string(), v.regex(/^(?:0|[1-9]\d{0,2})$/), v.toNumber())]),
);

const bootstrapSchema = v.object({
  services: v.array(v.tuple([v.array(prefixSchema), v.array(v.string())])),
});

const optionalText = v.nullish(v.pipe(v.string(), v.maxLength(200)), null);
const recordSchema = v.object({
  objectClassName: v.literal('ip network'),
  startAddress: ipAddressSchema,
  endAddress: ipAddressSchema,
  ipVersion: v.picklist(['v4', 'v6']),
  handle: optionalText,
  name: optionalText,
  type: optionalText,
  country: optionalText,
});

type IpRdapLookup = { queriedAddress: IpAddress } & RdapResult<{
  kind: 'found';
  network: Omit<v.InferOutput<typeof recordSchema>, 'objectClassName'>;
}>;

/** Queries a registry for network registration without contacting the supplied address. */
export async function lookupIpRdap(queriedAddress: IpAddress, options: RdapOptions): Promise<IpRdapLookup> {
  const target = addressBits(queriedAddress);
  const schema = v.pipe(bootstrapSchema, v.check(({ services }) => services.every(([prefixes]) =>
    prefixes.every(([address, length]) => length <= target.bits && address.includes(':') === (target.ipVersion === 'v6')))));
  const response = await requestRdap(options, {
    registry: `ip${target.ipVersion}`, target: queriedAddress, schema,
    select: ({ services }) => matchingServices(target, services),
  });
  if (response.kind !== 'received') return { queriedAddress, ...response };
  const { kind, body, ...metadata } = response;
  const source = { queriedAddress, ...metadata };
  const record = v.safeParse(recordSchema, body);
  if (!record.success) return { ...source, kind: 'unavailable', reason: 'invalid_response' };
  const start = addressBits(record.output.startAddress);
  const end = addressBits(record.output.endAddress);

  if (record.output.ipVersion !== target.ipVersion || start.ipVersion !== target.ipVersion
    || end.ipVersion !== target.ipVersion || start.value > target.value || end.value < target.value) {
    return { ...source, kind: 'unavailable', reason: 'invalid_response' };
  }

  const { objectClassName, ...network } = record.output;

  return { ...source, kind: 'found', network };
}

function matchingServices(target: ReturnType<typeof addressBits>, services: v.InferOutput<typeof bootstrapSchema>['services']) {
  // RFC 9224 uses the longest binary prefix, including prefixes between byte boundaries.
  let longest = -1;
  let serviceUrls: string[] = [];

  for (const [prefixes, urls] of services) {
    for (const [address, length] of prefixes) {
      const network = addressBits(address);
      const shift = BigInt(target.bits - length);

      if (length >= longest && (target.value >> shift) === (network.value >> shift)) {
        if (length > longest) serviceUrls = [];
        longest = length;
        serviceUrls.push(...urls);
      }
    }
  }

  return serviceUrls;
}

function addressBits(address: IpAddress):
  | { ipVersion: 'v4'; bits: 32; value: bigint }
  | { ipVersion: 'v6'; bits: 128; value: bigint } {
  if (!address.includes(':')) {
    return { ipVersion: 'v4', bits: 32,
      value: address.split('.').reduce((value, byte) => (value << 8n) | BigInt(byte), 0n) };
  }

  // URL canonicalization has already converted embedded IPv4 to hex.
  // Expand the remaining zero compression before converting the address to bits.
  const [left, right = ''] = address.split('::');
  const head = left.split(':').filter(Boolean);
  const tail = right.split(':').filter(Boolean);
  const words: string[] = [...head, ...Array<string>(8 - head.length - tail.length).fill('0'), ...tail];

  return { ipVersion: 'v6', bits: 128,
    value: words.reduce((value, word) => (value << 16n) | BigInt(`0x${word}`), 0n) };
}
