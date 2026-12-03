import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AuthProvider } from './hooks/useAuth';
import { captureAttribution } from './utils/attribution';
import './index.css';

const AdminStats = lazy(() => import('./pages/AdminStats'));

const isAdminStats = window.location.pathname.replace(/\/+$/, '') === '/admin/stats';

// Remember which campaign first brought this browser here. The admin page is
// skipped so opening it never becomes someone's "first visit".
if (!isAdminStats) captureAttribution();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AuthProvider>
      {isAdminStats ? (
        <Suspense fallback={null}>
          <AdminStats />
        </Suspense>
      ) : (
        <App />
      )}
    </AuthProvider>
  </React.StrictMode>
);
