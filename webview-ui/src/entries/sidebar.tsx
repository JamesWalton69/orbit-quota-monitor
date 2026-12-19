import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DirectionProvider } from '@/components/foundations/direction/direction';
import { SidebarApp } from '../views/SidebarApp';
import '../styles/app.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <DirectionProvider locale="en-US">
        <SidebarApp />
      </DirectionProvider>
    </StrictMode>,
  );
}
