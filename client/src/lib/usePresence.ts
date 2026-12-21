import { startInboxPresence } from "./inboxPresence";
import { useState, useEffect, useCallback, useRef } from "react";
import { useAuth } from "./auth-context";

interface PresenceViewer {
  userId: string;
  userName: string;
  isTyping: boolean;
}

interface PresenceState {
  viewers: PresenceViewer[];
  isConnected: boolean;
}

export function usePresence(chatId: string | null) {
  const { user, sessionAligned } = useAuth();
  const [state, setState] = useState<PresenceState>({
    viewers: [],
    isConnected: false,
  });
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    setState({ viewers: [], isConnected: false });
    if (!user || !sessionAligned) return;
    const stopPresence = startInboxPresence({
      user,
      onOpen(ws) {
        wsRef.current = ws;
        setState({ viewers: [], isConnected: true });
      },
      onMessage(event) {
        try {
          const message = JSON.parse(event.data);
          if (message.type === "presence_update") {
            const otherViewers = message.viewers.filter(
              (v: PresenceViewer) => v.userId !== user.id
            );
            setState(prev => ({ ...prev, viewers: otherViewers }));
          }
        } catch (error) {
          console.error("Presence message parse error:", error);
        }
      },
      onClose() {
        wsRef.current = null;
        setState({ viewers: [], isConnected: false });
      },
    });
    return () => {
      wsRef.current = null;
      stopPresence();
    };
  }, [user?.id, user?.name, sessionAligned]);

  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !chatId) return;

    ws.send(JSON.stringify({ type: "join_chat", chatId }));

    return () => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "leave_chat", chatId }));
      }
    };
  }, [chatId, state.isConnected]);

  const setTyping = useCallback((isTyping: boolean) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !chatId) return;

    ws.send(JSON.stringify({
      type: isTyping ? "typing" : "stop_typing",
      chatId,
    }));
  }, [chatId]);

  const otherViewers = state.viewers.filter(v => v.userId !== user?.id);

  return {
    viewers: otherViewers,
    isConnected: state.isConnected,
    setTyping,
  };
}
