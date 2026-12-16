import { randomUUID } from "node:crypto";
import { db } from "../drizzle/db";
import { inboxPresenceSessions } from "@shared/schema";
import { eq, sql } from "drizzle-orm";
import { onInboxEvent, onInboxBusReady, publishInboxEvent } from "./inboxRealtimeBus";
import { WebSocketServer, WebSocket } from "ws";
import type { IncomingMessage, Server } from "http";
import { storage } from "./storage";
import { getAppOrigin } from "./urlOrigins";
import type { InboxWorkspaceAccess } from "./inboxWorkspaceAccess";

type Identity = InboxWorkspaceAccess & { userName: string };
type Authenticate = (req: IncomingMessage) => Promise<Identity>;
interface ClientConnection extends Identity {
  id: string;
  typingAt: number;
  frames: number;
  frameWindow: number;
  ws: WebSocket;
  request: IncomingMessage;
  authenticate: Authenticate;
  chatId: string | null;
  isTyping: boolean;
  lastSeen: number;
  queue: Promise<void>;
}
const clients = new Map<WebSocket, ClientConnection>();
const INBOX_EVENTS = new Set(["new_message", "message_content_changed", "contact_updated", "ai_review_draft", "appointment_booked", "booking_confirmed", "buyer_preferences_updated", "note_changed", "ai_control_changed", "reply_state_changed"]);

export function presenceOriginAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin || origin === "null") return false;
  try {
    const parsed = new URL(origin);
    if (parsed.origin !== origin || !["http:", "https:"].includes(parsed.protocol)) return false;
    if (origin === getAppOrigin()) return true;
    return process.env.NODE_ENV !== "production" && parsed.host === req.headers.host;
  } catch { return false; }
}

