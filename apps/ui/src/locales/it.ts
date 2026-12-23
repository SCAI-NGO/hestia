// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '../languages.ts';
import type en from './en.ts';

export default {
  tryAgain: 'Riprova',
  cancel: 'Annulla',
  keep: 'Tieni',
  remove: 'Rimuovi',
  removeAsk: 'Rimuovi…',
  removeOne: 'Rimuovi {{name}}',
  copy: 'Copia',
  copied: 'Copiato',
  done: 'Fatto',
  save: 'Salva',
  oneMoment: 'Un momento…',
  cannotOpen: 'Impossibile aprire questa pagina',
  preferences: {
    title: 'Lingua e colori',
    where: 'Conservato solo in questo browser.',
    language: 'Lingua',
    browser: 'Come il browser: {{language}}',
    colours: 'Colori',
    system: 'Come il sistema',
    dark: 'Scuro',
    light: 'Chiaro',
    darkThemes: 'Quando è buio',
    lightThemes: 'Quando c’è luce',
  },
  notes: { red: 'Non sicuro:', amber: 'Potrebbe essere più rigoroso:', how: 'Come rimediare' },
  qrCode: 'Codice QR del testo qui sotto',
  targets: {
    allowed: 'Consentito',
    asks: 'L’app lo chiede',
    refuse: 'Rifiuta',
    refuseOne: 'Rifiuta {{address}}',
    allow: 'Consenti',
    allowOne: 'Consenti {{address}}',
    askEach: 'Chiedimi per ogni indirizzo',
    askEachFor: 'Chiedi di nuovo per {{app}}',
    any: 'Consenti qualsiasi indirizzo…',
    anyFor: 'Consenti qualsiasi indirizzo a {{app}}',
    anyMeans:
      'L’app potrà chiamare ogni indirizzo su Internet senza chiedertelo. Un suo errore potrebbe inviare ciò che sa a chiunque.',
    allowAll: 'Consenti tutto',
  },
  errors: {
    unreachable: 'Il server non è raggiungibile. Riprova tra un momento.',
    unexpected_answer: 'Il server non ha risposto come previsto. Riprova tra un momento.',
    internal: 'Qualcosa è andato storto. Ricarica la pagina e riprova.',
  },
} satisfies Messages<typeof en>;
