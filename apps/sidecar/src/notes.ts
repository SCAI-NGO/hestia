// SPDX-License-Identifier: AGPL-3.0-only
import { anyTarget } from 'hestia-protocol';
import type { Store } from './store.ts';
import type { SecurityNote } from './wire.ts';

export interface Setup {
  /** The pages answer without HTTPS in the network too. */
  plainHttp: boolean;
  inContainer: boolean;
}

/** What in this setup is not fully safe, the worst first. */
export function securityNotes(store: Store, { plainHttp, inContainer }: Setup): SecurityNote[] {
  const { home, links, services } = store.content;
  const notes: SecurityNote[] = [];
  if (plainHttp) {
    notes.push({
      id: 'plain_http',
      degree: 'red',
    });
  }
  const free = links.filter(({ targets }) => targets.some(({ origin }) => origin === anyTarget));
  if (free.length > 0) {
    notes.push({
      id: 'proxy_any',
      degree: 'red',
      names: free.map(({ name }) => name),
    });
  }
  const keepsKeys = home || links.length > 0 || services.some(({ header }) => header);
  if (keepsKeys && !store.asksAfterRestart) {
    notes.push({
      id: 'keys_readable',
      degree: 'amber',
    });
  }
  const open = services.filter(({ address }) => crossesNetwork(new URL(address), inContainer));
  if (open.length > 0) {
    notes.push({
      id: 'plain_service',
      degree: 'amber',
      names: open.map(({ name }) => name),
    });
  }
  return notes;
}

const thisComputer =
  /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|169\.254\.1\.2|host\.(docker|containers)\.internal)$/;

function crossesNetwork({ protocol, hostname }: URL, inContainer: boolean): boolean {
  if (protocol !== 'http:' || thisComputer.test(hostname)) return false;
  // Without a dot it is most likely the container next door.
  return !(inContainer && !hostname.includes('.') && !hostname.startsWith('['));
}