export function setupPresenceServer(server: Server, authenticate: Authenticate) {
  const authenticated = new WeakMap<IncomingMessage, Identity>();
  const wss = new WebSocketServer({
    server, path: "/ws/presence", maxPayload: 4096,
    verifyClient(info, done) {
      if (!presenceOriginAllowed(info.req)) return done(false, 403, "Forbidden");
      authenticate(info.req).then(identity => {
        authenticated.set(info.req, identity);
        done(true);
      }).catch(() => done(false, 401, "Unauthorized"));
    },
  });
  wss.on("connection", (ws, request) => {
    const identity = authenticated.get(request);
    if (!identity) { ws.close(1008, "Unauthorized"); return; }
    const client: ClientConnection = {
      ...identity, id: randomUUID(), typingAt: 0, frames: 0, frameWindow: Date.now(), ws, request, authenticate, chatId: null, isTyping: false,
      lastSeen: Date.now(), queue: Promise.resolve(),
    };
    clients.set(ws, client);
    ws.on("message", data => enqueue(client, async () => {
      if(Date.now()-client.frameWindow>10000){client.frameWindow=Date.now();client.frames=0;}
      if(++client.frames>90){ws.close(1008,"Presence rate exceeded");return;}
      const message = JSON.parse(data.toString());
      if (!message || typeof message !== "object") return;
      // Legacy clients still send auth; the frame never establishes identity.
      if ((message.userId !== undefined && message.userId !== client.actorUserId) ||
          (message.workspaceId !== undefined && message.workspaceId !== client.workspaceUserId)) {
        ws.close(1008, "Identity mismatch"); return;
      }
      switch (message.type) {
        case "auth": send(client, { type: "auth_success" }); break;
        case "join_chat": {
          const id = message.chatId;
          if (typeof id !== "string" || !id || id.length > 128) return;
          // Both current conversations and the existing legacy Chats page use this transport.
          const conversation = await storage.getConversation(id);
          const resource = conversation ?? await storage.getChat(id);
          if (!resource || resource.userId !== client.workspaceUserId) {
            send(client, { type: "error", code: "forbidden_room" }); return;
          }
          const previous = client.chatId;
          client.chatId = id; client.isTyping = false; client.typingAt=0;
          await persistActivity(client);
          if (previous && previous !== id) await broadcastChatPresence(previous, client.workspaceUserId);
          await broadcastChatPresence(id, client.workspaceUserId);
          break;
        }
        case "leave_chat": {
          if (message.chatId !== client.chatId) return;
          const id = client.chatId; client.chatId = null; client.isTyping = false;
          await db.delete(inboxPresenceSessions).where(eq(inboxPresenceSessions.id,client.id));
          if(id)publishInboxEvent(client.workspaceUserId,{type:"presence_changed",chatId:id});
          if (id) await broadcastChatPresence(id, client.workspaceUserId);
          break;
        }
        case "typing":
        case "stop_typing": {
          if (!client.chatId || message.chatId !== client.chatId) {
            send(client, { type: "error", code: "forbidden_room" }); return;
          }
          client.isTyping = message.type === "typing"; client.typingAt=client.isTyping?Date.now():0;
          await persistActivity(client);
          await broadcastChatPresence(client.chatId, client.workspaceUserId);
          break;
        }
        case "heartbeat": if(client.chatId)await persistActivity(client);send(client, { type: "heartbeat_ack" }); break;
      }
      client.lastSeen = Date.now();
    }));
    ws.on("close", () => disconnect(client));
    ws.on("error", () => disconnect(client));
  });
  const unsubscribeReady=onInboxBusReady(()=>{for(const client of clients.values())enqueue(client,async()=>send(client,{type:"inbox_resync"}));});
  const typingTimers=new Map<string,ReturnType<typeof setTimeout>>();
  const unsubscribe=onInboxEvent((workspaceId,payload)=>{
    if(payload.type==="presence_changed"&&typeof payload.chatId==="string"){
      const id=payload.chatId;void broadcastChatPresence(id,workspaceId).catch(()=>{});
      const key=`${workspaceId}:${id}`;clearTimeout(typingTimers.get(key));
      const timer=setTimeout(()=>{typingTimers.delete(key);void broadcastChatPresence(id,workspaceId).catch(()=>{});},5100);timer.unref();typingTimers.set(key,timer);
    }
    else deliverUserNotification(workspaceId,payload);
  });
  const cleanup = setInterval(() => {
    void db.delete(inboxPresenceSessions).where(sql`${inboxPresenceSessions.expiresAt}<now()-interval '5 minutes'`).catch(()=>{});
    for (const client of clients.values()) {
      if (Date.now() - client.lastSeen > 60000) client.ws.close(1008, "Session idle");
      else enqueue(client, async () => {}); // Detect expired sessions and revoked memberships while idle.
    }
  }, 30000);
  cleanup.unref();
  wss.on("close", () => {clearInterval(cleanup);for(const timer of typingTimers.values())clearTimeout(timer);unsubscribe();unsubscribeReady();});
  return wss;
}

const validations=new WeakMap<ClientConnection,Promise<boolean>>();
function validate(client:ClientConnection):Promise<boolean>{
  const pending=validations.get(client);
  if(pending)return pending;
  // Snapshot broadcasts and incoming frames can overlap. Passport mutates the request
  // while refreshing it, so share one authentication refresh per socket.
  const next=validateFresh(client).finally(()=>validations.delete(client));
  validations.set(client,next);return next;
}
async function validateFresh(client: ClientConnection): Promise<boolean> {
  if (clients.get(client.ws) !== client || client.ws.readyState !== WebSocket.OPEN) return false;
  try {
    const fresh = await client.authenticate(client.request);
    if (fresh.actorUserId !== client.actorUserId || fresh.workspaceUserId !== client.workspaceUserId) throw new Error("Changed session");
    if (client.chatId) {
      const resource = await storage.getConversation(client.chatId) ?? await storage.getChat(client.chatId);
      if (!resource || resource.userId !== fresh.workspaceUserId) throw new Error("Room access expired");
    }
    client.role = fresh.role;
    client.userName = fresh.userName;
    return clients.get(client.ws) === client && client.ws.readyState === WebSocket.OPEN;
  } catch {
    disconnect(client);
    client.ws.close(1008, "Access expired");
    return false;
  }
}

