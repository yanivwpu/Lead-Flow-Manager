# Inbox socket consolidation assessment

The authenticated shell badge and Unified Inbox each open `/ws/presence` and run a heartbeat. The shell consumes badge and booking notifications. Inbox owns the room, collaboration events, and catch-up when it receives `auth_success` or `inbox_resync`. Legacy consumers outside these two paths have their own connection lifecycle and are outside this change.

## Proposed transport

Use one browser transport for the authenticated dashboard session. Keep independent shell and Inbox subscriptions. The transport owns the reconnect timer and heartbeat. Inbox owns the desired room and the transport sends a leave when Inbox unmounts, even when the shell keeps the connection open. On reconnect, send the compatibility auth frame, rejoin the latest desired room, and run Inbox catch-up if Inbox is mounted. If Inbox mounts on an already-open connection, it still needs an initial catch-up.

Keep the socket session cookie and server authorization authoritative. The current upgrade authenticates the request, chat joins verify the resource workspace, and queued events revalidate authorization. Never use a frame's user or workspace fields to establish identity. Account and workspace transitions must close the old transport, drop queued callbacks and room state, and create a new connection only after session alignment. The current workspace switch reloads the page.

Keep message and list polling while the transport is unavailable. A disconnected transport must cancel its heartbeat and advance an already-queued retry on network recovery or foreground. Do not use a heartbeat or a connection-open event as evidence that messages have caught up.

## Verification before rollout

- Assert exactly one socket for the shell plus Inbox. Leaving Inbox removes its room attendance while the shell keeps receiving badge notifications.
- Switch rapidly between rooms, then reconnect while a switch is pending. Only the latest authorized room should be joined. Verify typing and viewer cleanup.
- Verify delivery, missed-message catch-up, unread acknowledgements and polling through disconnects and bus resyncs. Test a duplicate delivery and a burst across contacts.
- Verify logout, account switch, workspace switch and membership revocation with two isolated sessions. Cross-workspace room requests and events must remain rejected.
- Record connection open, application acknowledgement, reconnect-to-ack and catch-up independently on a physical phone. Compare against the existing two-socket baseline before enabling a shared transport.

This assessment is independent of the paginated list pilot. A transport implementation requires its own change and tests.
