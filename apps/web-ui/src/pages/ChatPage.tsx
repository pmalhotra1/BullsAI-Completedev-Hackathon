/**
 * ChatPage — wraps ChatInterface, reads optional :sessionId from URL
 */

import React from 'react';
import { useParams } from 'react-router-dom';
import { ChatInterface } from '../components/chat/ChatInterface.js';

export function ChatPage() {
  const { sessionId } = useParams<{ sessionId?: string }>();

  return (
    <div className="h-full" data-testid="chat-page">
      <ChatInterface sessionId={sessionId} />
    </div>
  );
}
