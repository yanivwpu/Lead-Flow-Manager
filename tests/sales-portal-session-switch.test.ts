import test from "node:test";
import { randomInt,randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import express from "express";
import session from "express-session";
import { inArray } from "drizzle-orm";
import { salespeople,demoBookings } from "../shared/schema";
import { prepareDbTestEnvironment } from "./helpers/dbTestGuard";

let BASE:string;
const DEMO={email:randomUUID()+"@example.test",loginCode:String(randomInt(100000,500000))};
const SECOND={email:randomUUID()+"@example.test",loginCode:String(randomInt(500000,1000000))};

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

class SessionClient {
  private jar = new Map<string, string>();

  private storeCookies(res: Response) {
    const raw = res.headers.getSetCookie?.() ?? [];
    for (const line of raw) {
      const part = line.split(";")[0];
      const eq = part.indexOf("=");
      if (eq > 0) this.jar.set(part.slice(0, eq), part.slice(eq + 1));
    }
  }

  private cookieHeader() {
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  async req(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    const c = this.cookieHeader();
    if (c) headers.set("cookie", c);
    const res = await fetch(`${BASE}${path}`, { ...init, headers, redirect: "manual" });
    this.storeCookies(res);
    const text = await res.text();
    let json: unknown = text;
    try {
      json = JSON.parse(text);
    } catch {
      /* plain */
    }
    return { status: res.status, json };
  }

  async login(email: string, loginCode: string) {
    return this.req("/api/sales-portal/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, loginCode }),
    });
  }

  async logout() {
    return this.req("/api/sales-portal/logout", { method: "POST" });
  }

  async check() {
    return this.req("/api/sales-portal/check");
  }

  async stats() {
    return this.req("/api/sales-portal/stats");
  }

  async demos() {
    return this.req("/api/sales-portal/demos");
  }
}

async function run() {
  const client = new SessionClient();

  const demoLogin = await client.login(DEMO.email, DEMO.loginCode);
  assert(demoLogin.status === 200, "first fixture login failed");

  const demoStats = await client.stats();
  const demoDemos = await client.demos();
  const demoTotal = (demoStats.json as { totalBookings?: number })?.totalBookings ?? -1;
  const demoPending = Array.isArray(demoDemos.json) ? demoDemos.json.length : -1;
  assert(demoTotal === 0, `first expected totalBookings=0, got ${demoTotal}`);
  assert(demoPending === 0, `first expected 0 demos, got ${demoPending}`);

  const logoutRes = await client.logout();
  assert(logoutRes.status === 200, `logout failed: ${JSON.stringify(logoutRes.json)}`);

  const afterLogout = await client.check();
  assert(
    (afterLogout.json as { authenticated?: boolean })?.authenticated !== true,
    "session should be cleared after logout",
  );

  const secondLogin = await client.login(SECOND.email, SECOND.loginCode);
  assert(secondLogin.status === 200, "second fixture login failed");

  const secondCheck = await client.check();
  const secondEmail = (secondCheck.json as { salesperson?: { email?: string } })?.salesperson?.email;
  assert(
    secondEmail?.toLowerCase() === SECOND.email.toLowerCase(),
    `second session email mismatch: ${secondEmail}`,
  );

  const secondStats = await client.stats();
  const secondDemos = await client.demos();
  const secondTotal = (secondStats.json as { totalBookings?: number })?.totalBookings ?? -1;
  const secondList = Array.isArray(secondDemos.json) ? secondDemos.json : [];
  const secondPending = secondList.filter((d: { status?: string }) => d.status === "pending_acceptance").length;

  assert(secondTotal === 1, `second expected totalBookings=1, got ${secondTotal}`);
  assert(secondPending === 1, `second expected 1 pending demo, got ${secondPending}`);

  // Ensure demo session stats are not leaking into second responses
  assert(secondTotal !== demoTotal || secondPending !== demoPending, "second stats must differ from demo");

  console.log("sales-portal-session-switch.test.ts: all passed");
}


test("Sales session switch cannot leak another salesperson's bookings", {skip:!process.env.TEST_DATABASE_URL,timeout:60000}, async t => {
  prepareDbTestEnvironment("isolated sales portal test");
  const {db} = await import("../drizzle/db");
  const {registerRoutes} = await import("../server/routes");
  const app=express();
  app.use(express.json());
  app.use(session({secret:randomUUID(),resave:false,saveUninitialized:false}));
  const server=createServer(app);
  await registerRoutes(server,app);
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{server.close();});
  const address=server.address();
  if(!address || typeof address==="string") throw Error("missing loopback port");
  BASE="http://127.0.0.1:"+address.port;
  const owners=await db.insert(salespeople).values([
    {...DEMO,name:"Fixture A",isActive:true,totalBookings:0},
    {...SECOND,name:"Fixture B",isActive:true,totalBookings:1},
  ]).returning({id:salespeople.id,email:salespeople.email});
  t.after(async()=>{
    await db.delete(demoBookings).where(inArray(demoBookings.salespersonId,owners.map(o=>o.id)));
    await db.delete(salespeople).where(inArray(salespeople.id,owners.map(o=>o.id)));
  });
  await db.insert(demoBookings).values({salespersonId:owners.find(o=>o.email===SECOND.email)!.id,
    visitorName:"Fixture",visitorPhone:"+15555550123",visitorEmail:"visitor@example.test",status:"pending_acceptance"});
  await run();
});
