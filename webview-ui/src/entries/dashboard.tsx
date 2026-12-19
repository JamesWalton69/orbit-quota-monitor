import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DirectionProvider } from '@/components/foundations/direction/direction';
import { DashboardApp } from '../views/DashboardApp';
import '../styles/app.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <DirectionProvider locale="en-US">
        <DashboardApp />
      </DirectionProvider>
    </StrictMode>,
  );
}
