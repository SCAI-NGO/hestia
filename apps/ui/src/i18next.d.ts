// SPDX-License-Identifier: AGPL-3.0-only
import 'i18next';
import type ui from './locales/en.ts';

// So that the compiler knows the keys used here. Each program that shows these parts names its own texts likewise,
// with these under `ui`.
declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: { ui: typeof ui } };
    returnNull: false;
  }
}
