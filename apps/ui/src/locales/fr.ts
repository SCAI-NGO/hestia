// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '../languages.ts';
import type en from './en.ts';

export default {
  tryAgain: 'Réessayer',
  cancel: 'Annuler',
  keep: 'Garder',
  remove: 'Supprimer',
  removeAsk: 'Supprimer…',
  removeOne: 'Supprimer {{name}}',
  copy: 'Copier',
  copied: 'Copié',
  done: 'Terminé',
  save: 'Enregistrer',
  oneMoment: 'Un instant…',
  cannotOpen: 'Impossible d’ouvrir cette page',
  preferences: {
    title: 'Langue et couleurs',
    where: 'Conservé dans ce navigateur seulement.',
    language: 'Langue',
    browser: 'Comme le navigateur : {{language}}',
    colours: 'Couleurs',
    system: 'Comme le système',
    dark: 'Sombre',
    light: 'Clair',
    darkThemes: 'Quand il fait sombre',
    lightThemes: 'Quand il fait clair',
  },
  notes: { red: 'Pas sûr :', amber: 'Pourrait être plus strict :', how: 'Comment y remédier' },
  qrCode: 'Code QR du texte ci-dessous',
  targets: {
    allowed: 'Autorisé',
    asks: 'L’application le demande',
    refuse: 'Refuser',
    refuseOne: 'Refuser {{address}}',
    allow: 'Autoriser',
    allowOne: 'Autoriser {{address}}',
    askEach: 'Me demander pour chaque adresse',
    askEachFor: 'Redemander pour {{app}}',
    any: 'Autoriser toute adresse…',
    anyFor: 'Autoriser toute adresse pour {{app}}',
    anyMeans:
      'L’application pourra alors appeler toutes les adresses d’Internet sans vous demander. Une erreur dans l’application pourrait envoyer ce qu’elle sait à n’importe qui.',
    allowAll: 'Tout autoriser',
  },
  errors: {
    unreachable: 'Le serveur est injoignable. Réessayez dans un instant.',
    unexpected_answer: 'Le serveur n’a pas répondu comme prévu. Réessayez dans un instant.',
    internal: 'Une erreur s’est produite. Rechargez la page et réessayez.',
  },
} satisfies Messages<typeof en>;
