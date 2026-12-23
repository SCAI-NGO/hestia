// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '../languages.ts';
import type en from './en.ts';

export default {
  tryAgain: 'Intentar de nuevo',
  cancel: 'Cancelar',
  keep: 'Conservar',
  remove: 'Quitar',
  removeAsk: 'Quitar…',
  removeOne: 'Quitar {{name}}',
  copy: 'Copiar',
  copied: 'Copiado',
  done: 'Listo',
  save: 'Guardar',
  oneMoment: 'Un momento…',
  cannotOpen: 'No se pudo abrir esta página',
  preferences: {
    title: 'Idioma y colores',
    where: 'Se guarda solo en este navegador.',
    language: 'Idioma',
    browser: 'Como el navegador: {{language}}',
    colours: 'Colores',
    system: 'Como el sistema',
    dark: 'Oscuro',
    light: 'Claro',
    darkThemes: 'Cuando está oscuro',
    lightThemes: 'Cuando hay luz',
  },
  notes: { red: 'No es seguro:', amber: 'Podría ser más estricto:', how: 'Cómo resolverlo' },
  qrCode: 'Código QR del texto de abajo',
  targets: {
    allowed: 'Permitido',
    asks: 'La aplicación lo pide',
    refuse: 'Rechazar',
    refuseOne: 'Rechazar {{address}}',
    allow: 'Permitir',
    allowOne: 'Permitir {{address}}',
    askEach: 'Preguntarme por cada dirección',
    askEachFor: 'Volver a preguntar para {{app}}',
    any: 'Permitir cualquier dirección…',
    anyFor: 'Permitir cualquier dirección a {{app}}',
    anyMeans:
      'La aplicación podrá llamar a cualquier dirección de internet sin preguntarte. Un error en ella podría enviar lo que sabe a cualquiera.',
    allowAll: 'Permitir todas',
  },
  errors: {
    unreachable: 'No se puede contactar con el servidor. Inténtalo de nuevo en un momento.',
    unexpected_answer:
      'El servidor no respondió como se esperaba. Inténtalo de nuevo en un momento.',
    internal: 'Algo ha fallado. Recarga la página e inténtalo de nuevo.',
  },
} satisfies Messages<typeof en>;
