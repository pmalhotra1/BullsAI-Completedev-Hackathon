/**
 * App — root router tree
 *
 * Routes:
 *   /login          → LoginPage (public)
 *   /               → redirect to /chat
 *   /chat           → ChatPage (new session)
 *   /chat/:sessionId → ChatPage (load existing session)
 *   /history        → HistoryPage
 *   /admin          → AdminPage (department_manager+)
 *   /catalog        → CatalogPage (product SKU browser)
 *   /flow           → FlowPage (multi-agent call flow visualiser)
 */

import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout.js';
import { LoginPage } from './pages/LoginPage.js';
import { ChatPage } from './pages/ChatPage.js';
import { HistoryPage } from './pages/HistoryPage.js';
import { AdminPage } from './pages/AdminPage.js';
import { CatalogPage } from './pages/CatalogPage.js';
import { FlowPage } from './pages/FlowPage.js';

export default function App() {
  return (
    <Routes>
      {/* Public */}
      <Route path="/login" element={<LoginPage />} />

      {/* Authenticated shell */}
      <Route element={<AppLayout />}>
        <Route index element={<Navigate to="/chat" replace />} />
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/chat/:sessionId" element={<ChatPage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/catalog" element={<CatalogPage />} />
        <Route path="/flow" element={<FlowPage />} />
        <Route path="/admin" element={<AdminPage />} />
      </Route>

      {/* Catch-all */}
      <Route path="*" element={<Navigate to="/chat" replace />} />
    </Routes>
  );
}
