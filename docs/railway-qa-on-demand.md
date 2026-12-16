# Railway QA on demand

Use the existing isolated app and database for the relevant workflow. Marketing Phase 1, RGE, and Shopify have separate QA databases, credentials, OAuth callbacks, and acceptance records. Other QA projects can use the same procedure with their own resource inventory.

## Before a test window

1. Check the team's current QA handoff, open work, and Railway deployments, request activity, and scheduled callbacks. Agree on the window with any active tester. An empty HTTP graph alone does not establish that a queue or callback test is finished.
2. Record the QA project, environment and app service IDs, deployed Git SHA or image digest, build and start commands, database service and volume IDs, callback hosts, deployment ID, and the names of credential references. Compare the resolved database and callback destinations in a trusted QA session. Keep credentials and customer data out of logs and the repository.
3. Verify the latest recoverable backup for that database. If Railway backups are unavailable, use an authorized private QA session to take an encrypted logical export and verify it by restoring to a disposable database. Check schema and representative acceptance fixtures. Keep the export in approved restricted storage. Record the backup, restore result, and rollback revision privately. Leave the existing application in place if recovery cannot be verified.
4. Before the first on-demand cycle, confirm access to Railway's deployment-level **Remove** and the method for recreating the reviewed revision. Review the QA service's Git auto-deploy trigger. Disable automatic deployment for verified idle or retired QA services through their supported source settings so branch pushes cannot restart them. Preserve the source repository and branch in the inventory. Confirm manual redeployment still works before relying on the setting. Do not remove the service or its volume.

## Start and test

1. Open the recorded Railway project, environment, and **application** service. Start the reviewed revision using the established deployment method. Wait for health checks and compare the live revision and callback host with the record.
2. Confirm the app is connected to its QA database, sessions and mailboxes belong to QA, and outbound settings are held or restricted to the authorized fixture. Use mocks by default. See [Marketing production acceptance](marketing-production-acceptance.md) for live Gmail acceptance and its separate authorization step.
3. Changing `npm run dev` to `npm run start` changes `NODE_ENV` as well as tooling. Review worker startup, static assets, and all release gates with the proposed combination before deploying it. In particular, the deployed marketing policy requires a non-production Node environment for staging email acceptance. Keep marketing held during a compiled profiling run. On the Marketing Phase 1 revision, production-mode startup also runs the IndexNow submitter against public URLs. Do not repeat compiled startup on that revision until the submitter and other production-only startup work are excluded from QA. Never switch to a production marketing mode to make a staging test pass.
4. Capture health checks, test results, and acceptance evidence privately. For a resource comparison, sample the same revision, fixtures, observation window, workload, and resource limits. Record resident memory, CPU, and any worker differences. Treat cold startup separately from steady idle.

## Stop and verify

1. Confirm the test window ended and no one else needs the app. Pause new QA scheduling and reconcile in-flight work. Save evidence of webhooks, queues, and recurring job state before stopping.
2. In the QA application service's Deployments tab, use **Remove** on the active deployment only. Do not remove the service, database deployment, volume, or project. Review any pending rollout that could start the service again. Keep the QA database, URLs, variable references, and deployment history available for the next run. The CLI equivalent is `railway down --project <qa-project-id> --environment <qa-environment-id> --service <qa-app-service-id>`. Before confirming, verify the latest deployment ID is the app deployment you just tested.
3. Verify the app is offline with zero running replicas and that the database and volume are still present. Review metrics after the next sampling interval. If the chart still shows the last running sample, check its timestamp and confirm there are no new active samples. Check again after 24 hours and seven days when measuring savings.
4. Record the stop time, revision, verification result, and remaining work in the QA handoff. If costs continue, check the QA deployment history and triggers before making further changes.

[Railway deployment lifecycle](https://docs.railway.com/deployments/reference#remove) · [Railway deployment API](https://docs.railway.com/integrations/api/manage-deployments#stop-a-deployment)
