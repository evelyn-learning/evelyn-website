import { VERSION } from './version.js';

/**
 * How the package names itself to the service: `js/<version>` from the library, `js-cli/<version>` from the
 * `evelyn-tutor` command and `js-mcp/<version>` from the MCP server. It goes into the `sdk` claim of every
 * session token and the `x-evelyn-client` header of every signed API call. Package name and version only.
 * Internal: not part of the public surface.
 */
export type ClientSurface = 'js' | 'js-cli' | 'js-mcp';

let surface: ClientSurface = 'js';

/** Called once by the command line and by the MCP server, each of which is its own process. */
export function setClientSurface(next: ClientSurface): void {
  surface = next;
}

/** For example `js/0.1.2`. */
export function clientStamp(): string {
  return `${surface}/${VERSION}`;
}

/** For example `evelyn-tutor-js/0.1.2 node/22`. No operating system, host name or anything else. */
export function clientUserAgent(): string {
  const node = typeof process !== 'undefined' ? process.versions?.node : undefined;
  const major = typeof node === 'string' ? node.split('.')[0] : '';
  return `evelyn-tutor-js/${VERSION}${major ? ` node/${major}` : ''}`;
}

/** The two headers every signed API call of the package carries besides the signature. Neither is signed. */
export function clientHeaders(): { 'x-evelyn-client': string; 'user-agent': string } {
  return { 'x-evelyn-client': clientStamp(), 'user-agent': clientUserAgent() };
}
