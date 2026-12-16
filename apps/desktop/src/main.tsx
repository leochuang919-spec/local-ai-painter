import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Root } from './Root';
import { isDesktop, loadDesktopBridge, loadGpuMode, resolveEngine, type ResolveOptions } from './engine';
import './styles.css';

const search = window.location.search;
const resolve = async (opts: ResolveOptions = {}) =>
  resolveEngine(search, isDesktop() ? await loadDesktopBridge() : null, { mode: loadGpuMode(), ...opts });

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Root resolve={resolve} search={search} />
    </StrictMode>,
  );
}
