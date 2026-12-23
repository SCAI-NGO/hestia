// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '../languages.ts';
import type en from './en.ts';

export default {
  tryAgain: 'Noch einmal versuchen',
  cancel: 'Abbrechen',
  keep: 'Behalten',
  remove: 'Entfernen',
  removeAsk: 'Entfernen…',
  removeOne: '{{name}} entfernen',
  copy: 'Kopieren',
  copied: 'Kopiert',
  done: 'Fertig',
  save: 'Speichern',
  oneMoment: 'Einen Moment…',
  cannotOpen: 'Diese Seite konnte nicht geöffnet werden',
  preferences: {
    title: 'Sprache und Farben',
    where: 'Nur in diesem Browser gespeichert.',
    language: 'Sprache',
    browser: 'Wie im Browser: {{language}}',
    colours: 'Farben',
    system: 'Wie im System',
    dark: 'Dunkel',
    light: 'Hell',
    darkThemes: 'Wenn es dunkel ist',
    lightThemes: 'Wenn es hell ist',
  },
  notes: { red: 'Nicht sicher:', amber: 'Könnte strenger sein:', how: 'So behebst du es' },
  qrCode: 'QR-Code des Textes darunter',
  targets: {
    allowed: 'Erlaubt',
    asks: 'Die App bittet darum',
    refuse: 'Ablehnen',
    refuseOne: '{{address}} ablehnen',
    allow: 'Erlauben',
    allowOne: '{{address}} erlauben',
    askEach: 'Bei jeder Adresse fragen',
    askEachFor: 'Bei {{app}} wieder fragen',
    any: 'Jede Adresse erlauben…',
    anyFor: '{{app}} jede Adresse erlauben',
    anyMeans:
      'Die App kann dann jede Adresse im Internet aufrufen, ohne dich zu fragen. Ein Fehler in ihr könnte alles, was sie weiß, an irgendwen schicken.',
    allowAll: 'Alle erlauben',
  },
  errors: {
    unreachable: 'Der Server ist nicht erreichbar. Versuch es gleich noch einmal.',
    unexpected_answer:
      'Der Server hat nicht wie erwartet geantwortet. Versuch es gleich noch einmal.',
    internal: 'Etwas ist schiefgegangen. Lade die Seite neu und versuch es noch einmal.',
  },
} satisfies Messages<typeof en>;
