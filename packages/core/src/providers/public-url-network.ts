import dns from "node:dns";
import { isIP } from "node:net";
import os from "node:os";
import ipaddr from "ipaddr.js";
import { Agent } from "undici";

export type LookupAddresses = (hostname: string, callback: (error: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void) => void;
const globalUnicastV6 = ipaddr.IPv6.parseCIDR("2000::/3");

export function isPublicAddress(address: string) {
  const ip = ipaddr.parse(address);
  return ip.range() === "unicast" && (ip.kind() === "ipv4" || ip.match(globalUnicastV6));
}

const fakeIpRange = ipaddr.IPv4.parseCIDR("198.18.0.0/15");
const systemNetwork = { getDnsServers: () => dns.getServers(), getNetworkInterfaces: () => os.networkInterfaces() };

// Some TUN resolvers also answer AAAA with the IPv4-translated form (::ffff:0:a.b.c.d, RFC 2765).
function embeddedIpv4(address: string) {
  if (isIP(address) === 4) return address;
  if (isIP(address) !== 6) return null;
  const parts = ipaddr.IPv6.parse(address).parts;
  if (parts.slice(0, 4).some(Boolean) || parts[4] !== 0xffff || parts[5] !== 0) return null;
  return [parts[6] >> 8, parts[6] & 0xff, parts[7] >> 8, parts[7] & 0xff].join(".");
}

function isFakeIp(address: string) {
  const ipv4 = embeddedIpv4(address);
  return Boolean(ipv4) && ipaddr.IPv4.parse(ipv4!).match(fakeIpRange);
}

function dnsServerAddress(server: string) {
  // Node accepts IPv4:port and [IPv6]:port, as well as bare addresses.
  return server.match(/^\[([^\]]+)\](?::\d+)?$/)?.[1] ?? server.replace(/^(\d+(?:\.\d+){3}):\d+$/, "$1");
}

export interface LocalNetwork {
  getDnsServers: typeof dns.getServers;
  getNetworkInterfaces: typeof os.networkInterfaces;
}

export function canConnect(hostname: string, addresses: dns.LookupAddress[], network: LocalNetwork = systemNetwork) {
  if (!addresses.length) return false;
  const restricted = addresses.filter(({ address }) => !isPublicAddress(address));
  if (!restricted.length) return true;
  if (isIP(hostname) || restricted.some(({ address }) =>
    !isFakeIp(address) || ["198.18.0.0", "198.19.255.255"].includes(embeddedIpv4(address)!)
  )) return false;

  // The exception requires a local TUN/DNS address in the benchmark range.
  const localAddresses = [
    ...network.getDnsServers().map(dnsServerAddress),
    ...Object.values(network.getNetworkInterfaces()).flatMap((entries) => entries?.map(({ address }) => address) ?? []),
  ].map((address) => ipaddr.process(address).toString());
  return localAddresses.some(isFakeIp) && addresses.every(({ address }) => !localAddresses.includes(embeddedIpv4(address) ?? ipaddr.process(address).toString()));
}

export function createPublicUrlDispatcher(dnsLookup: LookupAddresses = (host, callback) => dns.lookup(host, { all: true }, callback), network: LocalNetwork = systemNetwork) {
  // Validate the answers used by the socket itself, so no second lookup can change the destination.
  return new Agent({
    connect: {
      lookup(hostname, options, callback) {
        dnsLookup(hostname, (error, addresses) => {
          if (error) return callback(error, []);
          let allowed: boolean;
          try {
            allowed = canConnect(hostname, addresses, network);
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
