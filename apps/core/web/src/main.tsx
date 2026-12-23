// SPDX-License-Identifier: AGPL-3.0-only
import './i18n.ts';
import { startLanguage, startTheme } from 'hestia-ui';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import 'hestia-ui/index.css';

startTheme();
await startLanguage();
const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
