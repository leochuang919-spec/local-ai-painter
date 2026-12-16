import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Root } from './Root';
import { isDesktop, loadDesktopBridge, resolveEngine } from './engine';
import './styles.css';

const search = window.location.search;
const resolve = async () => resolveEngine(search, isDesktop() ? await loadDesktopBridge() : null);

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Root resolve={resolve} search={search} />
    </StrictMode>,
  );
}
