/**
 * AppLayout — authenticated shell with Header + Sidebar + main content area
 */

import React, { useState } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuthStore, selectIsAuthenticated } from '../../store/auth-store.js';
import { Header } from './Header.js';
import { Sidebar } from './Sidebar.js';

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const isAuthenticated = useAuthStore(selectIsAuthenticated);

  // Guard: redirect unauthenticated users to login
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="flex flex-col h-screen overflow-hidden">
      <Header onMenuToggle={() => setSidebarOpen((o) => !o)} />

      <div className="flex flex-1 overflow-hidden">
        <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

        {/* Main content */}
        <main className="flex-1 overflow-y-auto focus:outline-none" id="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
