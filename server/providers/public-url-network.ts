import dns from "node:dns";
import ipaddr from "ipaddr.js";
import { Agent } from "undici";

export type LookupAddresses = (hostname: string, callback: (error: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void) => void;
const globalUnicastV6 = ipaddr.IPv6.parseCIDR("2000::/3");

export function isPublicAddress(address: string) {
  const ip = ipaddr.parse(address);
  return ip.range() === "unicast" && (ip.kind() === "ipv4" || ip.match(globalUnicastV6));
}

export function createPublicUrlDispatcher(dnsLookup: LookupAddresses = (host, callback) => dns.lookup(host, { all: true }, callback)) {
  return createValidatedDispatcher(dnsLookup, (_, addresses) => addresses.length > 0 && addresses.every(({ address }) => isPublicAddress(address)));
}

export function createValidatedDispatcher(dnsLookup: LookupAddresses, validate: (host: string, addresses: dns.LookupAddress[]) => boolean) {
  // Validate the answers used by the socket itself, so no second lookup can change the destination.
  return new Agent({
    connect: {
      lookup(hostname, options, callback) {
        dnsLookup(hostname, (error, addresses) => {
          if (error) return callback(error, []);
          let allowed: boolean;
          try {
            allowed = validate(hostname, addresses);
          } catch {
            return callback(new Error("INVALID_PROVIDER_RESPONSE"), []);
          }
          if (!allowed) return callback(new Error("INVALID_PROVIDER_RESPONSE"), []);
          const [first] = addresses;
          if (options.all) callback(null, addresses);
          else callback(null, first.address, first.family);
        });
      },
    },
  });
}