function enqueue(client: ClientConnection, action: () => Promise<void>) {
  client.queue = client.queue.then(async () => {
    if (await validate(client)) await action();
  }).catch(() => {
    client.ws.close(1008, "Invalid presence message");
  });
}
function send(client: ClientConnection, payload: Record<string, unknown>) {
  if (client.ws.readyState === WebSocket.OPEN) client.ws.send(JSON.stringify(payload));
}
function disconnect(client: ClientConnection) {
  if (!clients.delete(client.ws)) return;
  if (client.chatId) { const id=client.chatId;void db.delete(inboxPresenceSessions).where(eq(inboxPresenceSessions.id,client.id)).then(()=>publishInboxEvent(client.workspaceUserId,{type:"presence_changed",chatId:id})).catch(()=>{}); }
}

export function revokePresenceMembership(workspaceUserId: string, actorUserId: string | null) {
  for (const client of clients.values()) {
    if (client.workspaceUserId === workspaceUserId && client.actorUserId === actorUserId) {
      disconnect(client); client.ws.close(1008, "Membership changed");
    }
  }
}

/** Keep non-Inbox account notifications private to the account holder. */
export function notifyUser(userId: string, payload: Record<string, unknown>) {
  if(INBOX_EVENTS.has(String(payload.type))){publishInboxEvent(userId,payload);return;}
  deliverUserNotification(userId,payload);
}
function deliverUserNotification(userId: string, payload: Record<string, unknown>) {
  for (const client of clients.values()) {
    const allowed = INBOX_EVENTS.has(String(payload.type))
      ? client.workspaceUserId === userId
      : client.actorUserId === userId;
    if (allowed) enqueue(client, async () => { send(client, payload); });
  }
}

/** Typing can hold an automated reply. No presence row is needed to send. */
export async function hasInboxHumanTyping(workspaceId: string, conversationId: string): Promise<boolean> {
  const result = await db.execute(sql`
    SELECT 1 FROM inbox_presence_sessions
    WHERE workspace_id = ${workspaceId} AND room_id = ${conversationId}
      AND expires_at > now() AND typing_until > now()
    LIMIT 1
  `);
  return result.rows.length > 0;
}

async function broadcastChatPresence(chatId: string, workspaceUserId: string) {
  const room = [...clients.values()].filter(c => c.chatId === chatId && c.workspaceUserId === workspaceUserId);
  const valid: ClientConnection[] = [];
  for (const client of room) if (await validate(client)) valid.push(client);
  const result=await db.execute(sql`
    SELECT u.id AS "userId",u.name AS "userName",u.avatar_url AS "avatarUrl",coalesce(bool_or(p.typing_until > now()),false) AS "isTyping"
    FROM inbox_presence_sessions p JOIN users u ON u.id=p.actor_id
    WHERE p.workspace_id=${workspaceUserId} AND p.room_id=${chatId} AND p.expires_at>now() AND u.deletion_requested_at IS NULL
      AND (u.id=${workspaceUserId} OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.owner_id=${workspaceUserId} AND tm.member_id=u.id AND tm.status='active' AND tm.role IN ('admin','member')))
    GROUP BY u.id,u.name,u.avatar_url LIMIT 200`);
  for (const client of valid) send(client, { type: "presence_update", chatId, viewers: result.rows });
}
async function persistActivity(client:ClientConnection){
  if(!client.chatId)return;
  await db.insert(inboxPresenceSessions).values({id:client.id,workspaceId:client.workspaceUserId,actorId:client.actorUserId,roomId:client.chatId,
    expiresAt:sql`now()+interval '45 seconds'`,typingUntil:client.isTyping&&Date.now()-client.typingAt<5000?new Date(client.typingAt+5000):null,
  }).onConflictDoUpdate({target:inboxPresenceSessions.id,set:{roomId:client.chatId,expiresAt:sql`now()+interval '45 seconds'`,typingUntil:client.isTyping&&Date.now()-client.typingAt<5000?new Date(client.typingAt+5000):null}});
  publishInboxEvent(client.workspaceUserId,{type:"presence_changed",chatId:client.chatId});
}
