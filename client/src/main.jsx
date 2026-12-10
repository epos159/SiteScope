import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import Landing from './pages/Landing';
import { AuthProvider } from './hooks/useAuth';
import { captureAttribution } from './utils/attribution';
import './index.css';

const loadApp = () => import('./App');
const App = lazy(loadApp);
const AdminStats = lazy(() => import('./pages/AdminStats'));

function currentRoute() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/admin/stats') return 'admin';
  if (path === '/app') return 'app';
  // Stripe sends subscribers back to "/?checkout=…"; that belongs to the app.
  if (new URLSearchParams(window.location.search).has('checkout')) {
    window.history.replaceState(null, '', `/app${window.location.search}`);
    return 'app';
  }
  return 'landing';
}

const initialRoute = currentRoute();

// Remember which campaign first brought this browser here. The admin page is
// skipped so opening it never becomes someone's "first visit".
if (initialRoute !== 'admin') captureAttribution();

function Root() {
  const [route, setRoute] = useState(initialRoute);
  // What the landing page asked the app to do first: a search or the demo.
  // Kept in memory only, so a searched address never appears in the URL.
  const [intent, setIntent] = useState(null);

  useEffect(() => {
    const onPopState = () => {
      setIntent(null);
      setRoute(currentRoute());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openApp = useCallback(nextIntent => {
    setIntent(nextIntent || null);
    window.history.pushState(null, '', '/app');
    window.scrollTo(0, 0);
    setRoute('app');
  }, []);

  if (route === 'admin') {
    return (
      <Suspense fallback={null}>
        <AdminStats />
      </Suspense>
    );
  }
  if (route === 'app') {
    return (
      <Suspense fallback={null}>
        <App initialIntent={intent} />
      </Suspense>
    );
  }
  return <Landing onOpenApp={openApp} preloadApp={loadApp} />;
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AuthProvider>
      <Root />
    </AuthProvider>
  </React.StrictMode>
);
