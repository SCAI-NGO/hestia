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
      what: 'These pages can be opened from your network without HTTPS.',
      why: 'Other devices in the network can read along: your password, and the codes that let an app in. With those, somebody can use your services.',
      steps: [
        'Remove HESTIA_SIDECAR_PLAIN_HTTP from the settings of this program and restart it.',
        'Open these pages with https:// and port 7443 from now on.',
        'Change your password here, since it may have been read.',
        'Delete the apps you linked in the meantime and link them again, for the same reason.',
      ],
    });
  }
  const free = links.filter(({ targets }) => targets.some(({ origin }) => origin === anyTarget));
  if (free.length > 0) {
    notes.push({
      id: 'proxy_any',
      degree: 'red',
      what: `${free.map(({ name }) => `"${name}"`).join(', ')} may call any address on the internet through this computer.`,
      why: 'A mistake in the app, or something it was talked into, can send what it knows to anyone. With single addresses it could not.',
      steps: [
        'On the overview, press "Ask me for each address" at the app.',
        'The app asks for what it needs. Allow those addresses there.',
      ],
    });
  }
  const keepsKeys = home || links.length > 0 || services.some(({ header }) => header);
  if (keepsKeys && !store.asksAfterRestart) {
    notes.push({
      id: 'keys_readable',
      degree: 'amber',
      what: "The keys of your apps and services lie readable on this computer's disk.",
      why: 'Whoever gets the disk, a backup of it or administrator rights here can pose as this computer or as one of your apps. This way the program can start again by itself after a restart.',
      steps: [
        'Turn on "Ask for the password after a restart" on this page. The keys are then encrypted with your password.',
        'After every restart, open these pages and sign in. Your apps cannot reach this computer before that.',
        'Delete old backups of this program, as the readable keys are still in them.',
      ],
    });
  }
  const open = services.filter(({ address }) => crossesNetwork(new URL(address), inContainer));
  if (open.length > 0) {
    const names = open.map(({ name }) => `"${name}"`).join(', ');
    notes.push({
      id: 'plain_service',
      degree: 'amber',
      what: `This program reaches ${names} through your network without HTTPS.`,
      why: 'Between this computer and that one, other devices in the network can read what your apps send and get. Up to here it is encrypted.',
      steps: [
        'Run this program on the computer where the service runs, and enter the service with an address of that computer.',
        'Or give the service HTTPS, and change its address here to https://.',
      ],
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
